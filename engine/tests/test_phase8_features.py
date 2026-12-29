"""Phase 8 tests: saved screener presets table + broker-API Intraday Breadth (intraday_v1.0)."""

from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import alphadesk.intraday as intraday_mod
from alphadesk.collectors.upstox_intraday import (
    UpstoxQuoteError,
    compute_intraday_breadth,
    fetch_upstox_quotes,
    parse_quotes,
)
from alphadesk.config import IST, get_settings
from alphadesk.db import build_engine, init_schema
from alphadesk.intraday import FRESHNESS_KEY, run_intraday_breadth
from alphadesk.models import (
    DataSource,
    DatasetFreshness,
    IngestionRun,
    IntradayBreadthSnapshot,
    ScreenerPreset,
    Stock,
)
from alphadesk.pipeline import seed_reference_tables

NOW = datetime(2026, 12, 28, 11, 2, tzinfo=IST)  # Monday, normal NSE trading day
SESSION = date(2026, 12, 28)
HOLIDAY = datetime(2026, 12, 25, 11, 0, tzinfo=IST)  # Christmas (Friday)
QUOTE_TS = datetime(2026, 12, 28, 5, 30, tzinfo=timezone.utc)


# ---------------------------------------------------------------------------
# Fixtures / helpers
# ---------------------------------------------------------------------------


@pytest.fixture()
def base_env(tmp_path: Path):
    url = f"sqlite:///{tmp_path / 'phase8.db'}"
    engine = build_engine(url)
    init_schema(engine)
    with engine.begin() as conn:
        seed_reference_tables(conn)
    base = get_settings(db_override=url)
    settings = replace(base, data_dir=tmp_path)
    return engine, settings, tmp_path


def _seed_three_stocks(engine) -> None:
    ts = datetime(2026, 12, 1, tzinfo=IST)
    rows = [
        {"symbol": "AAA", "isin": "INE000A01001", "company_name": "AAA Ltd", "series": "EQ"},
        {"symbol": "BBB", "isin": "INE000B01002", "company_name": "BBB Ltd", "series": "EQ"},
        {"symbol": "CCC", "isin": "INE000C01003", "company_name": "CCC Ltd", "series": "BE"},
    ]
    with engine.begin() as conn:
        conn.execute(
            Stock.__table__.insert(),
            [
                {
                    **r,
                    "is_active": True,
                    "is_etf_or_reit": False,
                    "updated_at": ts,
                }
                for r in rows
            ],
        )


def _quote(isin: str, last: float, prev: float, high: float, low: float, ts=QUOTE_TS) -> dict[str, Any]:
    return {
        "instrument_key": f"NSE_EQ|{isin}",
        "symbol": "X",
        "last_price": last,
        "prev_close": prev,
        "open": prev,
        "high": high,
        "low": low,
        "volume": 1000.0,
        "quote_ts": ts,
    }


def _three_quotes(scale: float = 1.0) -> list[dict[str, Any]]:
    """AAA advances near high, BBB declines mid-range, CCC unchanged mid-range."""
    return [
        _quote("INE000A01001", 110.0 * scale, 100.0, 112.0 * scale, 100.0 * scale),
        _quote("INE000B01002", 90.0 * scale, 95.0, 96.0 * scale, 88.0 * scale),
        _quote("INE000C01003", 100.0 * scale, 100.0, 105.0 * scale, 95.0 * scale),
    ]


def _small_settings(settings, **intraday_overrides):
    cfg = replace(settings.intraday, min_ranged_stocks=3, **intraday_overrides)
    return replace(settings, intraday=cfg)


def _patch_fetch(monkeypatch, quotes: list[dict[str, Any]]):
    calls: list[list[str]] = []

    def fake_fetch(cfg, keys, *, token=None, **kwargs):
        calls.append(list(keys))
        present = {q["instrument_key"] for q in quotes}
        return {
            "quotes": quotes,
            "requested": len(keys),
            "returned": len(quotes),
            "missing": len([k for k in keys if k not in present]),
            "batches": 1,
        }

    monkeypatch.setattr(intraday_mod, "fetch_upstox_quotes", fake_fetch)
    return calls


# ---------------------------------------------------------------------------
# Schema & source registry
# ---------------------------------------------------------------------------


def test_phase8_tables_constraints_and_sources(tmp_path: Path) -> None:
    url = f"sqlite:///{tmp_path / 'schema.db'}"
    engine = build_engine(url)
    init_schema(engine)
    insp = inspect(engine)
    tables = set(insp.get_table_names())
    assert {"screener_presets", "intraday_breadth_snapshots"} <= tables

    preset_cols = {c["name"] for c in insp.get_columns("screener_presets")}
    assert preset_cols == {"preset_id", "name", "filters_json", "created_at", "updated_at"}
    snap_cols = {c["name"] for c in insp.get_columns("intraday_breadth_snapshots")}
    assert {
        "snapshot_id",
        "trade_date",
        "snapshot_at",
        "quote_ts",
        "universe",
        "total_stocks",
        "covered_stocks",
        "ranged_stocks",
        "no_range_stocks",
        "advances",
        "declines",
        "unchanged",
        "near_high",
        "near_low",
        "mid_range",
        "pct_near_high",
        "pct_near_low",
        "pct_advancing",
        "avg_range_pos",
        "avg_change_pct",
        "formula_version",
    } <= snap_cols
    uniques = insp.get_unique_constraints("intraday_breadth_snapshots")
    assert any(set(u["column_names"]) == {"trade_date", "snapshot_at", "universe"} for u in uniques)

    with engine.begin() as conn:
        seed_reference_tables(conn)
        codes = {r[0] for r in conn.execute(select(DataSource.code)).all()}
    assert {"UPSTOX_MARKET_QUOTES", "ALPHADESK_INTRADAY_ENGINE"} <= codes
    assert len(codes) == 27  # + NSE_ANNOUNCEMENTS, NSE_BULK_BLOCK_DEALS, SCREENER_SHAREHOLDING (Wave B)

    ts = datetime(2026, 12, 28, 9, 0, tzinfo=IST)
    with Session(engine) as session:
        session.add(
            ScreenerPreset(
                name="Near 52W breakout",
                filters_json={"near52w": 5, "minAt20": 10},
                created_at=ts,
                updated_at=ts,
            )
        )
        session.commit()
    with Session(engine) as session:
        row = session.execute(select(ScreenerPreset)).scalar_one()
        assert row.name == "Near 52W breakout"
        assert row.filters_json == {"near52w": 5, "minAt20": 10}
        session.add(
            ScreenerPreset(name="Near 52W breakout", filters_json={}, created_at=ts, updated_at=ts)
        )
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()


# ---------------------------------------------------------------------------
# Pure Upstox quote parsing
# ---------------------------------------------------------------------------


def test_parse_quotes_maps_by_instrument_token_and_normalizes() -> None:
    payload = {
        "status": "success",
        "data": {
            "NSE_EQ:AAA": {
                "instrument_token": "NSE_EQ|INE000A01001",
                "symbol": "AAA",
                "last_price": 110.5,
                "prev_close_price": 100.0,
                "volume": 12345,
                "ohlc": {"open": 101, "high": 112, "low": 100, "close": 110.5, "ts": 1798430400000},
                "timestamp": "2026-12-28T11:00:00+05:30",
                "last_trade_time": "1798430400000",
            },
            "NSE_EQ:BBB": {
                "instrument_token": "NSE_EQ|INE000B01002",
                "symbol": "BBB",
                "last_price": "90.25",
                "prev_close_price": 95,
                "ohlc": {"high": 96, "low": 88},
                "timestamp": "not-a-date",
                "last_trade_time": "1798430460000",
            },
            "GARBAGE": {"symbol": "NOPE", "last_price": 10},
            "NSE_EQ:CCC": {
                "instrument_token": "NSE_EQ|INE000C01003",
                "symbol": "CCC",
                "last_price": 100,
                "prev_close_price": 100,
                "ohlc": {"high": 105, "low": 95},
                "timestamp": "2026-12-28T05:30:00Z",
            },
            "NSE_EQ:ZZZ": {
                "instrument_token": "NSE_EQ|INE999Z01009",
                "symbol": "ZZZ",
                "last_price": 1,
                "prev_close_price": 1,
                "ohlc": {"high": 1, "low": 1},
            },
        },
    }
    expected = {"NSE_EQ|INE000A01001", "NSE_EQ|INE000B01002", "NSE_EQ|INE000C01003"}
    quotes = parse_quotes(payload, expected_keys=expected)
    by_key = {q["instrument_key"]: q for q in quotes}
    assert set(by_key) == expected  # garbage + unexpected token ignored

    a = by_key["NSE_EQ|INE000A01001"]
    assert a["last_price"] == pytest.approx(110.5)
    assert a["prev_close"] == pytest.approx(100.0)  # prev_close_price, not ohlc.close
    assert a["high"] == pytest.approx(112.0) and a["low"] == pytest.approx(100.0)
    assert a["quote_ts"] == datetime(2026, 12, 28, 5, 30, tzinfo=timezone.utc)

    b = by_key["NSE_EQ|INE000B01002"]
    assert b["last_price"] == pytest.approx(90.25)
    # invalid ISO timestamp falls back to last_trade_time epoch ms
    assert b["quote_ts"] == datetime.fromtimestamp(1798430460000 / 1000, tz=timezone.utc)

    c = by_key["NSE_EQ|INE000C01003"]
    assert c["quote_ts"] == datetime(2026, 12, 28, 5, 30, tzinfo=timezone.utc)


def test_parse_quotes_error_status_raises() -> None:
    with pytest.raises(UpstoxQuoteError):
        parse_quotes({"status": "error", "message": "Invalid token"})
    assert parse_quotes({"status": "success", "data": {}}) == []
    assert parse_quotes({"status": "success", "data": None}) == []


# ---------------------------------------------------------------------------
# Pure breadth mathematics
# ---------------------------------------------------------------------------


def test_compute_intraday_breadth_definitions() -> None:
    quotes = [
        # near high: (110-100)/(112-100) = 0.8333 ; advance
        _quote("INE000A01001", 110.0, 100.0, 112.0, 100.0),
        # near low: (89-88)/(96-88) = 0.125 ; decline
        _quote("INE000B01002", 89.0, 95.0, 96.0, 88.0),
        # mid: (100-95)/(105-95) = 0.5 ; unchanged
        _quote("INE000C01003", 100.0, 100.0, 105.0, 95.0),
        # flat / no range (high == low) — counts in unchanged but not ranged
        _quote("INE000D01004", 50.0, 50.0, 50.0, 50.0),
        # LTP above high clamps to 1.0 near high; advance
        _quote("INE000E01005", 120.0, 100.0, 110.0, 100.0, ts=datetime(2026, 12, 28, 5, 31, tzinfo=timezone.utc)),
        # invalid zero LTP — skipped, never fabricated
        _quote("INE000F01006", 0.0, 100.0, 101.0, 99.0),
        # missing prev close — skipped
        {"instrument_key": "NSE_EQ|INE000G01007", "last_price": 10.0, "prev_close": None, "high": 11.0, "low": 9.0},
    ]
    out = compute_intraday_breadth(quotes)
    assert out["covered_stocks"] == 5
    assert out["skipped_quotes"] == 2
    assert out["ranged_stocks"] == 4
    assert out["no_range_stocks"] == 1
    assert (out["advances"], out["declines"], out["unchanged"]) == (2, 1, 2)
    assert (out["near_high"], out["near_low"], out["mid_range"]) == (2, 1, 1)
    assert out["pct_near_high"] == pytest.approx(50.0)
    assert out["pct_near_low"] == pytest.approx(25.0)
    assert out["pct_advancing"] == pytest.approx(40.0)
    positions = [110 - 100, 1, 0.5, 1.0]  # (10/12), 1/8, 5/10, clamped 1.0
    assert out["avg_range_pos"] == pytest.approx(round(sum(p for p in [10 / 12, 1 / 8, 0.5, 1.0]) / 4, 4))
    changes = [(110 / 100 - 1) * 100, (89 / 95 - 1) * 100, 0.0, 0.0, (120 / 100 - 1) * 100]
    assert out["avg_change_pct"] == pytest.approx(round(sum(changes) / 5, 4))
    assert out["quote_ts"] == datetime(2026, 12, 28, 5, 31, tzinfo=timezone.utc)


def test_compute_intraday_breadth_zero_denominators_are_none() -> None:
    empty = compute_intraday_breadth([])
    assert empty["covered_stocks"] == 0
    assert empty["pct_near_high"] is None and empty["pct_near_low"] is None
    assert empty["pct_advancing"] is None
    assert empty["avg_range_pos"] is None and empty["avg_change_pct"] is None
    assert empty["quote_ts"] is None

    flat_only = compute_intraday_breadth([_quote("INE000D01004", 50.0, 49.0, 50.0, 50.0)])
    assert flat_only["covered_stocks"] == 1 and flat_only["ranged_stocks"] == 0
    assert flat_only["no_range_stocks"] == 1
    assert flat_only["advances"] == 1
    assert flat_only["pct_near_high"] is None and flat_only["pct_near_low"] is None
    assert flat_only["avg_range_pos"] is None


# ---------------------------------------------------------------------------
# Batched fetcher
# ---------------------------------------------------------------------------


class _FakeResponse:
    def __init__(self, status_code: int, payload: Any = None, text: str = "") -> None:
        self.status_code = status_code
        self._payload = payload
        self.text = text if text else ("" if payload is None else "ok")

    def json(self) -> Any:
        if self._payload is None:
            raise ValueError("no json")
        return self._payload


class _FakeSession:
    def __init__(self, responder) -> None:
        self.calls: list[dict[str, Any]] = []
        self._responder = responder
        self.closed = False

    def get(self, url, *, params=None, headers=None, timeout=None):
        self.calls.append({"url": url, "params": params, "headers": headers, "timeout": timeout})
        return self._responder(len(self.calls), params=params or {})

    def close(self) -> None:
        self.closed = True


def test_fetch_upstox_quotes_batches_of_500_and_maps_by_token() -> None:
    cfg = get_settings().intraday
    keys = [f"NSE_EQ|INE{i:06d}01018" for i in range(1001)]
    assert len(keys) == 1001

    def responder(_n, params):
        requested = params["instrument_key"].split(",")
        # drop the very last key of the final batch to exercise missing accounting
        items = {}
        for i, key in enumerate(requested):
            if key == keys[-1]:
                continue
            items[f"NSE_EQ:S{i}"] = {
                "instrument_token": key,
                "symbol": f"S{i}",
                "last_price": 100.0,
                "prev_close_price": 99.0,
                "ohlc": {"high": 101.0, "low": 98.0},
                "timestamp": "2026-12-28T11:00:00+05:30",
            }
        return _FakeResponse(
            200,
            {"status": "success", "data": items},
        )

    sess = _FakeSession(responder)
    out = fetch_upstox_quotes(cfg, keys, token="secret-token", session=sess, sleep_fn=lambda _s: None)
    assert len(sess.calls) == 3
    assert [len(c["params"]["instrument_key"].split(",")) for c in sess.calls] == [500, 500, 1]
    assert all(c["url"] == cfg.quote_url for c in sess.calls)
    assert all(c["headers"]["Authorization"] == "Bearer secret-token" for c in sess.calls)
    assert out["batches"] == 3
    assert out["requested"] == 1001
    assert out["returned"] == 1000
    assert out["missing"] == 1
    assert {q["instrument_key"] for q in out["quotes"]} == set(keys[:-1])
    # caller-owned session is not closed by the fetcher
    assert sess.closed is False


def test_fetch_upstox_quotes_requires_token() -> None:
    cfg = get_settings().intraday
    with pytest.raises(UpstoxQuoteError, match="UPSTOX_ANALYTICS_TOKEN"):
        fetch_upstox_quotes(cfg, ["NSE_EQ|INE000A01001"], token="")


def test_fetch_upstox_quotes_retries_5xx_and_fails_fast_on_401() -> None:
    cfg = get_settings().intraday
    keys = ["NSE_EQ|INE000A01001"]

    # 500 → 429 → 200 : two sleeps (0.5, 1.0), third call succeeds
    sleeps: list[float] = []
    responses = [
        _FakeResponse(500, text="oops"),
        _FakeResponse(429, text="slow down"),
        _FakeResponse(
            200,
            {
                "status": "success",
                "data": {
                    "NSE_EQ:A": {
                        "instrument_token": "NSE_EQ|INE000A01001",
                        "last_price": 10,
                        "prev_close_price": 9,
                        "ohlc": {"high": 11, "low": 8},
                    }
                },
            },
        ),
    ]
    sess = _FakeSession(lambda n, params: responses[n - 1])
    out = fetch_upstox_quotes(cfg, keys, token="tok", session=sess, sleep_fn=sleeps.append)
    assert len(sess.calls) == 3 and sleeps == [0.5, 1.0]
    assert out["returned"] == 1

    # persistent 500 exhausts retries (max_retries=2 → 3 calls)
    sleeps = []
    sess = _FakeSession(lambda n, params: _FakeResponse(500, text="still down"))
    with pytest.raises(UpstoxQuoteError, match="HTTP 500"):
        fetch_upstox_quotes(cfg, keys, token="tok", session=sess, sleep_fn=sleeps.append, max_retries=2)
    assert len(sess.calls) == 3 and sleeps == [0.5, 1.0]

    # 401 fails immediately and never echoes the token
    sess = _FakeSession(lambda n, params: _FakeResponse(401, text="Invalid token"))
    with pytest.raises(UpstoxQuoteError) as excinfo:
        fetch_upstox_quotes(cfg, keys, token="super-secret-token", session=sess, sleep_fn=lambda _s: None)
    assert len(sess.calls) == 1
    assert "super-secret-token" not in str(excinfo.value)
    assert "UPSTOX_ANALYTICS_TOKEN" in str(excinfo.value)


# ---------------------------------------------------------------------------
# Job: run_intraday_breadth
# ---------------------------------------------------------------------------


def test_run_intraday_breadth_stores_slot_idempotently(base_env, monkeypatch) -> None:
    engine, settings, _ = base_env
    settings = _small_settings(settings)
    _seed_three_stocks(engine)
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "test-token")
    quotes = _three_quotes()
    calls = _patch_fetch(monkeypatch, quotes)

    res = run_intraday_breadth(engine, settings, now=NOW)
    assert res["status"] == "SUCCESS"
    assert res["sample_at"].endswith("11:00:00+05:30")
    assert res["sample_time_ist"] == "11:00"
    assert res["universe_total"] == 3 and res["covered_stocks"] == 3
    assert res["near_high"] == 1 and res["near_low"] == 0
    assert res["advances"] == 1 and res["declines"] == 1 and res["unchanged"] == 1
    assert res["rows_upserted"] == 1
    assert calls and sorted(calls[0]) == [
        "NSE_EQ|INE000A01001",
        "NSE_EQ|INE000B01002",
        "NSE_EQ|INE000C01003",
    ]

    with Session(engine) as s:
        snaps = s.execute(select(IntradayBreadthSnapshot)).scalars().all()
        assert len(snaps) == 1
        snap = snaps[0]
        assert snap.trade_date == SESSION and snap.universe == "NSE_MAIN"
        # 11:00 IST == 05:30 UTC; SQLite returns a naive datetime
        assert snap.snapshot_at.strftime("%Y-%m-%d %H:%M") == "2026-12-28 05:30"
        assert snap.quote_ts is not None and snap.quote_ts.strftime("%H:%M") == "05:30"
        assert (snap.total_stocks, snap.covered_stocks, snap.ranged_stocks, snap.no_range_stocks) == (3, 3, 3, 0)
        assert (snap.advances, snap.declines, snap.unchanged) == (1, 1, 1)
        assert (snap.near_high, snap.near_low, snap.mid_range) == (1, 0, 2)
        assert snap.pct_near_high == pytest.approx(33.3333)
        assert snap.pct_near_low == pytest.approx(0.0)
        assert snap.pct_advancing == pytest.approx(33.3333)
        assert snap.avg_range_pos == pytest.approx(round((10 / 12 + 0.25 + 0.5) / 3, 4))
        assert snap.formula_version == "intraday_v1.0"

        runs = s.execute(select(IngestionRun)).scalars().all()
        assert len(runs) == 1
        assert runs[0].job_name == "sync_intraday_breadth"
        assert runs[0].status == "SUCCESS" and runs[0].target_date == SESSION
        assert runs[0].rows_upserted == 1 and runs[0].rows_in == 3

        fresh = s.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == FRESHNESS_KEY)
        ).scalar_one()
        assert fresh.status == "Current" and fresh.latest_data_date == SESSION
        assert fresh.row_count == 1 and fresh.warning_count == 0
        assert fresh.last_success_at is not None
        details = fresh.details_json
        assert details["sample_time_ist"] == "11:00"
        assert details["covered"] == 3 and details["universe_size"] == 3
        assert details["formula_version"] == "intraday_v1.0"
        assert details["source_code"] == "UPSTOX_MARKET_QUOTES"
        assert details["near_high_min_range_pos"] == pytest.approx(0.8)
        assert details["token_configured"] is True

    # Same slot re-run (AAA moved 110 → 111) → still one row, values updated
    moved = _three_quotes()
    moved[0] = _quote("INE000A01001", 111.0, 100.0, 112.0, 100.0)
    _patch_fetch(monkeypatch, moved)
    res2 = run_intraday_breadth(engine, settings, now=datetime(2026, 12, 28, 11, 4, 30, tzinfo=IST))
    assert res2["status"] == "SUCCESS" and res2["sample_time_ist"] == "11:00"
    with Session(engine) as s:
        snaps = s.execute(select(IntradayBreadthSnapshot)).scalars().all()
        assert len(snaps) == 1
        assert snaps[0].advances == 1 and snaps[0].declines == 1 and snaps[0].unchanged == 1
        expected_avg = (11.0 + (90.0 / 95.0 - 1.0) * 100.0 + 0.0) / 3.0
        assert snaps[0].avg_change_pct == pytest.approx(expected_avg, abs=1e-3)
        assert len(s.execute(select(IngestionRun)).scalars().all()) == 2
        fresh = s.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == FRESHNESS_KEY)
        ).scalar_one()
        assert fresh.row_count == 1

    # Next slot → second row
    res3 = run_intraday_breadth(engine, settings, now=datetime(2026, 12, 28, 11, 7, tzinfo=IST))
    assert res3["status"] == "SUCCESS" and res3["sample_time_ist"] == "11:05"
    with Session(engine) as s:
        assert len(s.execute(select(IntradayBreadthSnapshot)).scalars().all()) == 2


def test_run_intraday_breadth_session_and_holiday_guards(base_env, monkeypatch) -> None:
    engine, settings, _ = base_env
    settings = _small_settings(settings)
    _seed_three_stocks(engine)
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "test-token")
    _patch_fetch(monkeypatch, _three_quotes())

    def assert_empty():
        with Session(engine) as s:
            assert s.execute(select(IntradayBreadthSnapshot)).scalars().all() == []
            assert s.execute(select(IngestionRun)).scalars().all() == []
            assert s.execute(select(DatasetFreshness)).scalars().all() == []

    # Christmas holiday — trading-day calendar says no
    res = run_intraday_breadth(engine, settings, now=HOLIDAY)
    assert res["status"] == "SKIPPED_HOLIDAY"
    assert_empty()

    # Sunday
    res = run_intraday_breadth(engine, settings, now=datetime(2026, 12, 27, 11, 0, tzinfo=IST))
    assert res["status"] == "SKIPPED_HOLIDAY"
    assert_empty()

    # Before the 09:15 open — even --force cannot fabricate a morning sample
    res = run_intraday_breadth(engine, settings, now=datetime(2026, 12, 28, 9, 10, tzinfo=IST))
    assert res["status"] == "SKIPPED_OUTSIDE_SESSION"
    res = run_intraday_breadth(
        engine, settings, now=datetime(2026, 12, 28, 9, 10, tzinfo=IST), force=True
    )
    assert res["status"] == "SKIPPED_OUTSIDE_SESSION"
    assert_empty()

    # After the close without --force
    res = run_intraday_breadth(engine, settings, now=datetime(2026, 12, 28, 16, 2, tzinfo=IST))
    assert res["status"] == "SKIPPED_OUTSIDE_SESSION"
    assert_empty()

    # 15:34 still maps into the 15:30 slot (close guard ends 15:35)
    res = run_intraday_breadth(engine, settings, now=datetime(2026, 12, 28, 15, 34, tzinfo=IST))
    assert res["status"] == "SUCCESS" and res["sample_time_ist"] == "15:30"
    with Session(engine) as s:
        snap = s.execute(select(IntradayBreadthSnapshot)).scalar_one()
        assert snap.snapshot_at.strftime("%H:%M") == "10:00"  # 15:30 IST == 10:00 UTC

    # --force after the close stores the final snapshot into the 15:30 slot (same row)
    res = run_intraday_breadth(
        engine, settings, now=datetime(2026, 12, 28, 16, 2, tzinfo=IST), force=True
    )
    assert res["status"] == "SUCCESS" and res["sample_time_ist"] == "15:30"
    with Session(engine) as s:
        snaps = s.execute(select(IntradayBreadthSnapshot)).scalars().all()
        assert len(snaps) == 1 and snaps[0].trade_date == SESSION


def test_run_intraday_breadth_missing_token_marks_unavailable(base_env, monkeypatch) -> None:
    engine, settings, _ = base_env
    _seed_three_stocks(engine)
    monkeypatch.delenv("UPSTOX_ANALYTICS_TOKEN", raising=False)
    _patch_fetch(monkeypatch, _three_quotes())

    res = run_intraday_breadth(engine, settings, now=NOW)
    assert res["status"] == "MISSING_SOURCE"
    assert "UPSTOX_ANALYTICS_TOKEN" in res["message"]
    with Session(engine) as s:
        assert s.execute(select(IntradayBreadthSnapshot)).scalars().all() == []
        # no ingestion-run row for an unconfigured optional feature
        assert s.execute(select(IngestionRun)).scalars().all() == []
        fresh = s.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == FRESHNESS_KEY)
        ).scalar_one()
        assert fresh.status == "Unavailable" and fresh.warning_count == 1
        assert fresh.last_success_at is None
        assert fresh.details_json["token_configured"] is False
        assert "UPSTOX_ANALYTICS_TOKEN" in fresh.details_json["note"]


def test_run_intraday_breadth_dry_run_writes_nothing(base_env, monkeypatch) -> None:
    engine, settings, _ = base_env
    settings = _small_settings(settings)
    _seed_three_stocks(engine)
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "test-token")
    _patch_fetch(monkeypatch, _three_quotes())

    # dry-run bypasses the session guard and writes nothing (even on a holiday)
    res = run_intraday_breadth(engine, settings, now=HOLIDAY, dry_run=True)
    assert res["status"] == "DRY_RUN"
    assert res["would_store"] is True
    assert res["covered_stocks"] == 3 and res["near_high"] == 1
    assert res["pct_near_high"] == pytest.approx(33.3333)
    assert res["batches"] == 1

    with Session(engine) as s:
        assert s.execute(select(IntradayBreadthSnapshot)).scalars().all() == []
        assert s.execute(select(IngestionRun)).scalars().all() == []
        assert s.execute(select(DatasetFreshness)).scalars().all() == []

    # dry-run with no token
    monkeypatch.delenv("UPSTOX_ANALYTICS_TOKEN", raising=False)
    res = run_intraday_breadth(engine, settings, now=NOW, dry_run=True)
    assert res["status"] == "MISSING_SOURCE"
    with Session(engine) as s:
        assert s.execute(select(DatasetFreshness)).scalars().all() == []

    # dry-run explains why a sample would be skipped (low coverage)
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "test-token")
    partial_quotes = _three_quotes()[:2]
    _patch_fetch(monkeypatch, partial_quotes)
    res = run_intraday_breadth(engine, settings, now=NOW, dry_run=True)
    assert res["status"] == "DRY_RUN" and res["would_store"] is False
    assert "below minimum" in res["message"]


def test_run_intraday_breadth_low_coverage_partial_and_fetch_failure(base_env, monkeypatch) -> None:
    engine, settings, _ = base_env
    settings = _small_settings(settings)
    _seed_three_stocks(engine)
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "test-token")

    # Only 2 of 3 stocks returned → 66.67% < 80% minimum → PARTIAL, sample rejected
    _patch_fetch(monkeypatch, _three_quotes()[:2])
    res = run_intraday_breadth(engine, settings, now=NOW)
    assert res["status"] == "PARTIAL"
    with Session(engine) as s:
        assert s.execute(select(IntradayBreadthSnapshot)).scalars().all() == []
        runs = s.execute(select(IngestionRun)).scalars().all()
        assert len(runs) == 1 and runs[0].status == "PARTIAL" and runs[0].rows_upserted == 0
        fresh = s.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == FRESHNESS_KEY)
        ).scalar_one()
        assert fresh.status == "Update Failed"
        assert fresh.details_json["covered"] == 2 and fresh.details_json["coverage_pct"] == pytest.approx(66.67)
        assert fresh.last_success_at is None

    # Zero usable quotes → FAILED
    _patch_fetch(monkeypatch, [])
    res = run_intraday_breadth(engine, settings, now=datetime(2026, 12, 28, 11, 6, tzinfo=IST))
    assert res["status"] == "FAILED"
    with Session(engine) as s:
        runs = s.execute(select(IngestionRun)).scalars().all()
        assert [r.status for r in runs] == ["PARTIAL", "FAILED"]
        assert s.execute(select(IntradayBreadthSnapshot)).scalars().all() == []

    # Fetcher raises UpstoxQuoteError → FAILED with recorded message
    def boom(*args, **kwargs):
        raise UpstoxQuoteError("Upstox rejected the request (HTTP 401) — check UPSTOX_ANALYTICS_TOKEN")

    monkeypatch.setattr(intraday_mod, "fetch_upstox_quotes", boom)
    res = run_intraday_breadth(engine, settings, now=datetime(2026, 12, 28, 11, 11, tzinfo=IST))
    assert res["status"] == "FAILED"
    assert "Upstox quote fetch failed" in res["message"]
    with Session(engine) as s:
        runs = s.execute(select(IngestionRun)).scalars().all()
        assert runs[-1].status == "FAILED"
        assert "UPSTOX_ANALYTICS_TOKEN" in (runs[-1].error_message or "")
        fresh = s.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == FRESHNESS_KEY)
        ).scalar_one()
        assert fresh.status == "Update Failed"


def test_run_intraday_breadth_warmup_skip_and_recovery(base_env, monkeypatch) -> None:
    engine, settings, _ = base_env
    # default min_ranged_stocks = 100, only 3 test stocks → warm-up skip
    assert settings.intraday.min_ranged_stocks == 100
    _seed_three_stocks(engine)
    monkeypatch.setenv("UPSTOX_ANALYTICS_TOKEN", "test-token")
    _patch_fetch(monkeypatch, _three_quotes())

    res = run_intraday_breadth(engine, settings, now=NOW)
    assert res["status"] == "SKIPPED_WARMUP"
    assert "3" in res["message"] and "100" in res["message"]
    with Session(engine) as s:
        assert s.execute(select(IntradayBreadthSnapshot)).scalars().all() == []
        assert s.execute(select(IngestionRun)).scalars().all() == []
        assert s.execute(select(DatasetFreshness)).scalars().all() == []

    # A successful earlier sample must not be overwritten by a later failure
    ok = run_intraday_breadth(engine, _small_settings(settings), now=NOW)
    assert ok["status"] == "SUCCESS"

    def boom(*args, **kwargs):
        raise UpstoxQuoteError("temporary outage")

    monkeypatch.setattr(intraday_mod, "fetch_upstox_quotes", boom)
    bad = run_intraday_breadth(
        engine, _small_settings(settings), now=datetime(2026, 12, 28, 11, 6, tzinfo=IST)
    )
    assert bad["status"] == "FAILED"
    with Session(engine) as s:
        fresh = s.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == FRESHNESS_KEY)
        ).scalar_one()
        assert fresh.status == "Update Failed"
        # earlier successful sample is still stored and last_success_at is preserved
        assert len(s.execute(select(IntradayBreadthSnapshot)).scalars().all()) == 1
        assert fresh.last_success_at is not None
        assert fresh.row_count == 1
