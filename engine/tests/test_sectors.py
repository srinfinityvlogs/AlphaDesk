"""Unit tests for Phase 2 sector composites, RRG approximation and rank-shift logic."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import numpy as np
import pandas as pd
import pytest
from sqlalchemy import func, select

from alphadesk.calcs.sectors import (
    RRG_WINDOWS,
    add_rank_positions_and_shift,
    classify_rrg_quadrants,
    compute_rrg_series,
    compute_sector_composites,
)
from alphadesk.config import get_settings
from alphadesk.db import build_engine, init_schema, upsert_rows
from alphadesk.models import (
    DailyPrice,
    DataSource,
    DatasetFreshness,
    IndexDaily,
    IndexMaster,
    IndexRrgDaily,
    Sector,
    SectorMetricsDaily,
    Stock,
)
from alphadesk.pipeline import recompute_sector_intelligence


def _weekdays(start: date, n: int) -> list[date]:
    days: list[date] = []
    cur = start
    while len(days) < n:
        if cur.weekday() < 5:
            days.append(cur)
        cur += timedelta(days=1)
    return days


def test_sector_composite_equal_weight_breadth_and_anomaly_exclusion() -> None:
    days = _weekdays(date(2025, 6, 2), 80)
    rows = []
    # AAA: flat 100 until final day, then +3%
    # BBB: flat 200 until final day, then -1%
    # DDD: flat 50 until final day then -50% but excluded as unverified anomaly
    for i, d in enumerate(days):
        last = i == len(days) - 1
        rows.append({"stock_id": 1, "trade_date": d, "adj_close": 103.0 if last else 100.0})
        rows.append({"stock_id": 2, "trade_date": d, "adj_close": 198.0 if last else 200.0})
        rows.append({"stock_id": 4, "trade_date": d, "adj_close": 25.0 if last else 50.0})
    prices = pd.DataFrame(rows)
    members = pd.DataFrame(
        [
            {"stock_id": 1, "sector_id": 10, "symbol": "AAA"},
            {"stock_id": 2, "sector_id": 10, "symbol": "BBB"},
            {"stock_id": 4, "sector_id": 10, "symbol": "DDD"},
        ]
    )
    excluded = {(4, days[-1])}
    out = compute_sector_composites(prices, members, days, excluded_stock_dates=excluded)
    assert len(out) == 80
    last = out.iloc[-1]

    # Composite return = mean(+3%, -1%) = +1.0%; anomalous DDD excluded
    assert last["ret_1d"] == pytest.approx(1.0, abs=1e-4)
    assert last["close"] == pytest.approx(101.0, abs=1e-4)
    assert last["ret_4w"] == pytest.approx(1.0, abs=1e-4)
    assert int(last["advances"]) == 1
    assert int(last["declines"]) == 1
    assert int(last["unchanged"]) == 0
    assert last["strongest_symbol"] == "AAA"
    assert last["strongest_ret_1d"] == pytest.approx(3.0, abs=1e-4)
    assert int(last["members"]) == 3
    assert int(last["eligible_50dma"]) == 3
    # AAA above 50 DMA, BBB and (still-eligible) DDD below -> 1 of 3
    assert last["pct_above_50dma"] == pytest.approx(100.0 / 3.0, abs=1e-3)

    # Warm-up: no 4W return before 20 prior sessions, no 50 DMA before 50 sessions
    assert pd.isna(out.iloc[0]["ret_1d"])
    assert pd.isna(out.iloc[19]["ret_4w"])
    assert int(out.iloc[48]["eligible_50dma"]) == 0
    assert pd.isna(out.iloc[48]["pct_above_50dma"])
    assert int(out.iloc[49]["eligible_50dma"]) == 3
    assert out.iloc[49]["pct_above_50dma"] == pytest.approx(0.0)

    # Without excluding the anomaly, the equal-weight return would be crushed to -16%
    included = compute_sector_composites(prices, members, days, excluded_stock_dates=set())
    assert included.iloc[-1]["ret_1d"] == pytest.approx((-50.0 + 3.0 - 1.0) / 3.0, abs=1e-4)


def test_classify_rrg_quadrants_boundaries() -> None:
    ratio = pd.Series([100.0, 100.0, 99.99, 99.99, np.nan, 101.0])
    momentum = pd.Series([100.0, 99.99, 99.99, 100.0, 100.0, np.nan])
    q = classify_rrg_quadrants(ratio, momentum)
    assert list(q.iloc[:4]) == ["Leading", "Weakening", "Lagging", "Improving"]
    assert pd.isna(q.iloc[4])
    assert pd.isna(q.iloc[5])


def test_rrg_formula_warmup_and_weekly_resample() -> None:
    days = _weekdays(date(2025, 6, 2), 120)
    t = np.arange(len(days))
    entity = pd.Series(100.0 * (1.0005 ** t), index=pd.to_datetime(days))
    bench = pd.Series(100.0, index=pd.to_datetime(days))

    daily = compute_rrg_series(entity, bench, "daily")
    assert len(daily) == 120
    # RS = 100 * entity / benchmark; monotonic relative strength stays above 100
    assert daily["rs"].iloc[0] == pytest.approx(100.0, abs=1e-4)
    assert daily["rs"].iloc[-1] == pytest.approx(100.0 * 1.0005 ** 119, abs=1e-2)
    # Daily windows: SMA50 then EMA15 for ratio; ratio shift + EMA15 for momentum
    slow, smooth = RRG_WINDOWS["daily"]
    assert slow == 50 and smooth == 15
    ratio_valid = daily["rs_ratio"].first_valid_index()
    mom_valid = daily["rs_momentum"].first_valid_index()
    assert daily.index.get_loc(ratio_valid) == 49 + (smooth - 1)
    assert daily.index.get_loc(mom_valid) == 49 + (smooth - 1) + 1 + (smooth - 1)
    assert daily.loc[ratio_valid, "rs_ratio"] > 100.0
    assert daily["quadrant"].iloc[:63].isna().all()
    assert set(daily["quadrant"].dropna().unique()) <= {"Leading", "Weakening", "Lagging", "Improving"}

    weekly = compute_rrg_series(entity, bench, "weekly")
    expected_weeks = pd.Series(pd.to_datetime(days)).dt.to_period("W-FRI").nunique()
    assert len(weekly) == expected_weeks
    # Weekly anchors must be the last trading date of each week (Fridays in this synthetic set)
    assert all(ts.day_of_week == 4 or ts == weekly.index[-1] for ts in weekly.index)
    # Weekly windows: 10-week SMA + 3-week EMA
    wslow, wsmooth = RRG_WINDOWS["weekly"]
    assert weekly["rs_ratio"].first_valid_index() is not None
    ratio_pos = weekly.index.get_loc(weekly["rs_ratio"].first_valid_index())
    assert ratio_pos == (wslow - 1) + (wsmooth - 1)
    # Short history never raises and yields all-NaN indicator columns
    short = compute_rrg_series(entity.iloc[:5], bench.iloc[:5], "daily")
    assert len(short) == 5
    assert short["rs_ratio"].isna().all() and short["rs_momentum"].isna().all()
    with pytest.raises(ValueError):
        compute_rrg_series(entity, bench, "monthly")


def test_rank_positions_and_15d_change() -> None:
    days = _weekdays(date(2026, 1, 5), 21)
    rows = []
    for i, d in enumerate(days):
        if i < 10:
            s1, s2, s3 = 90.0, 95.0, 100.0
        else:
            s1, s2, s3 = 110.0, 95.0, 80.0
        for sid, val in ((1, s1), (2, s2), (3, s3)):
            rows.append(
                {
                    "sector_id": sid,
                    "trade_date": d,
                    "benchmark_index_id": 5,
                    "timeframe": "daily",
                    "rs_ratio": val,
                }
            )
        rows.append(
            {
                "sector_id": 1,
                "trade_date": d,
                "benchmark_index_id": 5,
                "timeframe": "weekly",
                "rs_ratio": 101.0,
            }
        )
    out = add_rank_positions_and_shift(pd.DataFrame(rows), rank_change_sessions=15)
    daily = out[out["timeframe"] == "daily"]
    last = daily[daily["trade_date"] == days[-1]].set_index("sector_id")
    assert int(last.loc[1, "rank_pos"]) == 1
    assert int(last.loc[2, "rank_pos"]) == 2
    assert int(last.loc[3, "rank_pos"]) == 3
    # 15 sessions ago (index 5) ranks were s3=1, s2=2, s1=3 -> change = old - new
    assert int(last.loc[1, "rank_change_15d"]) == 2
    assert int(last.loc[2, "rank_change_15d"]) == 0
    assert int(last.loc[3, "rank_change_15d"]) == -2
    # First 15 daily sessions have no 15-day-ago rank
    first = daily[daily["trade_date"] == days[0]]
    assert first["rank_change_15d"].isna().all()
    weekly = out[out["timeframe"] == "weekly"]
    assert weekly["rank_change_15d"].isna().all()
    assert int(weekly["rank_pos"].dropna().iloc[0]) == 1


def test_recompute_sector_intelligence_sqlite_end_to_end() -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    days = _weekdays(date(2026, 8, 3), 95)  # 95 sessions > 80-day daily RRG warm-up
    now = datetime(2026, 12, 23, 12, 0, tzinfo=timezone.utc)

    with engine.begin() as conn:
        upsert_rows(
            conn,
            DataSource.__table__,
            [
                {
                    "code": "ALPHADESK_SECTOR_ENGINE",
                    "name": "AlphaDesk Sector Engine",
                    "base_url": "internal://alphadesk/sectors",
                    "classification": "E",
                    "expected_schedule": "Post-Bhavcopy daily",
                    "terms_note": "test",
                    "personal_only": False,
                }
            ],
            conflict_cols=["code"],
        )
        upsert_rows(
            conn,
            IndexMaster.__table__,
            [
                {"symbol": "NIFTY_500", "name": "Nifty 500", "category": "BROAD", "is_primary_benchmark": True},
                {"symbol": "NIFTY_TOTAL_MARKET", "name": "Nifty Total Market", "category": "BROAD", "is_primary_benchmark": False},
                {"symbol": "NIFTY_IT", "name": "Nifty IT", "category": "SECTORAL", "is_primary_benchmark": False},
            ],
            conflict_cols=["symbol"],
        )
        idx_map = {
            r.symbol: r.index_id
            for r in conn.execute(select(IndexMaster.symbol, IndexMaster.index_id)).all()
        }
        upsert_rows(
            conn,
            Sector.__table__,
            [
                {"code": "INFORMATION_TECHNOLOGY", "name": "Information Technology", "display_order": 100},
                {"code": "AUTOMOBILE_AND_AUTO_COMPONENTS", "name": "Automobile and Auto Components", "display_order": 100},
            ],
            conflict_cols=["code"],
        )
        sec_map = {r.code: r.sector_id for r in conn.execute(select(Sector.code, Sector.sector_id)).all()}
        upsert_rows(
            conn,
            Stock.__table__,
            [
                {"symbol": "AAA", "company_name": "AAA Ltd", "series": "EQ", "is_active": True, "is_etf_or_reit": False, "sector_id": sec_map["INFORMATION_TECHNOLOGY"], "updated_at": now},
                {"symbol": "BBB", "company_name": "BBB Ltd", "series": "EQ", "is_active": True, "is_etf_or_reit": False, "sector_id": sec_map["INFORMATION_TECHNOLOGY"], "updated_at": now},
                {"symbol": "CCC", "company_name": "CCC Ltd", "series": "EQ", "is_active": True, "is_etf_or_reit": False, "sector_id": sec_map["AUTOMOBILE_AND_AUTO_COMPONENTS"], "updated_at": now},
            ],
            conflict_cols=["symbol"],
        )
        stock_map = {r.symbol: r.stock_id for r in conn.execute(select(Stock.symbol, Stock.stock_id)).all()}

        idx_rows = []
        px_rows = []
        for i, d in enumerate(days):
            idx_rows.append({"index_id": idx_map["NIFTY_500"], "trade_date": d, "close": 100.0 + i * 0.1})
            idx_rows.append({"index_id": idx_map["NIFTY_TOTAL_MARKET"], "trade_date": d, "close": 200.0 + i * 0.2})
            idx_rows.append({"index_id": idx_map["NIFTY_IT"], "trade_date": d, "close": 1000.0 + i * 2.0})
            px_rows.append({"stock_id": stock_map["AAA"], "trade_date": d, "series": "EQ", "open": 100.0 + i, "high": 101.0 + i, "low": 99.0 + i, "close": 100.0 + i, "prev_close": 100.0 + i - 1 if i else 100.0, "volume": 1000, "traded_value_cr": 1.0, "adj_factor": 1.0})
            px_rows.append({"stock_id": stock_map["BBB"], "trade_date": d, "series": "EQ", "open": 50.0, "high": 51.0, "low": 49.0, "close": 50.0, "prev_close": 50.0, "volume": 1000, "traded_value_cr": 1.0, "adj_factor": 1.0})
            px_rows.append({"stock_id": stock_map["CCC"], "trade_date": d, "series": "EQ", "open": 20.0 + i * 0.5, "high": 21.0 + i * 0.5, "low": 19.0 + i * 0.5, "close": 20.0 + i * 0.5, "prev_close": 20.0 + (i - 1) * 0.5 if i else 20.0, "volume": 1000, "traded_value_cr": 1.0, "adj_factor": 1.0})
        upsert_rows(conn, IndexDaily.__table__, idx_rows, conflict_cols=["index_id", "trade_date"])
        upsert_rows(conn, DailyPrice.__table__, px_rows, conflict_cols=["stock_id", "trade_date"], chunk_size=500)

    settings = get_settings()
    res = recompute_sector_intelligence(engine, settings)
    assert res["sector_rows"] > 0
    assert res["index_rrg_rows"] > 0
    assert res["latest_date"] == days[-1].isoformat()
    assert set(res["thin_sectors"]) == {"AUTOMOBILE_AND_AUTO_COMPONENTS", "INFORMATION_TECHNOLOGY"}

    with engine.connect() as conn:
        # Sector metrics: daily rows exist for both benchmarks present with data and both timeframes
        tf_counts = dict(
            conn.execute(
                select(SectorMetricsDaily.timeframe, func.count()).group_by(SectorMetricsDaily.timeframe)
            ).all()
        )
        assert tf_counts.get("daily", 0) > 0
        assert tf_counts.get("weekly", 0) > 0
        latest_daily = conn.execute(
            select(
                SectorMetricsDaily.sector_id,
                SectorMetricsDaily.rs_ratio,
                SectorMetricsDaily.rs_momentum,
                SectorMetricsDaily.quadrant,
                SectorMetricsDaily.rank_pos,
                SectorMetricsDaily.strongest_symbol,
            )
            .where(SectorMetricsDaily.timeframe == "daily")
            .where(SectorMetricsDaily.trade_date == days[-1])
            .where(SectorMetricsDaily.benchmark_index_id == idx_map["NIFTY_TOTAL_MARKET"])
        ).mappings().all()
        assert len(latest_daily) == 2
        it_row = next(r for r in latest_daily if r["sector_id"] == sec_map["INFORMATION_TECHNOLOGY"])
        assert it_row["rs_ratio"] is not None and it_row["rs_momentum"] is not None
        assert it_row["quadrant"] in {"Leading", "Weakening", "Lagging", "Improving"}
        assert it_row["strongest_symbol"] == "AAA"
        assert it_row["rank_pos"] == 2
        auto_row = next(r for r in latest_daily if r["sector_id"] == sec_map["AUTOMOBILE_AND_AUTO_COMPONENTS"])
        assert auto_row["rank_pos"] == 1

        # Index RRG rows exist and the IT sector link is populated
        assert conn.execute(select(func.count()).select_from(IndexRrgDaily)).scalar_one() > 0
        linked = conn.execute(
            select(Sector.linked_index_id).where(Sector.code == "INFORMATION_TECHNOLOGY")
        ).scalar_one()
        assert linked == idx_map["NIFTY_IT"]
        fresh = conn.execute(
            select(
                DatasetFreshness.status,
                DatasetFreshness.row_count,
                DatasetFreshness.warning_count,
                DatasetFreshness.details_json,
            ).where(DatasetFreshness.dataset_key == "sector_metrics")
        ).mappings().one()
        assert fresh["status"] in {"Current", "Latest Available", "Pending Update"}
        assert fresh["row_count"] == res["sector_metrics_table_rows"] + res["index_rrg_table_rows"]
        assert fresh["warning_count"] == 2
        assert fresh["details_json"]["mapped_active_stocks"] == 3
        assert fresh["details_json"]["unmapped_active_stocks"] == 0
