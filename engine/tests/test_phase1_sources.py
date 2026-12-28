"""Phase 1 data-source & warning-path tests (Nifty history, corporate actions, 404 safety, A/D edge)."""

from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path

import pandas as pd
import pytest

from alphadesk.calcs.breadth import compute_breadth_rows
from alphadesk.calcs.corporate_actions import apply_verified_corporate_actions, detect_price_jump_anomalies
from alphadesk.calcs.indicators import compute_indicators_frame
from alphadesk.calendar_seed import now_ist
from alphadesk.collectors.http_client import SourceNotFoundError
from alphadesk.collectors.nse_corporate_actions import (
    parse_action_subject,
    parse_corporate_actions_json,
    sync_corporate_actions,
)
from alphadesk.collectors.nse_indices import classify_index_category, parse_nifty_history_json
from alphadesk.config import BreadthConfig, Settings
from alphadesk.db import build_engine, init_schema
from alphadesk.models import CorporateAction, DailyPrice, MarketCalendar, Stock
from alphadesk.pipeline import ingest_single_trading_day, seed_reference_tables


def test_classify_index_category_is_case_insensitive() -> None:
    assert classify_index_category("NIFTY Midcap 100") == "BROAD"
    assert classify_index_category("NIFTY Smallcap 100") == "BROAD"
    assert classify_index_category("Nifty Bank") == "SECTORAL"
    assert classify_index_category("Nifty Total Market") == "BROAD"


def test_parse_nifty_history_json_handles_unsorted_and_bad_rows() -> None:
    payload = [
        {"HistoricalDate": "22 Dec 2026", "OPEN": "25570.9", "HIGH": "25609.55", "LOW": "25247.85", "CLOSE": "25465.20"},
        {"HistoricalDate": "21 Dec 2026", "OPEN": "25730.15", "HIGH": "25761.15", "LOW": "25532.85", "CLOSE": "25562.55"},
        {"HistoricalDate": "bad-date", "CLOSE": "1.0"},
        {"HistoricalDate": "23 Dec 2026", "CLOSE": "-"},
    ]
    rows = parse_nifty_history_json(json.dumps(payload).encode())
    assert [r["trade_date"] for r in rows] == [date(2026, 12, 21), date(2026, 12, 22)]
    assert rows[-1]["close"] == pytest.approx(25465.2)
    assert parse_nifty_history_json(b"not json") == []


def test_parse_action_subject_split_bonus_and_ignored() -> None:
    split = parse_action_subject(
        "Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share"
    )
    assert split == {"action_type": "SPLIT", "ratio_num": 2.0, "ratio_den": 10.0, "adj_multiplier": 0.2}

    split_re = parse_action_subject("Face Value Split (Sub-Division) - From Rs 5 /- Per Share To Re 1/- Per Share")
    assert split_re and split_re["adj_multiplier"] == pytest.approx(0.2)

    bonus = parse_action_subject("Bonus 1:1")
    assert bonus == {"action_type": "BONUS", "ratio_num": 1.0, "ratio_den": 1.0, "adj_multiplier": 0.5}
    bonus_2_1 = parse_action_subject("Bonus 2:1")
    assert bonus_2_1 and bonus_2_1["adj_multiplier"] == pytest.approx(1 / 3, rel=1e-6)

    # Non-equity bonus (NCRPS) and dividends/buybacks must NOT adjust equity prices
    assert parse_action_subject("Scheme Of Arrangement - Bonus Ncrps 4:1") is None
    assert parse_action_subject("Dividend - Rs 5 Per Share") is None
    assert parse_action_subject("Buy Back") is None
    assert parse_action_subject(None) is None


def test_parse_corporate_actions_json_dates() -> None:
    raw = json.dumps(
        [
            {"symbol": "XYZ", "isin": "INE000000001", "exDate": "18-Dec-2026", "subject": "Bonus 1:1", "comp": "Xyz"},
            {"symbol": "ABC", "isin": "INE000000002", "exDate": "bad", "subject": "Bonus 1:1"},
        ]
    ).encode()
    recs = parse_corporate_actions_json(raw)
    assert len(recs) == 1
    assert recs[0]["ex_date"] == date(2026, 12, 18)
    assert recs[0]["adjustment"]["action_type"] == "BONUS"


def test_ret_1d_uses_adjusted_close_on_split_ex_date() -> None:
    df = pd.DataFrame(
        [
            {"stock_id": 1, "trade_date": date(2026, 12, 17), "open": 1000.0, "high": 1010.0, "low": 990.0, "close": 1000.0, "prev_close": 995.0, "volume": 1000, "traded_value_cr": 1.0, "adj_factor": 0.2},
            {"stock_id": 1, "trade_date": date(2026, 12, 18), "open": 201.0, "high": 206.0, "low": 200.0, "close": 205.0, "prev_close": 1000.0, "volume": 5000, "traded_value_cr": 1.0, "adj_factor": 1.0},
        ]
    )
    ind = compute_indicators_frame(df)
    last = ind.iloc[-1]
    # Raw close 205 vs unadjusted prev_close 1000 would be -79.5%; adjusted close is 205 vs 200 = +2.5%
    assert last["ret_1d"] == pytest.approx(2.5)
    assert last["adj_close"] == pytest.approx(205.0)


def test_ad_ratio_is_none_when_no_declines() -> None:
    dates = [date(2026, 12, 17) + pd.Timedelta(days=i) for i in range(2)]
    rows = []
    for sid, c1, c2 in ((1, 100.0, 101.0), (2, 200.0, 202.0), (3, 50.0, 50.0)):
        rows.append({"stock_id": sid, "trade_date": dates[0], "open": c1, "high": c1, "low": c1, "close": c1, "prev_close": c1, "volume": 100, "traded_value_cr": 1.0, "adj_factor": 1.0})
        rows.append({"stock_id": sid, "trade_date": dates[1], "open": c2, "high": c2, "low": c2, "close": c2, "prev_close": c1, "volume": 100, "traded_value_cr": 1.0, "adj_factor": 1.0})
    ind = compute_indicators_frame(pd.DataFrame(rows))
    meta = pd.DataFrame(
        [{"stock_id": s, "amfi_category": None, "cap_source": None, "is_etf_or_reit": False, "sector_name": None} for s in (1, 2, 3)]
    )
    out = compute_breadth_rows(ind, meta, pd.DataFrame(columns=["symbol", "trade_date", "close"]), cfg=BreadthConfig())
    last = out[-1]
    assert last["advances"] == 2 and last["declines"] == 0 and last["unchanged"] == 1
    assert last["ad_ratio"] is None


class _NotFoundClient:
    def fetch_cached(self, url: str, cache_rel_path: str, **kwargs):
        raise SourceNotFoundError(f"HTTP 404 for {url}")


def test_bhavcopy_404_does_not_mark_holiday(tmp_path: Path) -> None:
    eng = build_engine("sqlite:///:memory:")
    init_schema(eng)
    with eng.begin() as conn:
        seed_reference_tables(conn)
    settings = Settings(database_url="sqlite://", data_dir=tmp_path)
    target = date(2026, 12, 18)  # normal Friday, not a holiday

    status = ingest_single_trading_day(
        eng, settings, target, client=_NotFoundClient(), sync_actions=False, fetch_index_snapshot=False
    )
    assert status == "NOT_FOUND"
    with eng.connect() as conn:
        cal = conn.execute(
            MarketCalendar.__table__.select().where(MarketCalendar.cal_date == target)
        ).mappings().one()
        assert bool(cal["is_trading_day"]) is True
        assert cal["session_type"] == "NORMAL"
        from alphadesk.models import IngestionRun

        run = conn.execute(
            IngestionRun.__table__.select().where(IngestionRun.job_name == "ingest_bhavcopy")
        ).mappings().one()
        assert run["status"] == "MISSING_SOURCE"


class _JsonClient:
    def __init__(self, payload: bytes) -> None:
        self.payload = payload

    def fetch_cached(self, url: str, cache_rel_path: str, **kwargs):
        return self.payload, False


def test_sync_corporate_actions_resolves_anomaly_and_verifies_split() -> None:
    eng = build_engine("sqlite:///:memory:")
    init_schema(eng)
    ts = now_ist()
    with eng.begin() as conn:
        sid = int(
            conn.execute(
                Stock.__table__.insert().values(
                    symbol="SPLITCO", isin="INE000000099", company_name="Split Co", series="EQ", updated_at=ts
                )
            ).inserted_primary_key[0]
        )
        conn.execute(
            DailyPrice.__table__.insert(),
            [
                {"stock_id": sid, "trade_date": date(2026, 12, 17), "series": "EQ", "open": 990, "high": 1010, "low": 985, "close": 1000, "prev_close": 995, "volume": 1000, "traded_value_cr": 1.0, "adj_factor": 1.0},
                {"stock_id": sid, "trade_date": date(2026, 12, 18), "series": "EQ", "open": 200, "high": 210, "low": 198, "close": 205, "prev_close": 1000, "volume": 5000, "traded_value_cr": 1.0, "adj_factor": 1.0},
            ],
        )
        anomalies = detect_price_jump_anomalies(conn, date(2026, 12, 18), threshold_pct=35.0)
        assert len(anomalies) == 1 and anomalies[0]["verified"] is False

        payload = json.dumps(
            [
                {
                    "symbol": "SPLITCO",
                    "isin": "INE000000099",
                    "exDate": "18-Dec-2026",
                    "subject": "Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share",
                    "series": "EQ",
                }
            ]
        ).encode()
        res = sync_corporate_actions(conn, _JsonClient(payload), date(2026, 12, 14), date(2026, 12, 18), source_id=None)
        assert res["splits"] == 1 and res["rows_upserted"] == 1 and res["anomalies_cleared"] == 1

        remaining = conn.execute(
            CorporateAction.__table__.select().where(CorporateAction.stock_id == sid)
        ).mappings().all()
        assert len(remaining) == 1
        assert remaining[0]["action_type"] == "SPLIT"
        assert bool(remaining[0]["verified"]) is True
        assert remaining[0]["adj_multiplier"] == pytest.approx(0.2)

        apply_verified_corporate_actions(conn, stock_id=sid)
        f_prev = conn.execute(
            DailyPrice.__table__.select().where(DailyPrice.stock_id == sid, DailyPrice.trade_date == date(2026, 12, 17))
        ).mappings().one()["adj_factor"]
        f_ex = conn.execute(
            DailyPrice.__table__.select().where(DailyPrice.stock_id == sid, DailyPrice.trade_date == date(2026, 12, 18))
        ).mappings().one()["adj_factor"]
        assert f_prev == pytest.approx(0.2) and f_ex == pytest.approx(1.0)
