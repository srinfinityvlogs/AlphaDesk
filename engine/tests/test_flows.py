"""Phase 4 tests: flow_v1.0 parsers, NSE/NSDL ingestion helpers, manual import, derived metrics."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

import alphadesk.pipeline as pipeline
from alphadesk.calcs.flows import (
    FPI_BACKTEST_INDEX_MAP,
    FPI_SECTOR_NAMES,
    FlowParseError,
    compute_fpi_backtest,
    compute_streak_and_cum,
    decode_html_bytes,
    parse_fortnight_options,
    parse_fpi_sector_html,
    parse_fpi_tidy_records,
    parse_indian_number,
    parse_nse_fii_dii,
    parse_upstox_activity,
)
from alphadesk.collectors.nsdl_fpi import read_fpi_upload_file
from alphadesk.config import get_settings
from alphadesk.db import build_engine, init_schema, upsert_rows
from alphadesk.models import (
    DatasetFreshness,
    FpiSectorBacktest,
    FpiSectorFlow,
    IndexDaily,
    IndexMaster,
    InstitutionalFlowDaily,
    MarketCalendar,
)
from alphadesk.pipeline import (
    _refresh_institutional_flows_freshness,
    recompute_flow_derivatives,
    run_manual_fpi_import,
    run_sync_fii_dii,
    seed_reference_tables,
)

IST = ZoneInfo("Asia/Kolkata")
FIXTURES = Path(__file__).parent / "fixtures"


# ---------------------------------------------------------------------------
# Scalar parsing
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("1,23,456.78", 123456.78),
        ("(498.52)", -498.52),
        ("-2,970", -2970.0),
        ("+12.5", 12.5),
        (" 1,709.00 ", 1709.0),
        ("₹ 1,000", 1000.0),
        ("-", None),
        ("NA", None),
        ("", None),
        (None, None),
        (float("nan"), None),
        (123.45, 123.45),
    ],
)
def test_parse_indian_number(raw: object, expected: float | None) -> None:
    got = parse_indian_number(raw)
    if expected is None:
        assert got is None
    else:
        assert got == pytest.approx(expected)


def test_parse_nse_fii_dii_valid_and_invalid() -> None:
    payload = [
        {"buyValue": "14492.91", "category": "DII", "date": "24-Dec-2026", "netValue": "2211.2", "sellValue": "12281.71"},
        {"buyValue": "7177.25", "category": "FII/FPI", "date": "24-Dec-2026", "netValue": "-1855.15", "sellValue": "9032.4"},
    ]
    rows = parse_nse_fii_dii(payload)
    assert len(rows) == 2
    by_cat = {r["category"]: r for r in rows}
    assert by_cat["FII"]["trade_date"] == date(2026, 12, 24)
    assert by_cat["FII"]["net_cr"] == pytest.approx(-1855.15)
    assert by_cat["FII"]["segment"] == "CASH_PROVISIONAL"
    assert by_cat["DII"]["buy_cr"] == pytest.approx(14492.91)
    assert all(r["is_provisional"] for r in rows)

    # Missing netValue is derived as buy - sell
    rows2 = parse_nse_fii_dii([{**payload[0], "netValue": ""}, payload[1]])
    assert {r["category"]: r["net_cr"] for r in rows2}["DII"] == pytest.approx(14492.91 - 12281.71)

    with pytest.raises(FlowParseError):
        parse_nse_fii_dii([])
    with pytest.raises(FlowParseError):
        parse_nse_fii_dii([payload[0]])  # missing FII
    with pytest.raises(FlowParseError):
        parse_nse_fii_dii([{**payload[0], "date": "garbage"}, payload[1]])


def test_parse_upstox_activity() -> None:
    ts = int(datetime(2026, 12, 23, 15, 30, tzinfo=IST).timestamp() * 1000)
    payload = {
        "status": "success",
        "data": {
            "NSE_EQ|CASH": [
                {"time_stamp": ts, "buy_amount": 7177.25, "sell_amount": 9032.4},
            ]
        },
    }
    rows = parse_upstox_activity(payload, "FII")
    assert len(rows) == 1
    r = rows[0]
    assert r["trade_date"] == date(2026, 12, 23)
    assert r["segment"] == "NSE_CASH"
    assert r["category"] == "FII"
    assert r["buy_cr"] == pytest.approx(7177.25)
    assert r["sell_cr"] == pytest.approx(9032.4)
    assert r["net_cr"] == pytest.approx(-1855.15)

    with pytest.raises(FlowParseError):
        parse_upstox_activity({"data": {"NSE_FO|FUT": []}}, "FII")
    with pytest.raises(FlowParseError):
        parse_upstox_activity(payload, "XYZ")


def test_parse_fortnight_options() -> None:
    html = """
    <html><body><select id="ddlfortnighly">
      <option value="~/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_Dec152026.html">DEC 15, 2026</option>
      <option value="~/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSector_Nov302026.html">NOV 30, 2026</option>
      <option value="~/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data/FIIInvestSecor_Nov152011.html">NOV 15, 2011</option>
    </select></body></html>
    """
    opts = parse_fortnight_options(html)
    assert [o["filename"] for o in opts] == [
        "FIIInvestSector_Dec152026.html",
        "FIIInvestSector_Nov302026.html",
        "FIIInvestSecor_Nov152011.html",
    ]
    assert opts[0]["period_end"] == date(2026, 12, 15)
    with pytest.raises(FlowParseError):
        parse_fortnight_options("<html><body>no select</body></html>")


# ---------------------------------------------------------------------------
# NSDL HTML parsing (modern 98-col + legacy 42-col fixtures, real pages)
# ---------------------------------------------------------------------------


def test_parse_nsdl_2026_98col_fixture() -> None:
    html = (FIXTURES / "nsdl_fpi_2026_98col.html").read_text(encoding="utf-8")
    data = parse_fpi_sector_html(html, expected_sectors=23)
    assert data.period_start == date(2026, 12, 1)
    assert data.period_end == date(2026, 12, 15)
    assert data.n_sectors == 23
    assert data.n_columns == 98
    assert len(data.rows) == 25
    by_name = {r["sector_name"]: r for r in data.rows}
    auto = by_name["Automobile and Auto Components"]
    assert auto["row_type"] == "SECTOR"
    assert auto["net_equity_cr"] == pytest.approx(1709.0)
    assert auto["auc_equity_cr"] == pytest.approx(563158.0)
    assert auto["auc_total_cr"] == pytest.approx(563202.0)
    total = by_name["Grand Total"]
    assert total["row_type"] == "TOTAL"
    assert total["net_equity_cr"] == pytest.approx(22001.0)
    assert total["net_debt_cr"] == pytest.approx(-6629.0)
    assert total["net_hybrid_cr"] == pytest.approx(-23.0)
    assert total["auc_total_cr"] == pytest.approx(8167803.0)
    others = by_name["Others"]
    assert others["row_type"] == "OTHER"
    assert others["display_order"] == 100
    # All 23 NSDL sectors are present in taxonomy order
    sector_names = [r["sector_name"] for r in data.rows if r["row_type"] == "SECTOR"]
    assert sector_names == list(FPI_SECTOR_NAMES)


def test_parse_nsdl_2023_42col_fixture() -> None:
    html = (FIXTURES / "nsdl_fpi_2023_42col.html").read_text(encoding="utf-8")
    data = parse_fpi_sector_html(html, expected_sectors=23)
    assert data.period_start == date(2023, 12, 16)
    assert data.period_end == date(2023, 12, 31)
    assert data.n_sectors == 23
    assert data.n_columns == 42
    assert len(data.rows) == 25
    by_name = {r["sector_name"]: r for r in data.rows}
    assert by_name["Automobile and Auto Components"]["net_equity_cr"] == pytest.approx(335.0)
    assert by_name["Sovereign"]["net_debt_cr"] == pytest.approx(6723.0)
    assert by_name["Grand Total"]["net_total_cr"] == pytest.approx(32751.0)
    assert by_name["Grand Total"]["auc_total_cr"] == pytest.approx(6609377.0)


def test_parse_nsdl_rejects_waf_and_legacy_taxonomy() -> None:
    with pytest.raises(FlowParseError):
        parse_fpi_sector_html("<html><head><title>Request Rejected</title></head><body>blocked</body></html>")

    # A page with only 3 sectors must fail the strict 23-sector check.
    three = (FIXTURES / "nsdl_fpi_2026_98col.html").read_text(encoding="utf-8")
    import re

    # Drop 20 sector rows by rewriting the Sr. No. of rows 4..23 to non-numeric text so they are skipped.
    def _blank(match: re.Match[str]) -> str:
        n = int(match.group(1))
        return f"<tr><td>x{n}</td>" if 4 <= n <= 23 else match.group(0)

    trimmed = re.sub(r"<tr><td>(\d+)</td>", _blank, three)
    with pytest.raises(FlowParseError):
        parse_fpi_sector_html(trimmed, expected_sectors=23)


def test_decode_html_utf16() -> None:
    raw = "<html><body>₹</body></html>".encode("utf-16")
    assert "₹" in decode_html_bytes(raw)


# ---------------------------------------------------------------------------
# Manual upload files
# ---------------------------------------------------------------------------


def test_read_fpi_upload_html_fixture() -> None:
    p = FIXTURES / "nsdl_fpi_2026_98col.html"
    groups = read_fpi_upload_file(p)
    assert len(groups) == 1
    g = groups[0]
    assert g["period_end"] == date(2026, 12, 15)
    assert g["period_start"] == date(2026, 12, 1)
    assert len(g["rows"]) == 25
    assert g["origin"] == "nsdl_html"


def test_tidy_records_parsing_and_csv_xlsx(tmp_path: Path) -> None:
    df = pd.DataFrame(
        [
            {"period_end": "2026-12-15", "period_start": "2026-12-01", "sector_name": "Information Technology", "net_equity_cr": "1,250.5", "auc_equity_cr": "250000"},
            {"period_end": "2026-12-15", "sector_name": "Grand Total", "net_equity_cr": "(120.25)", "net_total_cr": -50},
            {"period_end": "", "sector_name": "", "net_equity_cr": None},
        ]
    )
    csv_path = tmp_path / "fpi.csv"
    df.to_csv(csv_path, index=False)
    groups = read_fpi_upload_file(csv_path)
    assert len(groups) == 1
    rows = groups[0]["rows"]
    assert [r["sector_name"] for r in rows] == ["Information Technology", "Grand Total"]
    assert rows[0]["net_equity_cr"] == pytest.approx(1250.5)
    assert rows[1]["row_type"] == "TOTAL"
    assert rows[1]["net_equity_cr"] == pytest.approx(-120.25)
    assert rows[1]["net_total_cr"] == pytest.approx(-50.0)
    # period_start is carried on every row from the file
    assert rows[1]["period_start"] == date(2026, 12, 1)

    xlsx_path = tmp_path / "fpi.xlsx"
    df.to_excel(xlsx_path, index=False)
    groups_x = read_fpi_upload_file(xlsx_path)
    assert len(groups_x[0]["rows"]) == 2
    assert groups_x[0]["rows"][0]["net_equity_cr"] == pytest.approx(1250.5)

    with pytest.raises(FlowParseError):
        parse_fpi_tidy_records([{"period_end": "not-a-date", "sector_name": "IT", "net_equity_cr": 10}])
    with pytest.raises(FlowParseError):
        parse_fpi_tidy_records([{"period_end": "2026-12-15", "sector_name": "", "net_equity_cr": 10}])
    bad = tmp_path / "bad.json"
    bad.write_text("{}", encoding="utf-8")
    with pytest.raises(FlowParseError):
        read_fpi_upload_file(bad)


# ---------------------------------------------------------------------------
# Derived metrics: streaks, trailing 12-fortnight cumulative, empirical backtest
# ---------------------------------------------------------------------------


def test_streak_and_cumulative() -> None:
    periods = [date(2026, 1, 15) + timedelta(days=15 * i) for i in range(14)]
    vals: dict[tuple[date, str], float | None] = {}
    for i, p in enumerate(periods):
        if i < 3:
            vals[(p, "A")] = 10.0
        elif i == 3:
            vals[(p, "A")] = -5.0
        elif i < 6:
            vals[(p, "A")] = -5.0
        else:
            vals[(p, "A")] = 2.0
    res = compute_streak_and_cum(periods, vals, ["A"], window=12)
    assert res[(periods[2], "A")][:2] == (3, 1)
    assert res[(periods[3], "A")][:2] == (1, -1)
    assert res[(periods[5], "A")][:2] == (3, -1)
    assert res[(periods[6], "A")][:2] == (1, 1)
    # cum is None until a complete window exists
    assert res[(periods[10], "A")][2] is None
    assert res[(periods[11], "A")][2] == pytest.approx(sum(vals[(p, "A")] for p in periods[:12]))
    assert res[(periods[13], "A")][2] == pytest.approx(sum(vals[(p, "A")] for p in periods[2:14]))

    # missing value breaks streak and cum
    vals[(periods[4], "A")] = None
    res2 = compute_streak_and_cum(periods, vals, ["A"], window=12)
    assert res2[(periods[4], "A")][:2] == (0, 0)
    assert res2[(periods[5], "A")][:2] == (1, -1)
    assert res2[(periods[11], "A")][2] is None  # window includes a None


def test_backtest_empirical() -> None:
    # 3 periods; threshold 100
    p1, p2, p3 = date(2026, 11, 15), date(2026, 11, 30), date(2026, 12, 15)
    periods = [p1, p2, p3]
    sectors = ["S1", "S2"]
    net = {
        (p1, "S1"): 150.0,  # BUY
        (p1, "S2"): -200.0,  # SELL
        (p2, "S1"): 20.0,  # below threshold
        (p2, "S2"): -120.0,  # SELL
        (p3, "S1"): 100.0,  # BUY (at threshold)
        (p3, "S2"): 0.0,  # below threshold
    }
    returns = {
        (p1, "S1"): 4.0,
        (p1, "S2"): -2.0,
        (p2, "S1"): 1.0,
        (p2, "S2"): -3.0,
        (p3, "S1"): 2.0,
        (p3, "S2"): 0.0,
    }
    out = compute_fpi_backtest(periods, net, returns, threshold_cr=100.0, mapped_sectors=sectors)
    by = {(r["signal"], r["horizon"]): r for r in out}
    assert set(by) == {("BUY", "SAME"), ("BUY", "NEXT"), ("SELL", "SAME"), ("SELL", "NEXT")}

    # Benchmark = equal-weight mean across sectors per period: p1=+1, p2=-1, p3=+1
    buy_same = by[("BUY", "SAME")]
    assert buy_same["observations"] == 2  # p1.S1, p3.S1
    assert buy_same["avg_sector_return_pct"] == pytest.approx(3.0)
    assert buy_same["avg_benchmark_return_pct"] == pytest.approx(1.0)
    assert buy_same["avg_excess_return_pct"] == pytest.approx(2.0)
    assert buy_same["hit_rate_pct"] == pytest.approx(100.0)
    assert buy_same["fortnights"] == 2

    buy_next = by[("BUY", "NEXT")]
    # BUY signals at p1 → next p2 return 1.0 (bench -1.0 → excess 2, hit); p3 has no next period
    assert buy_next["observations"] == 1
    assert buy_next["avg_sector_return_pct"] == pytest.approx(1.0)
    assert buy_next["avg_benchmark_return_pct"] == pytest.approx(-1.0)
    assert buy_next["avg_excess_return_pct"] == pytest.approx(2.0)

    sell_same = by[("SELL", "SAME")]
    assert sell_same["observations"] == 2  # p1.S2, p2.S2
    assert sell_same["avg_sector_return_pct"] == pytest.approx(-2.5)
    assert sell_same["avg_benchmark_return_pct"] == pytest.approx(0.0)
    assert sell_same["avg_excess_return_pct"] == pytest.approx(-2.5)
    assert sell_same["hit_rate_pct"] == pytest.approx(100.0)

    sell_next = by[("SELL", "NEXT")]
    # SELL p1.S2 → p2 return -3 (bench -1), SELL p2.S2 → p3 return 0 (bench +1); both underperform
    assert sell_next["observations"] == 2
    assert sell_next["avg_excess_return_pct"] == pytest.approx(-1.5)
    assert sell_next["hit_rate_pct"] == pytest.approx(100.0)

    # No observations → honest None metrics, never fabricated zero
    empty = compute_fpi_backtest([p1], {}, {}, threshold_cr=100.0, mapped_sectors=sectors)
    assert all(r["observations"] == 0 and r["avg_excess_return_pct"] is None and r["hit_rate_pct"] is None for r in empty)


# ---------------------------------------------------------------------------
# SQLite end-to-end: manual import → derived metrics → backtest rows → freshness
# ---------------------------------------------------------------------------


def _tidy_csv(path: Path, rows: list[dict[str, object]]) -> Path:
    pd.DataFrame(rows).to_csv(path, index=False)
    return path


def test_manual_import_recompute_and_backtest_sqlite(tmp_path: Path) -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    settings = get_settings(db_override="sqlite://")

    with engine.begin() as conn:
        seed_reference_tables(conn)
        upsert_rows(
            conn,
            MarketCalendar.__table__,
            [
                {"cal_date": date(2026, 12, 24), "exchange": "NSE", "is_trading_day": True, "session_type": "NORMAL", "description": None},
                {"cal_date": date(2026, 12, 25), "exchange": "NSE", "is_trading_day": False, "session_type": "HOLIDAY", "description": "Christmas"},
            ],
            ["cal_date"],
        )
        # Two indices with known closes around the fortnights
        conn.execute(
            IndexMaster.__table__.insert(),
            [
                {"index_id": 1, "symbol": "NIFTY_IT", "name": "Nifty IT", "category": "SECTORAL", "is_primary_benchmark": False},
                {"index_id": 2, "symbol": "NIFTY_METAL", "name": "Nifty Metal", "category": "SECTORAL", "is_primary_benchmark": False},
                {"index_id": 3, "symbol": "NIFTY_UNUSED", "name": "Unused", "category": "SECTORAL", "is_primary_benchmark": False},
            ],
        )
        # Periods: P1 Nov 16–30, P2 Dec 1–15, P3 Dec 16–31
        # Returns: P1 IT +10% (100→110), METAL -10% (100→90); P2 IT +20% (110→132), METAL 0% (90→90);
        #          P3 IT -5% (132→125.4), METAL +5% (90→94.5)
        idx_rows = [
            {"index_id": 1, "trade_date": date(2026, 11, 13), "close": 100.0},
            {"index_id": 1, "trade_date": date(2026, 11, 30), "close": 110.0},
            {"index_id": 1, "trade_date": date(2026, 12, 15), "close": 132.0},
            {"index_id": 1, "trade_date": date(2026, 12, 31), "close": 125.4},
            {"index_id": 2, "trade_date": date(2026, 11, 13), "close": 100.0},
            {"index_id": 2, "trade_date": date(2026, 11, 30), "close": 90.0},
            {"index_id": 2, "trade_date": date(2026, 12, 15), "close": 90.0},
            {"index_id": 2, "trade_date": date(2026, 12, 31), "close": 94.5},
            {"index_id": 3, "trade_date": date(2026, 11, 30), "close": 50.0},
        ]
        conn.execute(IndexDaily.__table__.insert(), idx_rows)

    # 3 fortnights; only mapped sectors + Others/Grand Total. Threshold default 1000 cr.
    rows: list[dict[str, object]] = []
    def add(pe: str, ps: str, sec: str, net: float, auc: float = 5000.0) -> None:
        rows.append({"period_end": pe, "period_start": ps, "sector_name": sec, "net_equity_cr": net, "auc_equity_cr": auc})

    # P1 (Nov 16–30): IT +2000 (BUY), METAL -3000 (SELL)
    add("2026-11-30", "2026-11-16", "Information Technology", 2000)
    add("2026-11-30", "2026-11-16", "Metals & Mining", -3000)
    add("2026-11-30", "2026-11-16", "Grand Total", 1000)
    # P2 (Dec 1–15): IT +2000 (BUY), METAL +100 (below threshold)
    add("2026-12-15", "2026-12-01", "Information Technology", 2500)
    add("2026-12-15", "2026-12-01", "Metals & Mining", 100)
    add("2026-12-15", "2026-12-01", "Grand Total", 2600)
    # P3 (Dec 16–31): IT -1500 (SELL), METAL +1500 (BUY)
    add("2026-12-31", "2026-12-16", "Information Technology", -1500)
    add("2026-12-31", "2026-12-16", "Metals & Mining", 1500)
    add("2026-12-31", "2026-12-16", "Grand Total", 0)
    csv_path = _tidy_csv(tmp_path / "fpi_tidy.csv", rows)

    res = run_manual_fpi_import(engine, settings, csv_path)
    assert res["periods"] == 3
    assert res["rows_upserted"] == 9
    assert res["derived"]["periods"] == 3
    assert res["derived"]["mapped_sectors"] == 2
    assert res["derived"]["backtest_rows"] == 4

    # Explicit streak expectations:
    # IT: P1 +1, P2 +2 (buy), P3 -1 (sell) ; METAL: P1 -1, P2 +1, P3 +2 (buy)
    p1, p2, p3 = date(2026, 11, 30), date(2026, 12, 15), date(2026, 12, 31)
    with Session(engine) as session:
        stored = session.execute(select(FpiSectorFlow)).scalars().all()
        by = {(r.period_end, r.sector_name): r for r in stored}
        assert (by[(p1, "Information Technology")].equity_streak_len, by[(p1, "Information Technology")].equity_streak_dir) == (1, 1)
        assert (by[(p2, "Information Technology")].equity_streak_len, by[(p2, "Information Technology")].equity_streak_dir) == (2, 1)
        assert (by[(p3, "Information Technology")].equity_streak_len, by[(p3, "Information Technology")].equity_streak_dir) == (1, -1)
        assert (by[(p1, "Metals & Mining")].equity_streak_len, by[(p1, "Metals & Mining")].equity_streak_dir) == (1, -1)
        assert (by[(p2, "Metals & Mining")].equity_streak_len, by[(p2, "Metals & Mining")].equity_streak_dir) == (1, 1)
        assert (by[(p3, "Metals & Mining")].equity_streak_len, by[(p3, "Metals & Mining")].equity_streak_dir) == (2, 1)
        # 3 fortnights < 12 → cumulative 12-fortnight net is honestly None
        assert all(r.cum_6m_net_equity_cr is None for r in stored if r.row_type == "SECTOR")
        # Non-sector rows never carry streak/cum
        assert all(r.equity_streak_len is None and r.cum_6m_net_equity_cr is None for r in stored if r.row_type != "SECTOR")

        bt = session.execute(select(FpiSectorBacktest)).scalars().all()
        assert len(bt) == 4
        btc = {(r.signal, r.horizon): r for r in bt}
        # IT return P1 +10%, P2 +20%, P3 -5%. METAL P1 -10%, P2 0%, P3 +5%.
        # Benchmarks: P1 0%, P2 +10%, P3 0%.
        # BUY SAME: P1 IT (10, bench 0, excess 10, hit), P2 IT (20, bench 10, excess 10, hit), P3 METAL (5, bench 0, excess 5, hit)
        buy_same = btc[("BUY", "SAME")]
        assert buy_same.observations == 3
        assert buy_same.fortnights == 3
        assert buy_same.avg_sector_return_pct == pytest.approx((10 + 20 + 5) / 3, abs=0.01)
        assert buy_same.avg_benchmark_return_pct == pytest.approx((0 + 10 + 0) / 3, abs=0.01)
        assert buy_same.hit_rate_pct == pytest.approx(100.0)
        assert buy_same.threshold_cr == pytest.approx(1000.0)
        assert buy_same.formula_version == "flow_v1.0"
        assert buy_same.mapped_sectors == 2
        assert buy_same.as_of_period_end == p3
        # BUY NEXT: P1 IT→P2 +20 (bench 10, hit), P2 IT→P3 -5 (bench 0, miss); P3 has no next
        buy_next = btc[("BUY", "NEXT")]
        assert buy_next.observations == 2
        assert buy_next.avg_sector_return_pct == pytest.approx(7.5, abs=0.01)
        assert buy_next.avg_benchmark_return_pct == pytest.approx(5.0, abs=0.01)
        assert buy_next.hit_rate_pct == pytest.approx(50.0)
        # SELL SAME: P1 METAL (-10, bench 0, excess -10, hit) and P3 IT (-5, bench 0, excess -5, hit)
        sell_same = btc[("SELL", "SAME")]
        assert sell_same.observations == 2
        assert sell_same.avg_sector_return_pct == pytest.approx(-7.5, abs=0.01)
        assert sell_same.avg_excess_return_pct == pytest.approx(-7.5, abs=0.01)
        assert sell_same.hit_rate_pct == pytest.approx(100.0)
        # SELL NEXT: P1 METAL → P2 0 vs bench 10 → excess -10, hit (return < bench); P3 IT has no next
        sell_next = btc[("SELL", "NEXT")]
        assert sell_next.observations == 1
        assert sell_next.avg_excess_return_pct == pytest.approx(-10.0, abs=0.01)

        fr = session.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "fpi_sector_flows")).scalar_one()
        assert fr.status == "Latest Available"
        assert fr.latest_data_date == p3
        assert fr.row_count == 9
        assert fr.details_json["periods"] == 3
        assert fr.details_json["latest_period_start"] == "2026-12-16"
        assert fr.details_json["latest_period_end"] == "2026-12-31"
        assert fr.details_json["backtest"]["threshold_cr"] == pytest.approx(1000.0)
        assert len(fr.details_json["backtest"]["rows"]) == 4

        # institutional_flows freshness refreshed too (still Unavailable, no rows yet)
        fr_cash = session.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "institutional_flows")).scalar_one()
        assert fr_cash.status == "Unavailable"
        assert fr_cash.row_count == 0


def test_recompute_flow_derivatives_bulk_update_sqlite() -> None:
    """Derived columns are written with one executemany UPDATE by composite PK,
    not one UPDATE per sector-period row; empty table is a no-op."""
    from sqlalchemy import event

    engine = build_engine("sqlite://")
    init_schema(engine)
    settings = get_settings(db_override="sqlite://")

    empty = recompute_flow_derivatives(engine, settings, refresh_freshness=False)
    assert empty["periods"] == 0
    assert empty["updated"] == 0

    now = datetime(2027, 1, 1, tzinfo=IST)
    seed = [
        {"period_end": date(2026, 11, 30), "period_start": date(2026, 11, 16),
         "sector_name": "Information Technology", "row_type": "SECTOR",
         "display_order": 0, "net_equity_cr": 2000.0, "updated_at": now},
        {"period_end": date(2026, 12, 15), "period_start": date(2026, 12, 1),
         "sector_name": "Information Technology", "row_type": "SECTOR",
         "display_order": 0, "net_equity_cr": 2500.0, "updated_at": now},
        {"period_end": date(2026, 11, 30), "period_start": date(2026, 11, 16),
         "sector_name": "Grand Total", "row_type": "TOTAL",
         "display_order": 99, "net_equity_cr": 2000.0, "updated_at": now},
        {"period_end": date(2026, 12, 15), "period_start": date(2026, 12, 1),
         "sector_name": "Grand Total", "row_type": "TOTAL",
         "display_order": 99, "net_equity_cr": 2500.0, "updated_at": now},
    ]
    with engine.begin() as conn:
        conn.execute(FpiSectorFlow.__table__.insert(), seed)

    update_calls: list[bool] = []

    def _count_updates(conn, cursor, statement, parameters, context, executemany):  # noqa: ANN001
        if statement.lstrip().upper().startswith("UPDATE FPI_SECTOR_FLOWS"):
            update_calls.append(bool(executemany))

    event.listen(engine, "before_cursor_execute", _count_updates)
    try:
        res = recompute_flow_derivatives(engine, settings, refresh_freshness=False)
    finally:
        event.remove(engine, "before_cursor_execute", _count_updates)

    assert res["updated"] == 4
    assert update_calls == [True]  # single executemany, not 4 round-trips
    with Session(engine) as session:
        by = {(r.period_end, r.sector_name): r for r in session.execute(select(FpiSectorFlow)).scalars()}
        assert (by[(date(2026, 11, 30), "Information Technology")].equity_streak_len,
                by[(date(2026, 11, 30), "Information Technology")].equity_streak_dir) == (1, 1)
        assert (by[(date(2026, 12, 15), "Information Technology")].equity_streak_len,
                by[(date(2026, 12, 15), "Information Technology")].equity_streak_dir) == (2, 1)
        assert all(r.equity_streak_len is None for r in by.values() if r.row_type != "SECTOR")


def test_manual_import_validation_and_idempotency_sqlite(tmp_path: Path) -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    settings = get_settings(db_override="sqlite://")

    # Pre-existing prior period so missing period_start can be inferred (next fortnight starts next day)
    with engine.begin() as conn:
        seed_reference_tables(conn)

    first = _tidy_csv(
        tmp_path / "p1.csv",
        [{"period_end": "2026-11-30", "period_start": "2026-11-16", "sector_name": "Information Technology", "net_equity_cr": 100}],
    )
    run_manual_fpi_import(engine, settings, first)
    # second row omits period_start: prior period_end is 2026-11-30 → period_start=2026-12-01 (15 days span to 12-15)
    second = _tidy_csv(
        tmp_path / "p2.csv",
        [{"period_end": "2026-12-15", "sector_name": "Information Technology", "net_equity_cr": 200}],
    )
    r2 = run_manual_fpi_import(engine, settings, second)
    assert r2["periods"] == 1

    with Session(engine) as session:
        row = session.execute(select(FpiSectorFlow).where(FpiSectorFlow.period_end == date(2026, 12, 15))).scalar_one()
        assert row.period_start == date(2026, 12, 1)
        assert row.net_equity_cr == pytest.approx(200.0)
        assert row.equity_streak_len == 2 and row.equity_streak_dir == 1

    # Re-importing the same file is an idempotent upsert (row count unchanged)
    run_manual_fpi_import(engine, settings, second)
    with engine.connect() as conn:
        cnt = conn.execute(select(func.count()).select_from(FpiSectorFlow)).scalar_one()
        assert cnt == 2

    # Missing period_start with no plausible prior period → loud failure, no partial write
    fresh = build_engine("sqlite://")
    init_schema(fresh)
    with fresh.begin() as conn:
        seed_reference_tables(conn)
    bad = _tidy_csv(
        tmp_path / "bad.csv",
        [{"period_end": "2026-12-15", "sector_name": "Information Technology", "net_equity_cr": 200}],
    )
    with pytest.raises(FlowParseError):
        run_manual_fpi_import(fresh, settings, bad)
    with Session(fresh) as session:
        assert session.execute(select(func.count()).select_from(FpiSectorFlow)).scalar_one() == 0
        fr = session.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "fpi_sector_flows")).scalar_one_or_none()
        assert fr is not None and fr.status == "Update Failed"


# ---------------------------------------------------------------------------
# NSE FII/DII sync (monkeypatched network) + freshness states
# ---------------------------------------------------------------------------


def test_sync_fii_dii_offline_sqlite(monkeypatch: pytest.MonkeyPatch) -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    settings = get_settings(db_override="sqlite://")
    monkeypatch.delenv("UPSTOX_ANALYTICS_TOKEN", raising=False)

    with engine.begin() as conn:
        seed_reference_tables(conn)
        upsert_rows(
            conn,
            MarketCalendar.__table__,
            [
                {"cal_date": date(2026, 12, 23), "exchange": "NSE", "is_trading_day": True, "session_type": "NORMAL", "description": None},
                {"cal_date": date(2026, 12, 24), "exchange": "NSE", "is_trading_day": True, "session_type": "NORMAL", "description": None},
            ],
            ["cal_date"],
        )

    def fake_fetch(client: object, cfg: object, *, on_date: date, refresh: bool = False) -> list[dict[str, object]]:
        assert on_date == date(2026, 12, 24)
        return [
            {"trade_date": date(2026, 12, 24), "category": "FII", "segment": "CASH_PROVISIONAL", "buy_cr": 7177.25, "sell_cr": 9032.4, "net_cr": -1855.15, "is_provisional": True},
            {"trade_date": date(2026, 12, 24), "category": "DII", "segment": "CASH_PROVISIONAL", "buy_cr": 14492.91, "sell_cr": 12281.71, "net_cr": 2211.2, "is_provisional": True},
        ]

    monkeypatch.setattr(pipeline, "fetch_nse_fii_dii", fake_fetch)
    res = run_sync_fii_dii(engine, settings, run_date=date(2026, 12, 24), fetch_upstox=False)
    assert res["nse_rows"] == 2
    assert res["nse_trade_date"] == "2026-12-24"
    assert res["upstox_configured"] is False
    assert res["error"] is None

    with Session(engine) as session:
        rows = session.execute(select(InstitutionalFlowDaily)).scalars().all()
        assert len(rows) == 2
        by = {r.category: r for r in rows}
        assert by["FII"].net_cr == pytest.approx(-1855.15)
        assert by["DII"].net_cr == pytest.approx(2211.2)
        assert by["FII"].segment == "CASH_PROVISIONAL"
        fr = session.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "institutional_flows")).scalar_one()
        assert fr.latest_data_date == date(2026, 12, 24)
        assert fr.row_count == 2
        assert fr.details_json["segments"]["CASH_PROVISIONAL"]["rows"] == 2
        assert fr.details_json["latest"]["FII"]["net_cr"] == pytest.approx(-1855.15)
        # The freshness status depends on the host clock (expected session derived from market_calendar);
        # it must be one of the honest known labels, and never Unavailable once rows exist.
        assert fr.status in {"Current", "Pending Update", "Delayed", "Update Failed"}

    # Second sync same day upserts, never duplicates
    run_sync_fii_dii(engine, settings, run_date=date(2026, 12, 24), fetch_upstox=False)
    with engine.connect() as conn:
        assert conn.execute(select(func.count()).select_from(InstitutionalFlowDaily)).scalar_one() == 2

    # Network failure → freshness becomes Update Failed (previous rows kept)
    def boom(*a: object, **k: object) -> list[dict[str, object]]:
        raise FlowParseError("simulated WAF block")

    monkeypatch.setattr(pipeline, "fetch_nse_fii_dii", boom)
    res_fail = run_sync_fii_dii(engine, settings, run_date=date(2026, 12, 24), fetch_upstox=False)
    assert res_fail["error"] and "WAF" in res_fail["error"]
    with Session(engine) as session:
        fr = session.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "institutional_flows")).scalar_one()
        assert fr.status == "Update Failed"
        assert fr.row_count == 2
        assert "WAF" in fr.details_json["error"]


def test_flows_seeded_sources_and_mapping() -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    with engine.begin() as conn:
        seed_reference_tables(conn)
        codes = {r[0] for r in conn.execute(select(pipeline.DataSource.code)).all()}
    assert {"NSE_FII_DII_CASH", "UPSTOX_FII_DII", "NSDL_FPI_SECTOR", "MANUAL_FPI_UPLOAD", "ALPHADESK_FLOWS_ENGINE"}.issubset(codes)
    # Every mapped index symbol exists in the sector index links used elsewhere in AlphaDesk
    for sector, symbol in FPI_BACKTEST_INDEX_MAP.items():
        assert sector in FPI_SECTOR_NAMES
        assert symbol.startswith("NIFTY_")
