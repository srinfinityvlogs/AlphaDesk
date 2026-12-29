"""Phase 9 tests: weekly NSE index valuation archive -> index_valuation_history (index_val_v1.0)."""

from __future__ import annotations

from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest
from sqlalchemy import select

import alphadesk.pipeline as pipeline_mod
from alphadesk.collectors.http_client import SourceNotFoundError
from alphadesk.collectors.nse_indices import (
    backfill_index_valuations,
    weekly_sample_dates,
)
from alphadesk.config import get_settings
from alphadesk.db import build_engine, init_schema
from alphadesk.models import DatasetFreshness, IndexMaster, IndexValuationHistory
from alphadesk.pipeline import run_backfill_index_valuations, seed_reference_tables

CSV_TEMPLATE = (
    "Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,"
    "Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield\n"
    "Nifty 50,{d},25000,25200,24900,{close},100,0.40,-,-,{pe},3.50,1.20\n"
    "Nifty Bank,{d},62000,62500,61500,63000,200,0.32,-,-,18.40,2.90,0.80\n"
    "Nifty Not Tracked,{d},100,101,99,100,1,1.0,-,-,12.00,1.00,0.50\n"
)


class FakeClient:
    def __init__(self, missing: set[str] | None = None) -> None:
        self.missing = missing or set()
        self.urls: list[str] = []

    def fetch_cached(self, url: str, rel: str):
        self.urls.append(url)
        if any(m in url for m in self.missing):
            raise SourceNotFoundError(url)
        # DDMMYYYY in url -> date
        token = url.rsplit("_", 1)[-1].replace(".csv", "")
        d = f"{token[0:2]}-{token[2:4]}-{token[4:8]}"
        close = 25000 + len(self.urls)
        return (
            CSV_TEMPLATE.format(d=d, close=close, pe=22.5 + 0.01 * len(self.urls)).encode("utf-8"),
            False,
        )


@pytest.fixture()
def env(tmp_path: Path):
    url = f"sqlite:///{tmp_path / 'phase9.db'}"
    engine = build_engine(url)
    init_schema(engine)
    with engine.begin() as conn:
        seed_reference_tables(conn)
        conn.execute(
            IndexMaster.__table__.insert(),
            [
                {"symbol": "NIFTY_50", "name": "Nifty 50", "category": "BROAD", "is_primary_benchmark": True},
                {"symbol": "NIFTY_BANK", "name": "Nifty Bank", "category": "SECTORAL", "is_primary_benchmark": True},
            ],
        )
    settings = replace(get_settings(db_override=url), data_dir=tmp_path)
    return engine, settings


def test_weekly_sample_dates_are_fridays_capped_at_end() -> None:
    # 2026-01-01 is a Thursday -> first Friday 2026-01-02
    got = weekly_sample_dates(date(2026, 1, 1), date(2026, 1, 31))
    assert got == [date(2026, 1, 2), date(2026, 1, 9), date(2026, 1, 16), date(2026, 1, 23), date(2026, 1, 30)]
    assert weekly_sample_dates(date(2026, 1, 10), date(2026, 1, 12)) == []
    assert weekly_sample_dates(date(2026, 1, 1), date(2026, 1, 2)) == [date(2026, 1, 2)]


def test_backfill_index_valuations_matches_tracked_indices_and_walks_back_holiday(env) -> None:
    engine, _settings = env
    client = FakeClient(missing={"_16012026.csv"})
    with engine.begin() as conn:
        res = backfill_index_valuations(conn, client, date(2026, 1, 1), date(2026, 1, 31), source_id=3)
    assert res["weeks_requested"] == 5
    assert res["weeks_ok"] == 5  # the 16 Jan holiday resolved to Thursday 15 Jan
    assert res["weeks_missing"] == []
    assert res["rows_in"] == 10  # 5 weeks x 2 tracked indices (untracked ignored)
    assert res["rows_upserted"] == 10
    assert res["history_start"] == "2026-01-02"
    assert res["history_end"] == "2026-01-30"
    with engine.connect() as conn:
        rows = conn.execute(
            select(IndexValuationHistory.index_id, IndexValuationHistory.trade_date, IndexValuationHistory.pe_ratio)
            .order_by(IndexValuationHistory.trade_date, IndexValuationHistory.index_id)
        ).all()
    assert len(rows) == 10
    dates = sorted({r.trade_date for r in rows})
    assert date(2026, 1, 15) in dates and date(2026, 1, 16) not in dates
    assert all(r.pe_ratio is not None for r in rows)


def test_run_backfill_index_valuations_logs_freshness(env, monkeypatch) -> None:
    engine, settings = env
    fake = FakeClient()
    monkeypatch.setattr(pipeline_mod, "_make_client", lambda _s: fake)
    res = run_backfill_index_valuations(engine, settings, date(2026, 1, 1), date(2026, 1, 16))
    assert res["weeks_ok"] == 3
    with engine.connect() as conn:
        fresh = conn.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == "index_valuations")
        ).one()
        count = conn.execute(select(IndexValuationHistory)).all()
    assert fresh.status == "Historical"
    assert fresh.row_count == 6
    assert fresh.latest_data_date == date(2026, 1, 16)
    assert fresh.warning_count == 0
    assert len(count) == 6
