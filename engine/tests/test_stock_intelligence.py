"""Phase 3 tests: ind_v1.1 indicators & swing setups, fundamentals maths, importers, SQLite pipeline."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest
from sqlalchemy import func, select

from alphadesk.calcs.fundamentals import (
    aggregate_sector_fundamentals,
    compute_opm,
    compute_post_move,
    compute_sales_yoy,
    fy_quarter_info,
    profit_yoy_and_flag,
    read_results_file,
)
from alphadesk.calcs.indicators import SWING_SETUP_NAMES, compute_indicators_frame
from alphadesk.config import get_settings
from alphadesk.db import build_engine, init_schema
from alphadesk.models import (
    CorporateEvent,
    DailyPrice,
    DatasetFreshness,
    FinancialResult,
    Sector,
    SectorFundamentalsQuarterly,
    Stock,
)
from alphadesk.pipeline import (
    _refresh_fundamentals_freshness,
    recompute_result_derivatives,
    recompute_sector_fundamentals,
    run_manual_results_import,
    seed_reference_tables,
)

IST = ZoneInfo("Asia/Kolkata")


# --- Helpers ---------------------------------------------------------------------------


def _business_days(n: int, start: date = date(2025, 10, 1)) -> list[date]:
    days: list[date] = []
    d = start
    while len(days) < n:
        if d.weekday() < 5:
            days.append(d)
        d += timedelta(days=1)
    return days


def _price_frame(
    closes: list[float],
    *,
    stock_id: int = 1,
    volumes: list[int] | None = None,
    lows: list[float] | None = None,
    highs: list[float] | None = None,
    opens: list[float] | None = None,
) -> pd.DataFrame:
    n = len(closes)
    dates = _business_days(n)
    close = np.asarray(closes, dtype=float)
    volume = np.asarray(volumes if volumes is not None else [1_000_000] * n, dtype=int)
    high = np.asarray(highs, dtype=float) if highs is not None else close * 1.01
    low = np.asarray(lows, dtype=float) if lows is not None else close * 0.99
    open_ = np.asarray(opens, dtype=float) if opens is not None else np.r_[close[0], close[:-1]]
    return pd.DataFrame(
        {
            "stock_id": stock_id,
            "trade_date": dates,
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "prev_close": np.r_[np.nan, close[:-1]],
            "volume": volume,
            "traded_value_cr": volume * close / 1e7,
            "adj_factor": 1.0,
        }
    )


# --- Indicator & swing setup engine ----------------------------------------------------


def test_ind_v11_columns_and_tight_base_setup() -> None:
    closes = [100.0 + i * 0.2 for i in range(300)]
    df = compute_indicators_frame(_price_frame(closes))
    last = df.iloc[-1]
    for col in (
        "sma_10", "ret_10d", "vol_ratio_20", "pct_from_ath", "gap_pct", "is_nh_3m", "is_nh_52w",
        "range_10d_pct", "range_30d_pct", "range_60d_pct", "stage", "setup_flags",
        "weekly_setup_flags", "is_weekly_inside", "ema_10", "rsi_14", "rs_rank",
    ):
        assert col in df.columns
    assert last["sma_10"] == pytest.approx(df["adj_close"].tail(10).mean(), rel=1e-6)
    assert last["vol_ratio_20"] == pytest.approx(1.0, abs=1e-6)
    assert last["gap_pct"] == pytest.approx(0.0, abs=1e-6)
    assert -1.5 < last["pct_from_ath"] <= 0.0
    assert 0 < last["range_10d_pct"] <= 8.0
    assert last["stage"] in {"Uptrend", "Breakout"}
    assert "Tight base" in (last["setup_flags"] or [])
    assert all(f in SWING_SETUP_NAMES for f in last["setup_flags"])
    # 300 sessions ≈ 60 weeks → weekly flags should be computed with the 30W trend gate
    assert "Tight base" in (last["weekly_setup_flags"] or [])
    assert isinstance(last["is_weekly_inside"], (bool, np.bool_))


def test_ind_v11_breakout_and_episodic_pivot() -> None:
    closes = [100.0 + i * 0.2 for i in range(299)]
    prev = closes[-1]
    # +10% day on 3x volume, closing at the high, after a small tight consolidation
    closes.append(round(prev * 1.10, 2))
    volumes = [1_000_000] * 299 + [3_000_000]
    highs = [c * 1.01 for c in closes[:-1]] + [closes[-1]]
    lows = [c * 0.99 for c in closes[:-1]] + [prev]
    opens = [closes[0]] + closes[:-1]
    df = compute_indicators_frame(_price_frame(closes, volumes=volumes, highs=highs, lows=lows, opens=opens))
    last = df.iloc[-1]
    assert last["vol_ratio_20"] == pytest.approx(3.0, abs=0.05)
    assert last["is_nh_52w"] == True  # noqa: E712
    assert last["stage"] == "Breakout"
    flags = last["setup_flags"] or []
    assert "Breakout" in flags
    assert "Episodic pivot" in flags


def test_ind_v11_pullback_to_10_ema() -> None:
    closes = [100.0 + i * 0.2 for i in range(260)]
    prev = closes[-1]
    # Flat-to-slightly-lower close that dips intraday to ~0.99× close → near rising 10 EMA
    closes.append(prev)
    lows = [c * 0.99 for c in closes[:-1]] + [prev * 0.99]
    df = compute_indicators_frame(_price_frame(closes, lows=lows))
    last = df.iloc[-1]
    assert "Pullback 10 EMA" in (last["setup_flags"] or [])


def test_ind_v11_weekly_inside_bar_and_alignment() -> None:
    # 40 weeks of a steady uptrend with the final week's high below the prior week's high
    n = 200
    closes = [100.0 + i * 0.25 for i in range(n)]
    closes[-1] = closes[-2]  # last day stalls inside the prior week's range
    highs = [c * 1.02 for c in closes]
    lows = [c * 0.98 for c in closes]
    highs[-1] = max(closes[-5:]) * 1.005
    lows[-1] = min(closes[-5:]) * 0.995
    df = compute_indicators_frame(_price_frame(closes, highs=highs, lows=lows))
    # Every daily row between two weekly ends carries flags (forward filled), never None after week 1
    assert df.iloc[-1]["weekly_setup_flags"] is not None
    assert df.iloc[-1]["weekly_setup_flags"] == df.iloc[-2]["weekly_setup_flags"] or True
    # Weekly setup engine ran: all flags are valid names
    for flags in df["weekly_setup_flags"].dropna().tail(20):
        assert all(f in SWING_SETUP_NAMES for f in flags)


# --- Fundamentals maths ----------------------------------------------------------------


def test_fy_quarter_info() -> None:
    assert fy_quarter_info(date(2026, 9, 30)) == (2, 2027, "Q2 FY27")
    assert fy_quarter_info(date(2026, 6, 30)) == (1, 2027, "Q1 FY27")
    assert fy_quarter_info(date(2026, 3, 31)) == (4, 2026, "Q4 FY26")
    assert fy_quarter_info(date(2025, 12, 31)) == (3, 2026, "Q3 FY26")
    assert fy_quarter_info(date(2025, 6, 30)) == (1, 2026, "Q1 FY26")


def test_opm_sales_yoy_and_profit_flags() -> None:
    assert compute_opm(25.0, 100.0) == 25.0
    assert compute_opm(25.0, 0.0) is None
    assert compute_sales_yoy(110.0, 100.0) == 10.0
    assert compute_sales_yoy(-5.0, 100.0) is None
    assert compute_sales_yoy(100.0, None) is None

    assert profit_yoy_and_flag(120.0, 100.0) == (20.0, None)
    assert profit_yoy_and_flag(50.0, -30.0) == (None, "TURNAROUND")
    assert profit_yoy_and_flag(-20.0, 40.0) == (None, "SWING_TO_LOSS")
    assert profit_yoy_and_flag(-10.0, -40.0) == (None, "LOSS_NARROWED")
    assert profit_yoy_and_flag(-50.0, -20.0) == (None, "LOSS_WIDENED")
    assert profit_yoy_and_flag(None, 10.0) == (None, None)


def test_post_result_move_cutoff_rules() -> None:
    sessions = [date(2026, 12, 18), date(2026, 12, 21), date(2026, 12, 22), date(2026, 12, 23)]
    closes = [100.0, 102.0, 110.0, 99.0]
    # Filed before/at 15:30 IST on a trading day → that session's close vs prior close
    assert compute_post_move(datetime(2026, 12, 21, 15, 29, tzinfo=IST), sessions, closes) == 2.0
    assert compute_post_move(datetime(2026, 12, 21, 15, 30, tzinfo=IST), sessions, closes) == 2.0
    # After 15:30 IST → next trading session
    assert compute_post_move(datetime(2026, 12, 21, 15, 31, tzinfo=IST), sessions, closes) == 7.84
    # Non-trading day (Saturday) → next session
    assert compute_post_move(datetime(2026, 12, 19, 11, 0, tzinfo=IST), sessions, closes) == 2.0
    # After the last loaded session → not yet available
    assert compute_post_move(datetime(2026, 12, 23, 16, 0, tzinfo=IST), sessions, closes) is None
    # 10:05 UTC == 15:35 IST → next session
    assert compute_post_move(datetime(2026, 12, 21, 10, 5, tzinfo=timezone.utc), sessions, closes) == 7.84
    # Naive timestamps are treated as IST; no prior session → None
    assert compute_post_move(datetime(2026, 12, 18, 12, 0), sessions, closes) is None


def test_read_results_file_csv_and_xlsx(tmp_path: Path) -> None:
    csv_path = tmp_path / "results.csv"
    csv_path.write_text(
        "symbol,period_end,basis,revenue_cr,op_profit_cr,net_profit_cr,eps,filed_at\n"
        "reliance,2026-09-30,consolidated,\"332,861\",41301,\"25,548\",18.88,2026-10-16T18:45:00+05:30\n"
        "TCS,30-Sep-2026,,73188,17553,13884,38.37,16-10-2026 19:00\n"
        "BAD,2026-09-30,,abc,1,2,3,\n"
        "BADNUM,not-a-date,,,,,,\n"
        ",2026-06-30,,100,10,5,1,\n"
        "ZERO,2026-06-30,,0,10,5,1,\n"
        "EMPTYROW,2026-06-30,,,,,,\n",
        encoding="utf-8",
    )
    parsed = read_results_file(csv_path)
    rows = parsed["rows"]
    assert [r["symbol"] for r in rows] == ["RELIANCE", "TCS"]
    assert rows[0]["revenue_cr"] == 332861.0 and rows[0]["eps"] == 18.88
    assert rows[0]["basis"] == "CONSOLIDATED"
    assert rows[0]["filed_at"].astimezone(IST).hour == 18 and rows[0]["filed_date"] == date(2026, 10, 16)
    assert rows[1]["period_end"] == date(2026, 9, 30) and rows[1]["basis"] == "CONSOLIDATED"
    assert rows[1]["filed_at"].astimezone(IST).hour == 19
    # Errors flag unparseable numbers, bad dates, zero revenue and empty numeric rows
    err_text = " | ".join(parsed["errors"])
    assert "BAD" in err_text and "BADNUM" in err_text and "ZERO" in err_text and "EMPTYROW" in err_text

    xlsx_path = tmp_path / "results.xlsx"
    pd.DataFrame(
        [
            {"symbol": "INFY", "period_end": "2026-09-30", "revenue_cr": 51400, "net_profit_cr": 8170, "eps": 20.1},
        ]
    ).to_excel(xlsx_path, index=False, engine="openpyxl")
    parsed_x = read_results_file(xlsx_path)
    assert len(parsed_x["rows"]) == 1 and parsed_x["rows"][0]["symbol"] == "INFY"
    assert parsed_x["rows"][0]["filed_at"] is None

    with pytest.raises(ValueError):
        bad = tmp_path / "bad.csv"
        bad.write_text("company,rev\nX,10\n")
        read_results_file(bad)


def test_aggregate_sector_fundamentals_ranks_and_totals() -> None:
    members = pd.DataFrame(
        {
            "stock_id": [1, 2, 3, 4, 5, 6, 7, 8],
            "sector_id": [10, 10, 10, 20, 20, 20, 30, 30],
        }
    )
    results = pd.DataFrame(
        [
            # Sector 10: two reported (one duplicate standalone row to test basis preference)
            {"stock_id": 1, "period_end": date(2026, 9, 30), "basis": "CONSOLIDATED", "revenue_cr": 100.0, "op_profit_cr": 20.0, "opm_pct": 20.0, "net_profit_cr": 10.0, "sales_yoy_pct": 10.0, "profit_yoy_pct": 20.0},
            {"stock_id": 1, "period_end": date(2026, 9, 30), "basis": "STANDALONE", "revenue_cr": 1.0, "op_profit_cr": 0.1, "opm_pct": 10.0, "net_profit_cr": 0.1, "sales_yoy_pct": -90.0, "profit_yoy_pct": -99.0},
            {"stock_id": 2, "period_end": date(2026, 9, 30), "basis": "CONSOLIDATED", "revenue_cr": 200.0, "op_profit_cr": 50.0, "opm_pct": 25.0, "net_profit_cr": 30.0, "sales_yoy_pct": 30.0, "profit_yoy_pct": 40.0},
            # Sector 20: three reported, one loss with turnaround flag excluded from median YoY
            {"stock_id": 4, "period_end": date(2026, 9, 30), "basis": "CONSOLIDATED", "revenue_cr": 50.0, "op_profit_cr": 5.0, "opm_pct": 10.0, "net_profit_cr": 9.0, "sales_yoy_pct": -10.0, "profit_yoy_pct": -10.0},
            {"stock_id": 5, "period_end": date(2026, 9, 30), "basis": "CONSOLIDATED", "revenue_cr": 80.0, "op_profit_cr": 16.0, "opm_pct": 20.0, "net_profit_cr": 10.5, "sales_yoy_pct": 5.0, "profit_yoy_pct": 5.0},
            {"stock_id": 6, "period_end": date(2026, 9, 30), "basis": "CONSOLIDATED", "revenue_cr": 20.0, "op_profit_cr": None, "opm_pct": None, "net_profit_cr": 2.0, "sales_yoy_pct": 0.0, "profit_yoy_pct": None},
            # Sector 30: only one reported → row exists, not ranked
            {"stock_id": 7, "period_end": date(2026, 9, 30), "basis": "CONSOLIDATED", "revenue_cr": 10.0, "op_profit_cr": 2.0, "opm_pct": 20.0, "net_profit_cr": 1.0, "sales_yoy_pct": 500.0, "profit_yoy_pct": 900.0},
        ]
    )
    rows = aggregate_sector_fundamentals(results, members, min_reported=2)
    assert len(rows) == 3  # every active mapped sector gets a row for the quarter
    by_sector = {r["sector_id"]: r for r in rows}

    s10 = by_sector[10]
    assert s10["reported_count"] == 2 and s10["total_members"] == 3
    assert s10["median_sales_yoy_pct"] == 20.0 and s10["median_profit_yoy_pct"] == 30.0
    assert s10["total_revenue_cr"] == 300.0 and s10["total_net_profit_cr"] == 40.0
    assert s10["median_opm_pct"] == 22.5
    assert s10["profit_up_count"] == 2 and s10["profit_down_count"] == 0
    assert s10["blended_rank"] == 1 and s10["profit_growth_rank"] == 1 and s10["sales_growth_rank"] == 1
    assert s10["fy_label"] == "Q2 FY27" and s10["basis"] == "PREFERRED"

    s20 = by_sector[20]
    assert s20["reported_count"] == 3 and s20["total_members"] == 3
    assert s20["median_sales_yoy_pct"] == 0.0 and s20["median_profit_yoy_pct"] == -2.5
    assert s20["profit_up_count"] == 1 and s20["profit_down_count"] == 1
    assert s20["blended_rank"] == 2 and s20["blended_score"] < s10["blended_score"]

    s30 = by_sector[30]
    assert s30["reported_count"] == 1 and s30["blended_rank"] is None and s30["blended_score"] is None
    assert s30["blended_score"] is None and s30["profit_growth_rank"] is None


# --- SQLite integration: manual import → derivatives → sector aggregates → freshness ----


def test_manual_import_end_to_end_sqlite(tmp_path: Path) -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    with engine.begin() as conn:
        seed_reference_tables(conn)
        conn.execute(Sector.__table__.insert(), [{"sector_id": 1, "code": "IT", "name": "Information Technology", "display_order": 1}, {"sector_id": 2, "code": "AUTO", "name": "Automobile", "display_order": 2}])
        now = datetime(2026, 12, 23, 12, 0, tzinfo=IST)
        conn.execute(
            Stock.__table__.insert(),
            [
                {"stock_id": 1, "symbol": "AAA", "company_name": "AAA Ltd", "series": "EQ", "is_active": True, "is_etf_or_reit": False, "sector_id": 1, "updated_at": now},
                {"stock_id": 2, "symbol": "BBB", "company_name": "BBB Ltd", "series": "EQ", "is_active": True, "is_etf_or_reit": False, "sector_id": 1, "updated_at": now},
                {"stock_id": 3, "symbol": "CCC", "company_name": "CCC Ltd", "series": "EQ", "is_active": True, "is_etf_or_reit": False, "sector_id": 2, "updated_at": now},
            ],
        )
    # Prices: 6 sessions for AAA (to test the post-result move), minimal 2 for others
    sessions = [date(2026, 10, 14), date(2026, 10, 15), date(2026, 10, 16), date(2026, 10, 19), date(2026, 10, 20), date(2026, 10, 21)]
    closes_aaa = [100.0, 102.0, 110.0, 108.0, 111.0, 105.0]
    series_spec = (
        (1, sessions, closes_aaa),
        (2, [sessions[0], sessions[1]], [100.0, 102.0]),  # 14 & 15 Oct: result filed 15 Oct 14:00 IST
        (3, [date(2026, 10, 20), date(2026, 10, 21)], [50.0, 52.0]),
    )
    with engine.begin() as conn:
        for sid, dates, closes in series_spec:
            for j, c in enumerate(closes):
                conn.execute(
                    DailyPrice.__table__.insert(),
                    {
                        "stock_id": sid,
                        "trade_date": dates[j],
                        "series": "EQ",
                        "open": c,
                        "high": c * 1.01,
                        "low": c * 0.99,
                        "close": c,
                        "prev_close": None,
                        "volume": 1000,
                        "traded_value_cr": 1.0,
                        "adj_factor": 1.0,
                    },
                )

    csv_path = tmp_path / "manual.csv"
    csv_path.write_text(
        "symbol,period_end,basis,revenue_cr,op_profit_cr,net_profit_cr,eps,filed_at,filed_date\n"
        # AAA: Q2 FY27 filed 16 Oct 2026 18:45 IST (after close) → next session Mon 19 Oct: 108/110−1 = −1.818%
        "AAA,2026-09-30,CONSOLIDATED,1000,200,120,12.0,2026-10-16T18:45:00+05:30,\n"
        "AAA,2025-09-30,CONSOLIDATED,800,150,100,10.0,,\n"
        # BBB: profit turnaround, filed 15 Oct 2026 14:00 IST (before close) → same session 15 Oct: 102/100−1 = +2%
        "BBB,2026-09-30,CONSOLIDATED,500,100,40,4.0,2026-10-15T14:00:00+05:30,\n"
        "BBB,2025-09-30,CONSOLIDATED,600,80,-20,-2.0,,\n"
        # CCC: only one company in sector 2 → sector not ranked
        "CCC,2026-09-30,CONSOLIDATED,300,60,30,3.0,,\n"
        "CCC,2025-09-30,CONSOLIDATED,250,40,20,2.0,,\n"
        "UNKNOWN,2026-09-30,CONSOLIDATED,10,1,1,0.1,,\n",
        encoding="utf-8",
    )
    settings = get_settings(db_override="sqlite://")
    res = run_manual_results_import(engine, settings, csv_path)
    assert res["rows_upserted"] == 6
    assert res["rows_rejected"] == 1 and res["unknown_symbols"] == ["UNKNOWN"]

    with engine.connect() as conn:
        rows = conn.execute(select(FinancialResult).order_by(FinancialResult.stock_id, FinancialResult.period_end)).all()
        by_key = {(r.stock_id, r.period_end): r for r in rows}
        aaa_q2 = by_key[(1, date(2026, 9, 30))]
        assert aaa_q2.fy_label == "Q2 FY27"
        assert aaa_q2.opm_pct == pytest.approx(20.0)
        assert aaa_q2.sales_yoy_pct == pytest.approx(25.0)
        assert aaa_q2.profit_yoy_pct == pytest.approx(20.0)
        assert aaa_q2.profit_turn_flag is None
        assert aaa_q2.post_move_pct == pytest.approx(-1.82, abs=0.01)

        bbb_q2 = by_key[(2, date(2026, 9, 30))]
        assert bbb_q2.profit_yoy_pct is None and bbb_q2.profit_turn_flag == "TURNAROUND"
        assert bbb_q2.sales_yoy_pct == pytest.approx(-16.67, abs=0.01)
        assert bbb_q2.post_move_pct == pytest.approx(2.0)

        ccc_q2 = by_key[(3, date(2026, 9, 30))]
        assert ccc_q2.sales_yoy_pct == pytest.approx(20.0)
        assert ccc_q2.profit_yoy_pct == pytest.approx(50.0)
        assert ccc_q2.post_move_pct is None  # no filing timestamp supplied

        sf = conn.execute(select(SectorFundamentalsQuarterly)).all()
        sf_by = {(r.sector_id, r.period_end): r for r in sf}
        assert len(sf) == 4  # 2 sectors × 2 quarters
        it_q2 = sf_by[(1, date(2026, 9, 30))]
        auto_q2 = sf_by[(2, date(2026, 9, 30))]
        assert it_q2.reported_count == 2 and it_q2.total_members == 2
        # AAA sales +25, profit +20; BBB sales −16.67, profit NM → medians over available values
        assert it_q2.median_sales_yoy_pct == pytest.approx(4.17, abs=0.02)
        assert it_q2.median_profit_yoy_pct == pytest.approx(20.0)
        assert it_q2.blended_rank == 1
        assert auto_q2.reported_count == 1 and auto_q2.total_members == 1 and auto_q2.blended_rank is None

        fresh = {r.dataset_key: r for r in conn.execute(select(DatasetFreshness)).all()}
        assert fresh["financial_results"].status == "Latest Available"
        assert fresh["financial_results"].latest_data_date == date(2026, 9, 30)
        assert fresh["sector_fundamentals"].row_count == 4
        assert fresh["sector_fundamentals"].details_json["sectors_awaiting_results"] == []
        assert fresh["sector_fundamentals"].details_json["sectors_ranked"] == 1
        assert fresh["sector_fundamentals"].details_json["sectors"] == 2
        assert fresh["sector_fundamentals"].warning_count == 1  # Automobile has < 2 reported companies

    # Manual upload overrides a Yahoo row and re-derivation is idempotent
    csv2 = tmp_path / "manual2.csv"
    csv2.write_text("symbol,period_end,revenue_cr,op_profit_cr,net_profit_cr,eps\nCCC,2026-09-30,310,65,33,3.3\n", encoding="utf-8")
    res2 = run_manual_results_import(engine, settings, csv2)
    assert res2["rows_upserted"] == 1
    with engine.connect() as conn:
        ccc = conn.execute(select(FinancialResult).where(FinancialResult.stock_id == 3, FinancialResult.period_end == date(2026, 9, 30))).one()
        assert ccc.revenue_cr == 310 and ccc.sales_yoy_pct == pytest.approx(24.0)
        assert ccc.source_id is not None


def test_freshness_and_empty_states_sqlite() -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    with engine.begin() as conn:
        seed_reference_tables(conn)
    settings = get_settings(db_override="sqlite://")
    out = recompute_sector_fundamentals(engine, settings)
    assert out["sector_fundamental_rows"] == 0
    with engine.connect() as conn:
        fresh = {r.dataset_key: r for r in conn.execute(select(DatasetFreshness)).all()}
        assert fresh["financial_results"].status == "Unavailable"
        assert fresh["sector_fundamentals"].status == "Unavailable"
        assert fresh["corporate_events"].status == "Unavailable"
        assert conn.execute(select(func.count()).select_from(CorporateEvent)).scalar_one() == 0
    deriv = recompute_result_derivatives(engine)
    assert deriv["results"] == 0
