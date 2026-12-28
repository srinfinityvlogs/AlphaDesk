"""Phase 6 tests: study_v1.0 archive parsing, Multibaggers, Comebacks, Data Points, Themes, runner."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import date, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

import alphadesk.research.runner as runner_mod
from alphadesk.config import get_settings
from alphadesk.db import build_engine, init_schema
from alphadesk.models import (
    DataSource,
    DatasetFreshness,
    IndexConstituent,
    IndexMaster,
    IngestionRun,
    ResearchStudy,
    Sector,
    Stock,
    ThemeBasket,
)
from alphadesk.research.archive import (
    EQUITY_COLUMNS,
    INDEX_COLUMNS,
    _fetch_cached_batches,
    _parse_yf_wide,
    archive_paths,
    archive_ready,
)
from alphadesk.research.comebacks import compute_comebacks
from alphadesk.research.data_points import (
    SECTORAL_INDEX_LABELS,
    build_data_points_for_dates,
    latest_trading_dates,
)
from alphadesk.research.multibaggers import compute_multibaggers
from alphadesk.research.themes import (
    add_custom_theme,
    compute_theme_payloads,
    list_theme_baskets,
    remove_custom_theme,
    seed_preset_themes,
)
from alphadesk.calendar_seed import now_ist


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _stock_meta(symbols: list[str]) -> dict[str, dict[str, str]]:
    return {
        s: {
            "company_name": f"{s} Limited",
            "sector": "Capital Goods" if i % 2 == 0 else "Unclassified",
        }
        for i, s in enumerate(symbols)
    }


def _index_symbols() -> list[str]:
    return [
        "NIFTY_50",
        "NIFTY_500",
        "NIFTY_100",
        "NIFTY_SMALLCAP_250",
        *list(SECTORAL_INDEX_LABELS.keys())[:8],
    ]


def _make_index_frame(dates: pd.DatetimeIndex, symbols: list[str] | None = None) -> pd.DataFrame:
    syms = symbols or _index_symbols()
    frames = []
    n = len(dates)
    for j, sym in enumerate(syms):
        t = np.arange(n, dtype=float)
        base = 1000.0 * (j + 1)
        if sym == "NIFTY_50":
            close = 10000.0 * (1.0 + 0.00025 * t)
        elif sym == "NIFTY_500":
            close = 12000.0 * (1.0 + 0.00022 * t)
        elif sym == "NIFTY_SMALLCAP_250":
            close = 5000.0 * (1.0 + 0.00035 * t)
        else:
            close = base * (1.0 + 0.0001 * (j + 1) * t + 0.02 * np.sin(t / 40.0 + j))
        frames.append(
            pd.DataFrame(
                {
                    "index_symbol": sym,
                    "index_name": sym.replace("_", " ").title(),
                    "date": dates,
                    "open": close,
                    "high": close * 1.01,
                    "low": close * 0.99,
                    "close": close,
                }
            )
        )
    return pd.concat(frames, ignore_index=True)


def _make_equity_frame(dates: pd.DatetimeIndex, symbols: list[str]) -> pd.DataFrame:
    frames = []
    n = len(dates)
    years = np.arange(n, dtype=float) / 365.25
    for i, sym in enumerate(symbols):
        if sym == "AAA":
            close = 10.0 * (1.75 ** years)
        elif sym == "BBB":
            close = np.full(n, 100.0)
        else:
            g = 1.05 + 0.04 * i
            close = (20.0 + i) * (g ** years) * (1.0 + 0.03 * np.sin(np.arange(n) / 30.0 + i))
        frames.append(
            pd.DataFrame(
                {
                    "symbol": sym,
                    "date": dates,
                    "open": close,
                    "high": close * 1.01,
                    "low": close * 0.99,
                    "close": close,
                    "adj_close": close,
                    "volume": np.full(n, 10_000.0),
                }
            )
        )
    return pd.concat(frames, ignore_index=True)


# ---------------------------------------------------------------------------
# Archive: Yahoo wide parse & cached batches
# ---------------------------------------------------------------------------


def test_parse_yf_wide_handles_multiindex_cache_and_missing_symbols() -> None:
    idx = pd.to_datetime(["2024-01-02", "2024-01-03"])
    cols = pd.MultiIndex.from_product(
        [["AAA.NS", "BBB.NS"], ["Open", "High", "Low", "Close", "Adj Close", "Volume"]]
    )
    arr = np.array(
        [
            [100, 105, 99, 104, 103.5, 1000, 50, 51, 49, 50.5, 50.2, 2000],
            [104, 110, 103, 108, 107.5, 1100, np.nan, np.nan, np.nan, np.nan, np.nan, 0],
        ],
        dtype=float,
    )
    df = pd.DataFrame(arr, index=idx, columns=cols)
    out, fetched, failed = _parse_yf_wide(df, ["AAA", "BBB", "CCC"], ["AAA", "BBB", "CCC"])
    assert fetched == ["AAA", "BBB"]
    assert failed == ["CCC"]
    assert list(out.columns) == EQUITY_COLUMNS
    assert set(out["symbol"]) == {"AAA", "BBB"}
    aaa = out[out["symbol"] == "AAA"].sort_values("date")
    assert len(aaa) == 2
    assert aaa["adj_close"].iloc[0] == pytest.approx(103.5)
    # NaN Close day for BBB dropped, positive closes only.
    bbb = out[out["symbol"] == "BBB"]
    assert len(bbb) == 1
    assert bbb["close"].iloc[0] == pytest.approx(50.5)

    empty, f2, fa2 = _parse_yf_wide(pd.DataFrame(), ["AAA"], ["AAA"])
    assert empty.empty and f2 == [] and fa2 == ["AAA"]


def test_cached_batches_reuse_disk_without_network(monkeypatch, tmp_path: Path) -> None:
    raw = tmp_path / "batches"
    raw.mkdir()
    agg = pd.DataFrame(
        {
            "symbol": ["AAA", "AAA"],
            "date": [date(2024, 1, 2), date(2024, 1, 3)],
            "open": [9.5, 10.5],
            "high": [10.5, 11.5],
            "low": [9.0, 10.0],
            "close": [10.0, 11.0],
            "adj_close": [10.0, 11.0],
            "volume": [100.0, 200.0],
        }
    )
    agg.to_parquet(raw / "batch_000.parquet", index=False)
    (raw / "batch_000.json").write_text(
        json.dumps({"requested": ["AAA", "BBB"], "fetched": ["AAA"], "failed": ["BBB"]})
    )

    def _boom(*args, **kwargs):  # pragma: no cover - must not be called
        raise AssertionError("download should not be called on a warm cache")

    monkeypatch.setattr("alphadesk.research.archive._download_batch", _boom)
    frames, missing, calls, hits = _fetch_cached_batches(
        ["AAA", "BBB"], date(2024, 1, 1), date(2024, 1, 5), raw, "batch", 2, False, None
    )
    assert calls == 0 and hits == 1
    assert missing == ["BBB"]
    assert len(frames) == 1 and len(frames[0]) == 2


# ---------------------------------------------------------------------------
# Multibaggers
# ---------------------------------------------------------------------------


def test_multibaggers_detects_non_overlapping_episode_and_traits() -> None:
    dates = pd.bdate_range("2010-01-01", "2016-12-30")
    eq = _make_equity_frame(dates, ["AAA", "BBB"])
    # keep only the columns the study consumes (as the runner does)
    eq = eq[["symbol", "date", "close", "volume"]]
    idx = _make_index_frame(dates, ["NIFTY_500"])
    meta = _stock_meta(["AAA", "BBB"])
    as_of = dates[-1].date()
    res = compute_multibaggers(eq, idx, meta, as_of=as_of)
    s = res["summary"]
    assert s["universe_stocks"] == 2
    assert s["episodes_5x"] >= 1
    assert s["rows_total"] == s["episodes_5x"]
    rows = res["rows"]
    aaa = [r for r in rows if r["symbol"] == "AAA"]
    assert aaa, "AAA should produce a 5x episode"
    assert aaa[0]["multiple"] >= 5.0
    assert aaa[0]["company_name"] == "AAA Limited"
    assert aaa[0]["sector"] == "Capital Goods"
    # non-overlapping: AAA episodes must not overlap in entry/exit windows
    starts = [(r["entry_date"], r["exit_date"]) for r in aaa]
    for (_, prev_exit), (next_entry, _) in zip(starts, starts[1:]):
        assert next_entry > prev_exit
    # baseline & sectors exclude Unclassified
    sector_names = {row["sector"] for row in s["sectors"]}
    assert "Unclassified" not in sector_names
    assert "Capital Goods" in sector_names
    assert s["sector_labeled_stocks"] == 1
    assert s["sector_coverage_pct"] == pytest.approx(50.0)
    assert s["episodes_classified"] + s["episodes_unclassified"] == s["episodes_5x"]
    # traits: AAA is trending smoothly above 200-DMA at entry
    trait_keys = {t["key"] for t in s["trait_table"]}
    assert {"share_above_200dma", "share_positive_12m"} <= trait_keys
    assert 0 < s["base_rate_5x_pct"] <= 100


def test_multibaggers_empty_frame_is_honest() -> None:
    res = compute_multibaggers(
        pd.DataFrame(columns=["symbol", "date", "close", "volume"]),
        pd.DataFrame(columns=["index_symbol", "date", "close"]),
        {},
        as_of=date(2024, 1, 1),
    )
    assert res["summary"]["episodes_5x"] == 0
    assert res["rows"] == []


# ---------------------------------------------------------------------------
# Comebacks
# ---------------------------------------------------------------------------


def _comeback_series() -> tuple[pd.DatetimeIndex, np.ndarray]:
    # ~3 years of 100, crash to 8, base for ~1 year, then recover to ~120.
    dates = pd.bdate_range("2012-01-02", "2018-12-31")
    n = len(dates)
    close = np.full(n, 100.0)
    crash_start = int(n * 0.42)
    crash_end = crash_start + 15
    close[crash_start:crash_end] = np.linspace(100.0, 8.0, crash_end - crash_start)
    base_end = crash_end + 252
    close[crash_end:base_end] = 8.0 + 0.5 * np.sin(np.arange(base_end - crash_end) / 7.0)
    recover = np.linspace(8.0, 130.0, n - base_end)
    close[base_end:] = recover
    return dates, close


def test_comebacks_identifies_deep_fall_stage2_recovery() -> None:
    dates, close = _comeback_series()
    eq = pd.DataFrame(
        {"symbol": "PHOENIX", "date": dates, "close": close, "volume": 1000.0}
    )
    meta = {"PHOENIX": {"company_name": "Phoenix Ltd", "sector": "Capital Goods"}}
    res = compute_comebacks(eq, meta, as_of=dates[-1].date())
    s = res["summary"]
    assert s["comebacks"] == 1
    assert s["stocks_with_90pct_fall"] == 1
    assert s["rows_total"] == 1
    row = res["rows"][0]
    assert row["symbol"] == "PHOENIX"
    assert row["fall_pct"] <= -90.0
    assert row["rise_multiple"] >= 5.0
    assert row["old_peak_status"] in {"Below old peak", "Reclaimed old peak"}
    assert row["base_weeks"] >= 0
    assert len(res["cases"]) == 1
    case = res["cases"][0]
    assert case["symbol"] == "PHOENIX"
    assert {"peak", "trough", "reclaim", "high"} <= set(case["markers"].keys())
    assert case["rise_multiple"] == row["rise_multiple"]
    assert len(case["points"]) >= 2
    # Each session point has (d, c)
    assert {"d", "c"} <= set(case["points"][0].keys())


def test_comebacks_ignores_shallow_fall() -> None:
    dates = pd.bdate_range("2012-01-02", "2018-12-31")
    eq = pd.DataFrame({"symbol": "CALM", "date": dates, "close": 100.0, "volume": 1.0})
    res = compute_comebacks(eq, {}, as_of=dates[-1].date())
    assert res["summary"]["comebacks"] == 0
    assert res["rows"] == []
    assert res["cases"] == []


# ---------------------------------------------------------------------------
# Daily Data Points
# ---------------------------------------------------------------------------


def _data_point_fixture():
    dates = pd.bdate_range("2015-01-01", "2022-12-30")
    idx = _make_index_frame(dates)
    symbols = [f"S{i:02d}" for i in range(12)]
    n = len(dates)
    t = np.arange(n, dtype=float) / 365.25
    eq_frames = []
    for i, sym in enumerate(symbols):
        # i=0 strongest, i=11 weakest; all with a full history
        close = 100.0 * ((1.25 - 0.055 * i) ** t) * (1.0 + 0.02 * np.sin(t * 6 + i))
        eq_frames.append(pd.DataFrame({"symbol": sym, "date": dates, "close": close}))
    n50_eq = pd.concat(eq_frames, ignore_index=True)
    return idx, n50_eq, dates


def test_data_points_builds_all_seven_rule_cards() -> None:
    idx, n50_eq, dates = _data_point_fixture()
    as_of = dates[-1].date()
    latest = latest_trading_dates(idx, 2, as_of=as_of)
    assert len(latest) == 2 and latest[-1] == as_of
    out = build_data_points_for_dates(idx, n50_eq, latest)
    assert [d["as_of_date"] for d in out] == latest
    cards = out[-1]["cards"]
    ids = [c["id"] for c in cards]
    assert ids == [
        "drawdown_zone",
        "ytd_movers",
        "seasonality",
        "dma_regime",
        "ratio_small_large",
        "calendar_year_returns",
        "sector_ytd",
    ]
    for c in cards:
        assert c["source_label"] == "Calculated"
        assert c["rule"].startswith("DP-")
        assert c["formula"]
        assert c["insight"]
    by_id = {c["id"]: c for c in cards}
    # YTD leaders/laggards: top 5 + bottom 5 = 10 bars; strongest S00 leads
    hbar = by_id["ytd_movers"]["data"]
    assert len(hbar["items"]) == 10
    assert hbar["items"][0]["label"] == "S00"
    assert hbar["breadth_up"] + (12 - hbar["breadth_up"]) == 12
    # seasonality has 12 months with observation counts
    seas = by_id["seasonality"]["data"]["items"]
    assert len(seas) == 12 and all("win_rate_pct" in m and m["count"] > 0 for m in seas)
    # calendar years are oldest -> newest and current year flagged partial
    yrs = by_id["calendar_year_returns"]["data"]["items"]
    assert yrs[-1]["label"] == "2022" and yrs[-1]["partial"] is True
    assert all(not y.get("partial") for y in yrs[:-1])
    # drawdown points are rounded percents <= 0
    dd = by_id["drawdown_zone"]["data"]
    assert dd["current_pct"] <= 0
    assert all(p["v"] <= 0 for p in dd["points"])
    # ratio rebased to 100 at window start
    ratio_pts = by_id["ratio_small_large"]["data"]["points"]
    assert ratio_pts[0]["v"] == pytest.approx(100.0, abs=0.01)
    # sector YTD has one bar per available sectoral index (8)
    assert len(by_id["sector_ytd"]["data"]["items"]) == 8


def test_data_points_omit_cards_when_inputs_missing() -> None:
    # 6 months of a single index: only DP-1 (>=60 sessions) can pass; no stocks, no other indices.
    dates = pd.bdate_range("2022-01-03", "2022-06-30")
    idx = _make_index_frame(dates, ["NIFTY_50"])
    out = build_data_points_for_dates(
        idx, pd.DataFrame(columns=["symbol", "date", "close"]), [dates[-1].date()]
    )
    assert [c["id"] for c in out[0]["cards"]] == ["drawdown_zone"]
    assert latest_trading_dates(idx, 10, as_of=dates[-1].date())[-1] == dates[-1].date()
    # Under 60 sessions nothing is emitted at all (no approximated card).
    short_dates = pd.bdate_range("2022-04-01", "2022-05-31")
    short_idx = _make_index_frame(short_dates, ["NIFTY_50"])
    out_short = build_data_points_for_dates(
        short_idx, pd.DataFrame(columns=["symbol", "date", "close"]), [short_dates[-1].date()]
    )
    assert out_short[0]["cards"] == []


# ---------------------------------------------------------------------------
# Thematic baskets
# ---------------------------------------------------------------------------


def test_theme_payloads_equal_weight_and_coverage() -> None:
    dates = pd.bdate_range("2018-01-01", "2022-12-30")
    eq = _make_equity_frame(dates, ["AAA", "BBB"])
    baskets = [
        {
            "theme_id": 7,
            "slug": "test-basket",
            "name": "Test Basket",
            "description": "x",
            "symbols": ["AAA", "BBB", "GHOST"],
            "is_preset": False,
        }
    ]
    meta = _stock_meta(["AAA", "BBB"])
    as_of = dates[-1].date()
    payloads = compute_theme_payloads(eq, baskets, meta, as_of)
    assert len(payloads) == 1
    p = payloads[0]
    holdings = {h["symbol"]: h for h in p["holdings"]}
    ghost = holdings["GHOST"]
    assert ghost["available"] is False and ghost["missing_reason"]
    a1 = holdings["AAA"]["y1_pct"]
    b1 = holdings["BBB"]["y1_pct"]
    assert p["periods"]["y1"]["coverage"] == 2
    assert p["periods"]["y1"]["total"] == 3
    assert p["periods"]["y1"]["return_pct"] == pytest.approx(round((a1 + b1) / 2, 2), abs=0.01)
    # no look-ahead: every holding's latest date <= as_of
    assert all(h.get("latest_date", "") <= as_of.isoformat() for h in p["holdings"] if h.get("available"))
    # AAA outgrows BBB over 1Y and 5Y -> leader order
    assert p["leaders"][0]["symbol"] == "AAA"
    assert p["laggards"][0]["symbol"] == "BBB"


def test_theme_helpers_seed_and_manage_customs(tmp_path: Path) -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    inserted = seed_preset_themes(engine)
    assert inserted == 6
    assert seed_preset_themes(engine) == 0
    assert len(list_theme_baskets(engine)) == 6

    with pytest.raises(ValueError):
        add_custom_theme(engine, "Defence & Aerospace", ["HAL", "BEL"])  # preset slug protected
    with pytest.raises(ValueError):
        add_custom_theme(engine, "Too Small", ["AAA"])
    created = add_custom_theme(engine, "My Basket", ["aaa", "BBB", "AAA"], "note")
    assert created["slug"] == "my-basket" and created["symbols"] == ["AAA", "BBB"]
    assert any(b["slug"] == "my-basket" and not b["is_preset"] for b in list_theme_baskets(engine))
    with pytest.raises(ValueError):
        remove_custom_theme(engine, "defence-aerospace")
    assert remove_custom_theme(engine, "my-basket") is True
    assert remove_custom_theme(engine, "my-basket") is False


# ---------------------------------------------------------------------------
# Study runner end-to-end (SQLite + temp Parquet)
# ---------------------------------------------------------------------------


def _seed_stock_rows(engine, symbols: list[str]) -> None:
    ts = now_ist()
    with Session(engine) as session:
        sector = Sector(code="CAPITAL_GOODS", name="Capital Goods")
        session.add(sector)
        session.flush()
        for i, sym in enumerate(symbols):
            session.add(
                Stock(
                    symbol=sym,
                    company_name=f"{sym} Limited",
                    sector_id=sector.sector_id if i == 0 else None,
                    sector_source="NSE_INDEX" if i == 0 else None,
                    updated_at=ts,
                )
            )
        idx50 = IndexMaster(symbol="NIFTY_50", name="Nifty 50", category="BROAD", is_primary_benchmark=True)
        session.add(idx50)
        session.flush()
        stocks = session.execute(select(Stock).order_by(Stock.stock_id)).scalars().all()
        for s in stocks:
            session.add(
                IndexConstituent(
                    index_id=idx50.index_id,
                    stock_id=s.stock_id,
                    effective_from=date(2015, 1, 1),
                    effective_to=None,
                )
            )
        session.commit()


def test_run_studies_end_to_end_with_temp_parquet(monkeypatch, tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    settings = replace(get_settings(), data_dir=data_dir)
    paths = archive_paths(settings)
    paths["equity"].parent.mkdir(parents=True, exist_ok=True)

    dates = pd.bdate_range("2016-01-01", "2022-12-30")
    symbols = ["AAA", "BBB"] + [f"S{i:02d}" for i in range(10)]
    eq = _make_equity_frame(dates, symbols)
    idx = _make_index_frame(dates)
    eq.to_parquet(paths["equity"], index=False, compression="zstd")
    idx.to_parquet(paths["index"], index=False, compression="zstd")
    paths["manifest"].write_text(
        json.dumps(
            {
                "equities": {"sha256": "eq-sha"},
                "indices": {"sha256": "idx-sha"},
                "built_at": now_ist().isoformat(),
            }
        )
    )
    assert archive_ready(settings) is True

    engine = build_engine("sqlite://")
    init_schema(engine)
    _seed_stock_rows(engine, symbols)
    seed_preset_themes(engine)
    add_custom_theme(engine, "Test Basket", ["AAA", "GHOST"], "two symbols, one missing")

    as_of = dates[-1].date()
    res = runner_mod.run_studies(engine, settings, as_of=as_of, dp_days=2)
    assert res["as_of_date"] == as_of.isoformat()
    assert res["status"] == "Historical"  # archive end is 2022, well before today
    counts = res["counts"]
    assert counts["MULTIBAGGER"] == 1
    assert counts["COMEBACK"] == 1
    assert counts["DATA_POINTS"] == 2
    assert counts["THEME_BASKET"] == 7

    with engine.connect() as conn:
        mb = conn.execute(select(ResearchStudy).where(ResearchStudy.study_key == "multibaggers")).one()
        assert mb.methodology_version == "study_v1.0"
        assert mb.summary_json["episodes_5x"] >= 1
        assert len(mb.rows_json) == mb.summary_json["rows_total"]
        assert mb.caveats_text.startswith("Survivorship bias")

        cb = conn.execute(select(ResearchStudy).where(ResearchStudy.study_key == "comebacks")).one()
        assert "case_cards" in cb.summary_json

        dp_keys = conn.execute(
            select(ResearchStudy.study_key).where(ResearchStudy.study_type == "DATA_POINTS").order_by(ResearchStudy.study_key)
        ).scalars().all()
        assert len(dp_keys) == 2
        dp = conn.execute(select(ResearchStudy).where(ResearchStudy.study_key == dp_keys[-1])).one()
        card_ids = [c["id"] for c in dp.rows_json]
        assert "drawdown_zone" in card_ids and "ytd_movers" in card_ids

        custom = conn.execute(select(ResearchStudy).where(ResearchStudy.study_key == "theme:test-basket")).one()
        assert custom.as_of_date == as_of
        assert custom.summary_json["coverage"] == 1
        holdings = {h["symbol"]: h for h in custom.rows_json}
        assert holdings["GHOST"]["available"] is False
        assert holdings["AAA"]["ytd_pct"] is not None

        fresh = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "research_studies")).one()
        assert fresh.status == "Historical"
        assert fresh.latest_data_date == as_of
        assert fresh.warning_count == 1
        assert fresh.details_json["counts"]["MULTIBAGGER"] == 1
        assert fresh.details_json["theme_count"] == 7
        assert fresh.details_json["archive"]["equity_rows"] == len(eq)
        assert fresh.details_json["archive"]["equity_sha256"] == "eq-sha"

        run = conn.execute(select(IngestionRun).where(IngestionRun.job_name == "generate_studies")).one()
        assert run.status == "SUCCESS"
        src = conn.execute(select(DataSource).where(DataSource.source_id == fresh.source_id)).one()
        assert src.code == "ALPHADESK_RESEARCH_ENGINE"

        baskets = conn.execute(select(ThemeBasket)).all()
        assert len(baskets) == 7

    # ---- second run: custom basket removal clears stale snapshot & recomputes ----
    assert remove_custom_theme(engine, "test-basket") is True
    res2 = runner_mod.run_studies(
        engine,
        settings,
        as_of=as_of,
        skip_multibaggers=True,
        skip_comebacks=True,
        skip_data_points=True,
    )
    assert res2["counts"]["THEME_BASKET"] == 6
    with engine.connect() as conn:
        assert conn.execute(select(ResearchStudy).where(ResearchStudy.study_key == "theme:test-basket")).first() is None
        fresh = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "research_studies")).one()
        assert fresh.details_json["theme_count"] == 6

    # ---- failure: freshness becomes Update Failed and keeps the previous latest date ----
    def _fail(_settings):
        raise RuntimeError("simulated duckdb failure")

    monkeypatch.setattr(runner_mod, "_connect_archive", _fail)
    with pytest.raises(RuntimeError, match="simulated duckdb failure"):
        runner_mod.run_studies(engine, settings, as_of=as_of)
    with engine.connect() as conn:
        fresh = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "research_studies")).one()
        assert fresh.status == "Update Failed"
        assert fresh.latest_data_date == as_of
        assert "simulated duckdb failure" in fresh.details_json["error"]
        statuses = conn.execute(
            select(IngestionRun.status).where(IngestionRun.job_name == "generate_studies").order_by(IngestionRun.run_id)
        ).scalars().all()
        assert statuses[-1] == "FAILED"
        # previous snapshots survive a failed run
        assert conn.execute(select(ResearchStudy).where(ResearchStudy.study_key == "multibaggers")).first() is not None


def test_run_studies_requires_archive(tmp_path: Path) -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    settings = replace(get_settings(), data_dir=tmp_path / "empty")
    with pytest.raises(RuntimeError, match="archive not found"):
        runner_mod.run_studies(engine, settings)
