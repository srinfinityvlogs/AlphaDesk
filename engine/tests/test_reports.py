"""Phase 5 tests: report_v1.0 formatting, RSS parser, holiday gating, determinism, revisions."""

from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import func, select

import alphadesk.report_engine as report_engine
from alphadesk.calcs.reports import (
    canonical_json,
    compute_streak,
    content_hash,
    count_words,
    fmt_cr,
    fmt_num,
    fmt_pct,
    fmt_signed_num,
)
from alphadesk.collectors.report_feeds import (
    PRELIM_YAHOO_SYMBOLS,
    RSS_FEEDS,
    fetch_rss_items,
    parse_rss_bytes,
)
from alphadesk.config import ReportConfig, get_settings
from alphadesk.db import build_engine, init_schema, upsert_rows
from alphadesk.models import (
    CorporateEvent,
    DailyPrice,
    DatasetFreshness,
    FinancialResult,
    FpiSectorFlow,
    IndexConstituent,
    IndexDaily,
    IndexMaster,
    IngestionRun,
    InstitutionalFlowDaily,
    MarketBreadthDaily,
    Report,
    Sector,
    SectorMetricsDaily,
    Stock,
)
from alphadesk.pipeline import seed_reference_tables
from alphadesk.report_core import CORE_INDEX_SYMBOLS, SECTOR_STRIP, load_index, load_indices
from alphadesk.report_engine import _resolve_global_snapshot, generate_report

IST = ZoneInfo("Asia/Kolkata")
FIXTURES = Path(__file__).parent / "fixtures"
SESSION = date(2026, 12, 24)  # Thursday, trading day
PREV_SESSION = date(2026, 12, 23)
HOLIDAY = date(2026, 12, 25)  # Christmas
NEXT_TRADING = date(2026, 12, 28)  # Monday
NOW_FINAL = datetime(2026, 12, 24, 20, 0, tzinfo=IST)
NOW_MORNING = datetime(2026, 12, 28, 8, 30, tzinfo=IST)


# ---------------------------------------------------------------------------
# Formatting / hashing helpers
# ---------------------------------------------------------------------------


def test_formatting_helpers_indian_grouping() -> None:
    assert fmt_num(1234567.891) == "12,34,567.89"
    assert fmt_num(25280.4) == "25,280.40"
    assert fmt_num(-1855.15) == "-1,855.15"
    assert fmt_num(None) == "—"
    assert fmt_num(float("nan")) == "—"
    assert fmt_signed_num(245.6) == "+245.60"
    assert fmt_signed_num(-245.6) == "-245.60"
    assert fmt_signed_num(0) == "0.00"
    assert fmt_pct(-0.96) == "-0.96%"
    assert fmt_pct(3.2) == "+3.20%"
    assert fmt_pct(29.567, 2, signed=False) == "29.57%"
    assert fmt_pct(None) == "—"


def test_fmt_cr_sign_before_rupee() -> None:
    assert fmt_cr(2211.2, 1) == "₹2,211.2 Cr"
    assert fmt_cr(2211.2, 1, signed=True) == "+₹2,211.2 Cr"
    assert fmt_cr(-1855.15, 1, signed=True) == "-₹1,855.2 Cr"
    assert fmt_cr(1234567.5, 1) == "₹12,34,567.5 Cr"
    assert fmt_cr(None) == "—"


def test_compute_streak() -> None:
    assert compute_streak([-5, 3, 4, 2]) == (3, 1)
    assert compute_streak([4, -1, -2, -3]) == (3, -1)
    assert compute_streak([10, 0]) == (1, 0)
    assert compute_streak([]) == (0, 0)
    assert compute_streak([None, 5, None]) == (1, 1)


def test_hash_is_deterministic_and_order_independent() -> None:
    a = {"b": 1, "a": [1, 2, {"z": None, "y": "₹"}]}
    b = {"a": [1, 2, {"y": "₹", "z": None}], "b": 1}
    assert canonical_json(a) == canonical_json(b)
    assert content_hash(a) == content_hash(b)
    assert len(content_hash(a)) == 64
    assert content_hash({"a": 1}) != content_hash({"a": 2})


def test_count_words_recursive() -> None:
    payload = [{"text": "one two three", "note": "four"}, {"items": ["five six", 7, None]}]
    assert count_words(payload) == 6
    assert count_words({"columns": [{"label": "Nifty 50"}]}) == 2


# ---------------------------------------------------------------------------
# RSS parsing and fetch behaviour
# ---------------------------------------------------------------------------


RSS_SAMPLE = b"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Test feed</title>
  <item>
    <title><![CDATA[Rupee steady as RBI holds rates]]></title>
    <link>https://example.com/a</link>
    <pubDate>Wed, 24 Dec 2026 18:15:00 +0530</pubDate>
    <description>Full article text that must never be stored.</description>
  </item>
  <item>
    <title>  Rupee   steady as RBI holds rates </title>
    <link>https://example.com/duplicate</link>
  </item>
  <item>
    <title>Bad link item</title>
    <link>javascript:alert(1)</link>
  </item>
  <item>
    <title>Markets &amp; <b>economy</b> wrap</title>
    <link>https://example.com/b</link>
    <pubDate>not-a-date</pubDate>
  </item>
</channel></rss>"""


def test_parse_rss_bytes_link_out_only() -> None:
    feed = {"id": "test", "name": "Test Feed", "kind": "media", "section": "markets"}
    items = parse_rss_bytes(RSS_SAMPLE, feed, max_items=8)
    assert len(items) == 2
    first = items[0]
    assert first["title"] == "Rupee steady as RBI holds rates"
    assert first["url"] == "https://example.com/a"
    assert first["source"] == "Test Feed"
    assert first["section"] == "markets"
    assert first["kind"] == "media"
    # Article text is never stored — only title/link/source/date fields exist.
    assert set(first) == {"feed_id", "source", "kind", "section", "title", "url", "published_at"}
    assert first["published_at"] == "2026-12-24T18:15:00+05:30"
    second = items[1]
    assert second["title"] == "Markets & economy wrap"
    assert second["published_at"] == "not-a-date"
    # max_items respected
    assert len(parse_rss_bytes(RSS_SAMPLE, feed, max_items=1)) == 1


def test_parse_rss_bytes_atom() -> None:
    atom = b"""<?xml version="1.0"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry><title>Atom headline</title><link href="https://example.com/atom"/><updated>2026-12-24T10:00:00Z</updated></entry>
    </feed>"""
    feed = {"id": "atom", "name": "Atom", "kind": "official", "section": "economy_policy"}
    items = parse_rss_bytes(atom, feed)
    assert len(items) == 1
    assert items[0]["url"] == "https://example.com/atom"
    assert items[0]["published_at"] == "2026-12-24T15:30:00+05:30"


def test_fetch_rss_items_records_failures_without_raising() -> None:
    feeds = [
        {"id": "good", "name": "Good", "kind": "media", "section": "markets", "url": "https://good.test/rss"},
        {"id": "bad_http", "name": "Bad HTTP", "kind": "media", "section": "markets", "url": "https://bad.test/rss"},
        {"id": "boom", "name": "Boom", "kind": "official", "section": "economy_policy", "url": "https://boom.test/rss"},
    ]

    class _Resp:
        def __init__(self, status: int, content: bytes) -> None:
            self.status_code = status
            self.content = content

    def fake_get(url: str, headers: Any = None, timeout: Any = None, **kwargs: Any) -> Any:
        if url.startswith("https://good.test"):
            return _Resp(200, RSS_SAMPLE)
        if url.startswith("https://bad.test"):
            return _Resp(503, b"")
        raise ConnectionError("network down")

    res = fetch_rss_items(feeds=feeds, http_get=fake_get)
    by_id = {f["id"]: f for f in res["feeds"]}
    assert by_id["good"]["status"] == "ok" and by_id["good"]["count"] == 2
    assert by_id["bad_http"]["status"] == "failed" and "HTTP 503" in by_id["bad_http"]["error"]
    assert by_id["boom"]["status"] == "failed" and "ConnectionError" in by_id["boom"]["error"]
    assert {f["id"] for f in res["failed"]} == {"bad_http", "boom"}
    assert len(res["items"]) == 2
    assert len(RSS_FEEDS) == 9


def test_fetch_rss_items_preserves_feed_order_when_fetches_finish_out_of_order() -> None:
    import time as _time

    feeds = [
        {"id": f"feed_{i}", "name": f"Feed {i}", "kind": "media", "section": "markets", "url": f"https://f{i}.test/rss"}
        for i in range(5)
    ]

    class _Resp:
        def __init__(self, content: bytes) -> None:
            self.status_code = 200
            self.content = content

    def fake_get(url: str, headers: Any = None, timeout: Any = None, **kwargs: Any) -> Any:
        idx = int(url.removeprefix("https://f").split(".")[0])
        _time.sleep(0.05 * (len(feeds) - idx))  # earlier feeds finish last
        body = (
            f'<?xml version="1.0"?><rss version="2.0"><channel>'
            f"<item><title>Headline {idx}</title><link>https://example.com/{idx}</link></item>"
            f"</channel></rss>"
        ).encode()
        return _Resp(body)

    res = fetch_rss_items(feeds=feeds, http_get=fake_get)
    assert [f["id"] for f in res["feeds"]] == [f["id"] for f in feeds]
    assert [i["title"] for i in res["items"]] == [f"Headline {i}" for i in range(5)]
    assert res["failed"] == []


# ---------------------------------------------------------------------------
# SQLite fixture
# ---------------------------------------------------------------------------


def _snapshot(as_of: str = "2026-12-24", status: str = "ok") -> dict[str, Any]:
    return {
        "fetched_at": NOW_FINAL.isoformat(),
        "source": "Yahoo Finance (yfinance)",
        "status": status,
        "indices": [
            {"key": "SPX", "name": "S&P 500", "symbol": "^GSPC", "close": 7430.93, "prev_close": 7378.5, "pct_change": 0.71, "as_of": as_of},
            {"key": "IXIC", "name": "Nasdaq Composite", "symbol": "^IXIC", "close": 25187.15, "prev_close": 25029.4, "pct_change": 0.63, "as_of": as_of},
        ],
        "commodities_fx": [
            {"key": "USDINR", "name": "USD/INR", "symbol": "INR=X", "close": 92.85, "prev_close": 92.75, "pct_change": 0.11, "as_of": as_of},
            {"key": "GOLD", "name": "Gold (US$/oz)", "symbol": "GC=F", "close": 3646.7, "prev_close": 3618.5, "pct_change": 0.78, "as_of": as_of},
        ],
        "failed": [],
    }


def _news() -> dict[str, Any]:
    return {
        "fetched_at": NOW_FINAL.isoformat(),
        "source": "RSS feeds (headlines link out only)",
        "items": [
            {"feed_id": "mint_markets", "source": "Mint — Markets", "kind": "media", "section": "markets", "title": "Nifty snaps winning run as IT drags", "url": "https://example.com/m1", "published_at": "2026-12-24T18:00:00+05:30"},
            {"feed_id": "rbi_press", "source": "RBI Press Releases", "kind": "official", "section": "economy_policy", "title": "RBI announces policy measures", "url": "https://example.com/r1", "published_at": "2026-12-24T12:00:00+05:30"},
            {"feed_id": "mint_companies", "source": "Mint — Companies", "kind": "media", "section": "companies", "title": "Firm wins ₹2,000 crore order from Railways", "url": "https://example.com/c1", "published_at": "2026-12-24T11:00:00+05:30"},
            {"feed_id": "cnbc_world", "source": "CNBC — World Markets", "kind": "media", "section": "world", "title": "Global stocks edge higher", "url": "https://example.com/w1", "published_at": "2026-12-24T20:00:00+05:30"},
        ],
        "feeds": [
            {"id": "mint_markets", "name": "Mint — Markets", "kind": "media", "section": "markets", "url": "https://x", "status": "ok", "count": 1, "error": None},
            {"id": "rbi_press", "name": "RBI Press Releases", "kind": "official", "section": "economy_policy", "url": "https://x", "status": "ok", "count": 1, "error": None},
            {"id": "mint_companies", "name": "Mint — Companies", "kind": "media", "section": "companies", "url": "https://x", "status": "ok", "count": 1, "error": None},
            {"id": "cnbc_world", "name": "CNBC — World Markets", "kind": "media", "section": "world", "url": "https://x", "status": "ok", "count": 1, "error": None},
        ],
        "failed": [],
    }


def _symbol_names() -> dict[str, tuple[str, str]]:
    core = {
        "NIFTY_50": ("Nifty 50", "BROAD"),
        "NIFTY_BANK": ("Nifty Bank", "SECTORAL"),
        "INDIA_VIX": ("India VIX", "OTHER"),
        "NIFTY_500": ("Nifty 500", "BROAD"),
        "NIFTY_MIDCAP_150": ("Nifty Midcap 150", "BROAD"),
        "NIFTY_SMALLCAP_250": ("Nifty Smallcap 250", "BROAD"),
        "NIFTY_TOTAL_MARKET": ("Nifty Total Market", "BROAD"),
    }
    for sym, name in SECTOR_STRIP:
        core.setdefault(sym, (name, "SECTORAL"))
    return core


def _bulk(conn: Any, model: Any, rows: list[dict[str, Any]]) -> None:
    """Insert heterogeneous dict rows in one executemany call (None-fill missing keys)."""
    keys: list[str] = []
    for r in rows:
        for k in r:
            if k not in keys:
                keys.append(k)
    filled = [{k: r.get(k) for k in keys} for r in rows]
    if filled:
        conn.execute(model.__table__.insert(), filled)


def _seed_market_fixture(engine: Any, *, with_session: bool = True) -> None:
    """Seed a compact but complete dataset for 2026-12-23/24 on an in-memory SQLite engine."""
    now = datetime(2026, 12, 24, 20, 0, tzinfo=IST)
    with engine.begin() as conn:
        seed_reference_tables(conn)
        symbols = _symbol_names()
        index_rows = [
            {"index_id": i + 1, "symbol": sym, "name": name, "category": cat, "is_primary_benchmark": sym in ("NIFTY_50", "NIFTY_TOTAL_MARKET")}
            for i, (sym, (name, cat)) in enumerate(symbols.items())
        ]
        _bulk(conn, IndexMaster, index_rows)
        idx_id = {sym: i + 1 for i, sym in enumerate(symbols)}

        # 205 sessions of NIFTY_50 history ending 2026-12-24 (for DMA 200 + sparkline)
        n50_rows: list[dict[str, Any]] = []
        d = SESSION - timedelta(days=204)
        step = 0
        while d <= SESSION:
            # gentle uptrend ending at 25,280.40 on 2026-12-24
            close = 24000.0 + step * 6.0
            n50_rows.append({"index_id": idx_id["NIFTY_50"], "trade_date": d, "close": close})
            step += 1
            d += timedelta(days=1)
        # overwrite last two sessions with exact values
        n50_rows[-2] = {"index_id": idx_id["NIFTY_50"], "trade_date": PREV_SESSION, "open": 25380.0, "high": 25470.0, "low": 25310.0, "close": 25526.0, "points_change": 204.1, "pct_change": 0.81}
        n50_rows[-1] = {"index_id": idx_id["NIFTY_50"], "trade_date": SESSION, "open": 25400.0, "high": 25480.0, "low": 25220.0, "close": 25280.4, "points_change": -245.6, "pct_change": -0.96, "pe_ratio": 20.59, "pb_ratio": 3.1, "div_yield": 1.35}
        _bulk(conn, IndexDaily, n50_rows)

        idx_rows: list[dict[str, Any]] = []
        base = {
            "NIFTY_BANK": (62977.1, 62989.7, -0.02),
            "INDIA_VIX": (12.66, 13.08, -3.19),
            "NIFTY_500": (23664.05, 23879.0, -0.90),
            "NIFTY_MIDCAP_150": (22295.55, 22502.7, -0.92),
            "NIFTY_SMALLCAP_250": (17874.45, 17971.5, -0.54),
            "NIFTY_TOTAL_MARKET": (13333.05, 13450.1, -0.87),
        }
        for sym, (close, prev, pct) in base.items():
            idx_rows.append({"index_id": idx_id[sym], "trade_date": SESSION, "open": prev, "high": max(prev, close), "low": min(prev, close), "close": close, "pct_change": pct, "points_change": round(close - prev, 2)})
            idx_rows.append({"index_id": idx_id[sym], "trade_date": PREV_SESSION, "close": prev})
        for n, (sym, _name) in enumerate(SECTOR_STRIP):
            pct = [0.4, -0.2, 0.1, -0.3, -2.38, -1.63, -2.09, -0.55, -0.61, -0.2, -1.94, -0.4, -1.17, 0.25][n]
            prev = 10000.0 + n * 500
            close = round(prev * (1 + pct / 100.0), 2)
            if sym in base:  # NIFTY_BANK already inserted with official values
                continue
            idx_rows.append({"index_id": idx_id[sym], "trade_date": SESSION, "close": close, "pct_change": pct})
            idx_rows.append({"index_id": idx_id[sym], "trade_date": PREV_SESSION, "close": prev})
        _bulk(conn, IndexDaily, idx_rows)

        # Breadth (2026-12-24)
        _bulk(
            conn,
            MarketBreadthDaily,
            [
                {
                    "trade_date": SESSION,
                    "universe": "NSE_MAIN",
                    "advances": 983,
                    "declines": 1621,
                    "unchanged": 35,
                    "total_stocks": 2639,
                    "ad_ratio": 0.61,
                    "pct_above_50dma": 29.57,
                    "pct_above_200dma": 31.86,
                    "breadth_label": "Weak",
                    "regime_score": 3,
                    "regime_label": "Stay in cash",
                    "regime_json": {
                        "trend_checks": [
                            {"key": "midcap_above_20dma", "label": "Nifty Midcap 150 above 20 DMA", "passed": False, "available": True},
                            {"key": "smallcap_20dma_rising", "label": "Nifty Smallcap 250 20 DMA rising (vs 5D ago)", "passed": True, "available": True},
                        ],
                        "breadth_checks": [
                            {"key": "adv_dec", "label": "Advance/decline ratio above 1.0", "passed": False, "available": True, "value": 0.61},
                        ],
                    },
                    "formula_version": "breadth_v1.0",
                }
            ],
        )

        # Sectors + metrics
        _bulk(
            conn,
            Sector,
            [
                {"sector_id": 1, "code": "TEXTILES", "name": "Textiles", "display_order": 1},
                {"sector_id": 2, "code": "HEALTHCARE", "name": "Healthcare", "display_order": 2},
                {"sector_id": 3, "code": "IT_SERVICES", "name": "Information Technology", "display_order": 3},
            ],
        )
        _bulk(
            conn,
            SectorMetricsDaily,
            [
                {"sector_id": 1, "trade_date": SESSION, "benchmark_index_id": idx_id["NIFTY_TOTAL_MARKET"], "timeframe": "daily", "rs_ratio": 104.2, "rs_momentum": 101.1, "quadrant": "Leading", "rank_pos": 1, "rank_change_15d": 0, "ret_1d": -0.90, "ret_4w": 9.95, "pct_above_50dma": 83.3, "members": 10, "formula_version": "sector_v1.0"},
                {"sector_id": 2, "trade_date": SESSION, "benchmark_index_id": idx_id["NIFTY_TOTAL_MARKET"], "timeframe": "daily", "rs_ratio": 102.9, "rs_momentum": 100.5, "quadrant": "Leading", "rank_pos": 2, "rank_change_15d": 4, "ret_1d": -0.53, "ret_4w": 5.53, "pct_above_50dma": 74.6, "members": 12, "formula_version": "sector_v1.0"},
                {"sector_id": 3, "trade_date": SESSION, "benchmark_index_id": idx_id["NIFTY_TOTAL_MARKET"], "timeframe": "daily", "rs_ratio": 96.1, "rs_momentum": 98.2, "quadrant": "Lagging", "rank_pos": 3, "rank_change_15d": -2, "ret_1d": -1.67, "ret_4w": -3.10, "pct_above_50dma": 21.4, "members": 15, "formula_version": "sector_v1.0"},
            ],
        )

        # Stocks, NIFTY_50 constituents and prices for movers
        stocks = [
            (1, "ADANIENT", "Adani Enterprises Ltd", 2286.80, 2260.0),
            (2, "GRASIM", "Grasim Industries Ltd", 3123.40, 3103.0),
            (3, "TCS", "Tata Consultancy Services Ltd", 3980.00, 4050.0),
            (4, "TECHM", "Tech Mahindra Ltd", 890.70, 924.0),
            (5, "HINDUNILVR", "Hindustan Unilever Ltd", 2125.00, 2189.0),
            (6, "RELIANCE", "Reliance Industries Ltd", 1290.00, 1285.0),
        ]
        _bulk(
            conn,
            Stock,
            [
                {"stock_id": sid, "symbol": sym, "company_name": name, "series": "EQ", "is_active": True, "is_etf_or_reit": False, "updated_at": now}
                for sid, sym, name, _c, _p in stocks
            ],
        )
        _bulk(
            conn,
            IndexConstituent,
            [
                {"index_id": idx_id["NIFTY_50"], "stock_id": sid, "effective_from": date(2026, 1, 1), "effective_to": None, "industry_label": "Diversified"}
                for sid, *_rest in stocks
            ],
        )
        _bulk(
            conn,
            DailyPrice,
            [
                {
                    "stock_id": sid,
                    "trade_date": SESSION,
                    "series": "EQ",
                    "open": prev,
                    "high": max(prev, close),
                    "low": min(prev, close),
                    "close": close,
                    "prev_close": prev,
                    "volume": 100000,
                    "traded_value_cr": 250.0,
                }
                for sid, _sym, _name, close, prev in stocks
            ],
        )

        # Cash flows (FII/DII) 2026-12-24 + earlier day for streak
        _bulk(
            conn,
            InstitutionalFlowDaily,
            [
                {"trade_date": SESSION, "category": "FII", "segment": "CASH_PROVISIONAL", "buy_cr": 7177.25, "sell_cr": 9032.40, "net_cr": -1855.15, "is_provisional": True, "updated_at": now},
                {"trade_date": SESSION, "category": "DII", "segment": "CASH_PROVISIONAL", "buy_cr": 14492.91, "sell_cr": 12281.71, "net_cr": 2211.20, "is_provisional": True, "updated_at": now},
                {"trade_date": PREV_SESSION, "category": "FII", "segment": "CASH_PROVISIONAL", "buy_cr": 8000.0, "sell_cr": 7000.0, "net_cr": 1000.0, "is_provisional": True, "updated_at": now},
                {"trade_date": PREV_SESSION, "category": "DII", "segment": "CASH_PROVISIONAL", "buy_cr": 9000.0, "sell_cr": 8800.0, "net_cr": 200.0, "is_provisional": True, "updated_at": now},
                # NSE_CASH segment must never leak into CASH_PROVISIONAL
                {"trade_date": SESSION, "category": "FII", "segment": "NSE_CASH", "buy_cr": 101.0, "sell_cr": 50.0, "net_cr": 51.0, "is_provisional": True, "updated_at": now},
            ],
        )

        # NSDL FPI fortnight ended 2026-12-15
        _bulk(
            conn,
            FpiSectorFlow,
            [
                {"period_end": date(2026, 12, 15), "sector_name": "Financial Services", "period_start": date(2026, 12, 1), "row_type": "SECTOR", "display_order": 1, "net_equity_cr": 24332.0, "equity_streak_len": 3, "equity_streak_dir": 1, "cum_6m_net_equity_cr": 109420.0, "updated_at": now},
                {"period_end": date(2026, 12, 15), "sector_name": "Power", "period_start": date(2026, 12, 1), "row_type": "SECTOR", "display_order": 2, "net_equity_cr": -18414.0, "equity_streak_len": 7, "equity_streak_dir": -1, "cum_6m_net_equity_cr": -20891.0, "updated_at": now},
                {"period_end": date(2026, 12, 15), "sector_name": "Grand Total", "period_start": date(2026, 12, 1), "row_type": "TOTAL", "display_order": 99, "net_equity_cr": 22001.0, "updated_at": now},
            ],
        )

        # Events + results
        _bulk(
            conn,
            CorporateEvent,
            [
                {"stock_id": 1, "event_date": SESSION, "event_type": "EARNINGS", "title": "Q3 FY27 expected results", "updated_at": now},
                {"stock_id": 2, "event_date": date(2027, 1, 7), "event_type": "EARNINGS", "title": "Q3 FY27 expected results", "updated_at": now},
            ],
        )
        _bulk(
            conn,
            FinancialResult,
            [
                {"stock_id": 1, "period_end": date(2026, 9, 30), "fy_label": "Q2 FY27", "basis": "CONSOLIDATED", "updated_at": now},
                {"stock_id": 2, "period_end": date(2026, 9, 30), "fy_label": "Q2 FY27", "basis": "CONSOLIDATED", "updated_at": now},
            ],
        )
        if not with_session:
            # remove all session-specific data to simulate an EOD that has not arrived yet
            for tbl in (IndexDaily, MarketBreadthDaily, SectorMetricsDaily, DailyPrice, InstitutionalFlowDaily, FpiSectorFlow):
                conn.execute(tbl.__table__.delete())


@pytest.fixture()
def db():
    engine = build_engine("sqlite://")
    init_schema(engine)
    _seed_market_fixture(engine)
    settings = get_settings(db_override="sqlite://")
    return engine, settings


def test_load_indices_matches_load_index_per_symbol(db) -> None:
    engine, _settings = db
    symbols = [*CORE_INDEX_SYMBOLS, "NO_SUCH_INDEX"]
    with engine.connect() as conn:
        batched = load_indices(conn, symbols, SESSION)
        assert list(batched) == symbols  # input order preserved, missing symbol included
        for symbol in symbols:
            assert batched[symbol] == load_index(conn, symbol, SESSION)
        assert batched["NO_SUCH_INDEX"] is None
        # Per-symbol history limit is honoured by the batched query too.
        limited = load_indices(conn, ["NIFTY_50", "NIFTY_BANK"], SESSION, limit=3)
        assert limited["NIFTY_50"] == load_index(conn, "NIFTY_50", SESSION, limit=3)
        assert len(limited["NIFTY_50"].history) == 3
        # Nothing stored yet on/before an early date -> all None, as load_index returns.
        assert load_indices(conn, symbols, date(2020, 1, 1)) == {s: None for s in symbols}
        assert load_indices(conn, [], SESSION) == {}


# ---------------------------------------------------------------------------
# Holiday gate
# ---------------------------------------------------------------------------


def test_holiday_and_weekend_are_skipped_without_side_effects(db) -> None:
    engine, settings = db
    for rtype, d in (("final", HOLIDAY), ("morning", date(2026, 12, 26)), ("final", date(2026, 12, 27))):
        res = generate_report(
            engine, settings, rtype, d, fetch_global=False, fetch_rss=False, fetch_prelim=False, send_telegram=False
        )
        assert res["status"] == "SKIPPED_HOLIDAY"
        assert res["report_date"] == d.isoformat()
    with engine.connect() as conn:
        assert conn.execute(select(func.count()).select_from(Report)).scalar_one() == 0
        assert conn.execute(select(func.count()).select_from(DatasetFreshness).where(DatasetFreshness.dataset_key == "reports")).scalar_one() == 0
        runs = conn.execute(select(IngestionRun.status, IngestionRun.job_name)).all()
        assert len(runs) == 3
        assert all(r.status == "SKIPPED_HOLIDAY" for r in runs)
        assert {r.job_name for r in runs} == {"REPORT_FINAL", "REPORT_MORNING"}


def test_missing_calendar_row_fails_honestly(db) -> None:
    engine, settings = db
    res = generate_report(engine, settings, "final", date(2030, 1, 2), fetch_global=False, fetch_rss=False, send_telegram=False)
    assert res["status"] == "FAILED"
    with engine.connect() as conn:
        run = conn.execute(select(IngestionRun).order_by(IngestionRun.run_id.desc())).all()[0]
        assert run.status == "FAILED" and "market_calendar" in (run.error_message or "")


# ---------------------------------------------------------------------------
# Final edition — verified, deterministic, revisions
# ---------------------------------------------------------------------------


def _final(engine, settings, *, now=NOW_FINAL, **kw):
    params: dict[str, Any] = dict(
        now=now, fetch_global=False, fetch_rss=False, fetch_prelim=False, send_telegram=False
    )
    params.update(kw)
    return generate_report(engine, settings, "final", SESSION, **params)


def test_final_verified_report_content(db) -> None:
    engine, settings = db
    res = _final(engine, settings)
    assert res["status"] == "CREATED"
    assert res["revision"] == 1
    assert res["edition_status"] == "FINAL_VERIFIED"
    assert res["sections"] == 10
    assert res["required_for_final_missing"] == 0
    assert res["freshness_status"] == "Current"

    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        assert row["is_latest"] is True
        assert row["reference_session"] == SESSION
        assert row["formula_version"] == "report_v1.0"
        assert row["title"] == "Post-Market Final — Thursday, 24 December 2026"
        sections = row["sections_json"]
        assert [s["number"] for s in sections] == list(range(1, 11))
        assert [s["id"] for s in sections] == [
            "cover", "the_close", "world", "markets", "sectors_flows", "companies", "world_news", "economy_policy", "deals", "calendar_sources",
        ]
        cover = row["cover_json"]
        assert cover["nifty_close"] == 25280.4 and cover["nifty_pct"] == -0.96
        assert cover["breadth_label"] == "Weak" and cover["regime_label"] == "Stay in cash"
        assert cover["fii_net_cr"] == -1855.15 and cover["dii_net_cr"] == 2211.2

        # The close: 6 KPIs, 14-sector strip complete, top gainer/loser correct
        close_sec = sections[1]
        kpis = close_sec["blocks"][0]["items"]
        assert len(kpis) == 6
        assert [k["value"] for k in kpis[:4]] == ["25,280.40", "62,977.10", "23,664.05", "12.66"]
        assert kpis[4]["value"] == "983 / 1,621"
        assert kpis[5]["value"] == "29.57%"
        strip = close_sec["blocks"][1]
        assert strip["title"].startswith("14-sector strip")
        assert len(strip["rows"]) == 14 and strip["status"] == "Current" and "14 of 14" in strip["note"]
        gainers = close_sec["blocks"][2]["rows"]
        losers = close_sec["blocks"][3]["rows"]
        assert gainers[0]["symbol"] == "ADANIENT" and gainers[0]["pct"] == "+1.19%"
        assert losers[0]["symbol"] == "TECHM" and losers[0]["pct"] == "-3.60%"
        assert "3 up / 3 down" in close_sec["blocks"][2]["note"]

        # Cash flows must ignore the NSE_CASH segment; streak + FPI stay separate
        flows_sec = sections[4]
        flow_tbl = next(b for b in flows_sec["blocks"] if b["type"] == "table" and b["title"].startswith("FII/FPI"))
        assert flow_tbl["rows"][0]["net"] == "-1,855.15"
        read_text = "\n".join(next(b for b in flows_sec["blocks"] if b["type"] == "callout")["items"])
        assert "1-session selling streak" in read_text and "NSDL FPI" in read_text and "Never added" in read_text
        fpi_tbl = next(b for b in flows_sec["blocks"] if b["type"] == "table" and b["title"].startswith("NSDL FPI"))
        assert [r["sector"] for r in fpi_tbl["rows"]] == ["Financial Services", "Power"]
        assert fpi_tbl["rows"][1]["net"] == "-18,414.0"
        assert "+₹22,001.0 Cr" in "\n".join(b.get("text") or "" for b in flows_sec["blocks"] if b["type"] == "paragraph")

        # Honest by-design unavailable items
        missing_keys = {m["key"] for m in row["missing_inputs_json"]}
        assert missing_keys == {
            "corporate_deals_structured",
            "corporate_calendar",
            "global_snapshot",
            "rss_markets",
            "rss_companies",
            "rss_world",
            "rss_economy_policy",
        }
        deals_sec = sections[8]
        assert deals_sec["missing"] == ["Structured corporate deals data"]

        # Freshness row updated
        fresh = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "reports")).mappings().one()
        assert fresh["status"] == "Current" and fresh["latest_data_date"] == SESSION
        assert fresh["details_json"]["latest_report_id"] == res["report_id"]
        assert fresh["details_json"]["edition_status"] == "FINAL_VERIFIED"


def test_regeneration_is_noop_then_new_revision(db) -> None:
    engine, settings = db
    first = _final(engine, settings, now=NOW_FINAL)
    assert first["status"] == "CREATED" and first["revision"] == 1

    # Same data, 40 minutes later: timestamps differ → identical content hash → NO_CHANGE
    later = NOW_FINAL + timedelta(minutes=40)
    same = _final(engine, settings, now=later)
    assert same["status"] == "NO_CHANGE"
    assert same["report_id"] == first["report_id"] and same["revision"] == 1

    # Data change (DII flow revised) → revision 2 supersedes revision 1
    with engine.begin() as conn:
        conn.execute(
            InstitutionalFlowDaily.__table__.update()
            .where(InstitutionalFlowDaily.trade_date == SESSION, InstitutionalFlowDaily.category == "DII")
            .values(net_cr=2500.0)
        )
    second = _final(engine, settings, now=later + timedelta(minutes=5))
    assert second["status"] == "CREATED" and second["revision"] == 2
    assert second["report_id"] != first["report_id"]
    with engine.connect() as conn:
        rows = conn.execute(select(Report.report_id, Report.revision, Report.is_latest).order_by(Report.report_id)).all()
        assert [(r.report_id, r.revision, r.is_latest) for r in rows] == [
            (first["report_id"], 1, False),
            (second["report_id"], 2, True),
        ]
        # revision 1 snapshot is immutable — still carries the old DII value
        old = conn.execute(select(Report.cover_json).where(Report.report_id == first["report_id"])).scalar_one()
        assert old["dii_net_cr"] == 2211.2
        runs = conn.execute(select(IngestionRun.status, IngestionRun.rows_upserted).order_by(IngestionRun.run_id)).all()
        assert [tuple(r) for r in runs] == [("SUCCESS", 1), ("SUCCESS", 0), ("SUCCESS", 1)]


def test_missing_inputs_make_final_partial_without_inventing_data() -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    _seed_market_fixture(engine, with_session=False)
    settings = get_settings(db_override="sqlite://")
    res = generate_report(
        engine, settings, "final", SESSION, now=NOW_FINAL, fetch_global=False, fetch_rss=False, fetch_prelim=False, send_telegram=False
    )
    assert res["edition_status"] == "FINAL_PARTIAL"
    assert res["required_for_final_missing"] >= 6
    assert res["missing_pending"] >= 1
    assert res["freshness_status"] == "Latest Available"
    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        missing = row["missing_inputs_json"]
        pending = {m["key"] for m in missing if m["status"] == "Pending Update"}
        unavailable_req = {m["key"] for m in missing if m["status"] == "Unavailable" and m["required_for_final"]}
        # Without an official EOD, the final edition marks sector strip / movers as pending and core indices/flows as unavailable.
        assert pending == {"sector_strip", "nifty50_movers"}
        assert {"nifty_50_eod", "nifty_bank_eod", "india_vix_eod", "breadth", "cash_flows", "nifty_500_eod", "sector_metrics"} <= unavailable_req
        close_blocks = row["sections_json"][1]["blocks"]
        kpis = close_blocks[0]["items"]
        assert kpis[0]["value"] == "Unavailable" and kpis[0]["status"] == "Unavailable"
        assert kpis[4]["value"] == "Unavailable"
        # Pending text instead of a 14-sector table
        assert any(b["type"] == "paragraph" and "Pending Update" in b["text"] for b in close_blocks)
        # Cover references missing inputs but never fabricates a close
        assert row["cover_json"]["nifty_close"] is None
        fresh = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "reports")).mappings().one()
        assert fresh["status"] == "Latest Available"


# ---------------------------------------------------------------------------
# Preliminary edition
# ---------------------------------------------------------------------------


def _prelim_quotes(as_of: str, status_ok: bool = True) -> dict[str, Any]:
    quotes = {}
    if status_ok:
        for item, (close, prev) in zip(
            PRELIM_YAHOO_SYMBOLS,
            [(25280.4, 25526.0), (62977.1, 62989.7), (12.66, 13.08), (23664.05, 23879.0)],
        ):
            quotes[item["key"]] = {
                "key": item["key"],
                "name": item["name"],
                "symbol": item["symbol"],
                "as_of": as_of,
                "close": close,
                "prev_close": prev,
                "pct_change": round((close / prev - 1.0) * 100.0, 2),
            }
    return {"fetched_at": NOW_FINAL.isoformat(), "source": "Yahoo Finance (yfinance) — preliminary", "report_date": as_of, "quotes": quotes, "failed": []}


def test_prelim_uses_yahoo_quotes_but_marks_official_inputs_pending(monkeypatch: pytest.MonkeyPatch, db) -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    _seed_market_fixture(engine, with_session=False)
    settings = get_settings(db_override="sqlite://")

    calls: list[str] = []

    def fake_prelim(report_date: str, now: Any = None) -> dict[str, Any]:
        calls.append(report_date)
        return _prelim_quotes(report_date)

    monkeypatch.setattr(report_engine, "fetch_prelim_index_quotes", fake_prelim)
    now = datetime(2026, 12, 24, 16, 15, tzinfo=IST)
    res = generate_report(
        engine, settings, "prelim", SESSION, now=now, fetch_global=False, fetch_rss=False, send_telegram=False
    )
    assert calls == ["2026-12-24"]
    assert res["edition_status"] == "PRELIMINARY"
    assert res["freshness_status"] == "Latest Available"
    assert res["required_for_final_missing"] >= 1
    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        assert row["title"].startswith("Post-Market Preliminary")
        kpis = row["sections_json"][1]["blocks"][0]["items"]
        assert kpis[0]["value"] == "25,280.40" and kpis[0]["delta"] == "-0.96%"
        assert kpis[0]["status"] == "Latest Available" and "Yahoo Finance (preliminary)" in kpis[0]["source"]
        assert kpis[4]["status"] == "Unavailable"  # breadth has no preliminary source
        missing = {m["key"]: m for m in row["missing_inputs_json"]}
        assert missing["nifty_50_eod"]["status"] == "Pending Update"
        assert "Yahoo preliminary close shown instead" in missing["nifty_50_eod"]["detail"]
        assert missing["nifty_50_eod"]["required_for_final"] is True
        assert "Official NSE Bhavcopy" in "\n".join(b.get("text") or "" for b in row["sections_json"][0]["blocks"] if b["type"] == "callout")
        # Preliminary Yahoo values are never passed off as official
        assert row["cover_json"]["nifty_is_prelim"] is True


def test_prelim_skips_yahoo_when_official_eod_already_stored(monkeypatch: pytest.MonkeyPatch, db) -> None:
    engine, settings = db
    called = {"n": 0}

    def fake_prelim(*_a: Any, **_k: Any) -> dict[str, Any]:
        called["n"] += 1
        return _prelim_quotes(SESSION.isoformat())

    monkeypatch.setattr(report_engine, "fetch_prelim_index_quotes", fake_prelim)
    res = generate_report(
        engine, settings, "prelim", SESSION, now=datetime(2026, 12, 24, 16, 15, tzinfo=IST), fetch_global=False, fetch_rss=False, send_telegram=False
    )
    assert called["n"] == 0
    assert res["edition_status"] == "PRELIMINARY"
    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        kpis = row["sections_json"][1]["blocks"][0]["items"]
        assert kpis[0]["status"] == "Current" and kpis[0]["source"] == "NSE index_daily"
        assert "nifty_50_eod" not in {m["key"] for m in row["missing_inputs_json"]}
        assert row["cover_json"]["nifty_is_prelim"] is False


# ---------------------------------------------------------------------------
# Morning pre-market edition
# ---------------------------------------------------------------------------


def test_morning_report_uses_prior_session_and_lists_unavailable(monkeypatch: pytest.MonkeyPatch, db) -> None:
    engine, settings = db
    monkeypatch.setattr(report_engine, "fetch_global_snapshot", lambda now=None: _snapshot("2026-12-24"))
    monkeypatch.setattr(report_engine, "fetch_rss_items", lambda now=None, max_items_per_feed=8, **kw: _news())
    res = generate_report(engine, settings, "morning", NEXT_TRADING, now=NOW_MORNING, send_telegram=False)
    assert res["status"] == "CREATED"
    assert res["edition_status"] == "MORNING"
    assert res["reference_session"] == "2026-12-24"
    assert res["sections"] == 10
    assert res["freshness_status"] == "Current"
    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        assert row["title"] == "Morning Pre-Market Brief — Monday, 28 December 2026"
        sections = {s["id"]: s for s in row["sections_json"]}
        assert list(sections) == [
            "cover", "before_bell", "world", "nifty50", "money_sectors", "policy_macro", "world_news", "movers_results", "deals", "calendar",
        ]
        cover = row["cover_json"]
        assert cover["nifty_close"] == 25280.4 and cover["reference_session"] == "2026-12-24"
        # GIFT Nifty is honestly unavailable; prior session Nifty close is Current
        cover_kpis = sections["cover"]["blocks"][0]["items"]
        assert cover_kpis[0]["label"] == "GIFT Nifty" and cover_kpis[0]["value"] == "Unavailable" and cover_kpis[0]["status"] == "Unavailable"
        nifty_kpi = next(k for k in cover_kpis if k["label"] == "Nifty 50")
        assert nifty_kpi["value"] == "25,280.40" and nifty_kpi["status"] == "Current"
        missing = {m["key"]: m for m in row["missing_inputs_json"]}
        for key in ("gift_nifty", "corporate_deals", "corporate_calendar", "nifty_intraday", "results_filed_today"):
            assert missing[key]["status"] == "Unavailable"
        assert not any(m["required_for_final"] for m in row["missing_inputs_json"])
        # Trading map with calculated pivots & DMAs
        trading = next(b for b in sections["before_bell"]["blocks"] if b["type"] == "table")
        levels = {r["level"]: r for r in trading["rows"]}
        assert levels["Prior close"]["value"] == "25,280.40"
        assert levels["200 DMA"]["basis"].startswith("Calculated")
        assert levels["Pivot"]["value"] == "25,326.80"
        # Risks checklist from regime_json
        bullets = next(b for b in sections["before_bell"]["blocks"] if b["type"] == "bullets")["items"]
        assert any("1 of 3 checklist checks passed" in b for b in bullets)
        assert any("Not met — Nifty Midcap 150 above 20 DMA" in b for b in bullets)
        assert any("NSDL FPI (fortnight 1 Dec–15 Dec" in b for b in bullets)
        # News link-outs are present with hrefs, and deals section stays unavailable
        policy = sections["policy_macro"]
        links = [b for b in policy["blocks"] if b["type"] == "links"]
        assert links[0]["title"] == "Official releases — RBI · SEBI"
        assert links[0]["items"][0]["url"] == "https://example.com/r1"
        assert sections["deals"]["missing"] == ["Corporate deals, orders & promoter buys"]
        assert sections["world"]["blocks"][0]["type"] == "table" and "2 of 9" in sections["world"]["blocks"][0]["note"]


def test_morning_without_prior_session_data_marks_pending() -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    _seed_market_fixture(engine, with_session=False)
    settings = get_settings(db_override="sqlite://")
    res = generate_report(
        engine, settings, "morning", NEXT_TRADING, now=NOW_MORNING, fetch_global=False, fetch_rss=False, fetch_prelim=False, send_telegram=False
    )
    assert res["status"] == "CREATED"
    assert res["missing_pending"] == 0
    assert res["freshness_status"] == "Latest Available"
    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        missing = {m["key"]: m for m in row["missing_inputs_json"]}
        # Without prior-session EOD rows the morning brief says Unavailable (never fabricates a level)
        # and flags the stored-data gaps as required for the final edition.
        for key in ("nifty50_eod", "breadth", "cash_flows", "nifty50_movers", "sector_metrics"):
            assert missing[key]["status"] == "Unavailable"
            assert missing[key]["required_for_final"] is True
        assert missing["global_snapshot"]["status"] == "Unavailable"
        assert missing["gift_nifty"]["required_for_final"] is False
        assert row["cover_json"]["nifty_close"] is None


# ---------------------------------------------------------------------------
# External feed fallback, news off-mode, Telegram
# ---------------------------------------------------------------------------


def _snapshot_at(fetched_at: datetime, status: str = "ok") -> dict[str, Any]:
    snap = _snapshot("2026-12-24", status=status)
    snap["fetched_at"] = fetched_at.isoformat()
    return snap


def test_global_snapshot_fallback_logic() -> None:
    fallback = {"snapshot": _snapshot_at(NOW_FINAL), "reused_from": {"report_id": 7, "report_type": "FINAL", "report_date": "2026-12-24", "revision": 1}}
    failed = {"fetched_at": (NOW_FINAL + timedelta(days=1)).isoformat(), "status": "failed", "indices": [], "commodities_fx": [], "failed": [], "error": "network down"}

    # Live fetch failed → stored snapshot reused and clearly marked fallback
    res = _resolve_global_snapshot(now=NOW_FINAL + timedelta(days=1), fetch_global=True, fallback=fallback, fetcher=lambda _n: failed)
    assert res["status"] == "fallback"
    assert res["reused_from"]["report_id"] == 7
    assert res["live_error"] == "network down"
    assert len(res["indices"]) == 2

    # Live fetch succeeded → live data wins
    live = _snapshot_at(NOW_FINAL + timedelta(days=1))
    res_live = _resolve_global_snapshot(now=NOW_FINAL, fetch_global=True, fallback=fallback, fetcher=lambda _n: live)
    assert res_live["status"] == "ok" and "reused_from" not in res_live

    # No live fetch attempted and no fallback → failed snapshot (renders Unavailable)
    res_none = _resolve_global_snapshot(now=NOW_FINAL, fetch_global=False, fallback=None)
    assert res_none["status"] == "failed" and res_none["indices"] == []


def test_stale_global_snapshot_is_not_reused(monkeypatch: pytest.MonkeyPatch, db) -> None:
    engine, settings = db
    monkeypatch.setattr(report_engine, "fetch_global_snapshot", lambda now=None: _snapshot_at(NOW_FINAL))
    monkeypatch.setattr(report_engine, "fetch_rss_items", lambda *a, **k: _news())
    first = generate_report(engine, settings, "final", SESSION, now=NOW_FINAL, send_telegram=False)
    assert first["status"] == "CREATED"

    # Five days later the live fetch fails: snapshot is older than the 4-day limit → not reused
    failed = {"fetched_at": (NOW_FINAL + timedelta(days=5)).isoformat(), "source": "Yahoo Finance (yfinance)", "status": "failed", "indices": [], "commodities_fx": [], "failed": [], "error": "timeout"}
    monkeypatch.setattr(report_engine, "fetch_global_snapshot", lambda now=None: failed)
    monkeypatch.setattr(report_engine, "fetch_rss_items", lambda *a, **k: _news())
    res = generate_report(engine, settings, "final", NEXT_TRADING, now=NOW_FINAL + timedelta(days=5), send_telegram=False)
    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        assert row["global_snapshot_json"]["status"] == "failed"
        missing = {m["key"]: m for m in row["missing_inputs_json"]}
        assert missing["global_snapshot"]["status"] == "Unavailable"
        world = next(s for s in row["sections_json"] if s["id"] == "world")
        assert any(b["type"] == "kpis" and b["items"][0]["value"] == "Unavailable" for b in world["blocks"])


def test_failed_live_global_fetch_reuses_fresh_stored_snapshot(monkeypatch: pytest.MonkeyPatch, db) -> None:
    engine, settings = db
    monkeypatch.setattr(report_engine, "fetch_global_snapshot", lambda now=None: _snapshot_at(NOW_FINAL))
    monkeypatch.setattr(report_engine, "fetch_rss_items", lambda *a, **k: _news())
    first = generate_report(engine, settings, "final", SESSION, now=NOW_FINAL, send_telegram=False)
    monkeypatch.setattr(report_engine, "fetch_global_snapshot", lambda now=None: {"fetched_at": NOW_FINAL.isoformat(), "source": "Yahoo Finance (yfinance)", "status": "failed", "indices": [], "commodities_fx": [], "failed": [], "error": "network down"})
    res = generate_report(
        engine, settings, "prelim", SESSION, now=datetime(2026, 12, 24, 16, 15, tzinfo=IST), fetch_prelim=False, send_telegram=False
    )
    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        snap = row["global_snapshot_json"]
        assert snap["status"] == "fallback" and snap["reused_from"]["report_id"] == first["report_id"]
        world = next(s for s in row["sections_json"] if s["id"] == "world")
        callout = next(b for b in world["blocks"] if b["type"] == "callout")
        assert callout["tone"] == "warn" and "reusing the latest stored snapshot" in callout["title"]
        assert all(m["key"] != "global_snapshot" for m in row["missing_inputs_json"])


def test_no_rss_marks_headline_sections_unavailable(db) -> None:
    engine, settings = db
    res = _final(engine, settings)
    with engine.connect() as conn:
        row = conn.execute(select(Report).where(Report.report_id == res["report_id"])).mappings().one()
        missing = {m["key"]: m for m in row["missing_inputs_json"]}
        assert missing["rss_markets"]["status"] == "Unavailable"
        assert "offline or --no-feeds" in missing["rss_markets"]["detail"]
        markets = next(s for s in row["sections_json"] if s["id"] == "markets")
        assert any(b["type"] == "paragraph" and b["status"] == "Unavailable" for b in markets["blocks"])


def test_telegram_push_only_for_new_revision(monkeypatch: pytest.MonkeyPatch, db) -> None:
    engine, base = db
    monkeypatch.setattr(report_engine, "fetch_global_snapshot", lambda now=None: _snapshot_at(NOW_FINAL))
    monkeypatch.setattr(report_engine, "fetch_rss_items", lambda *a, **k: _news())
    sent: list[str] = []
    monkeypatch.setattr(report_engine, "send_telegram_message", lambda text: sent.append(text) or {"sent": True})
    settings = replace(base, reports=ReportConfig(telegram_enabled=True))

    first = generate_report(engine, settings, "final", SESSION, now=NOW_FINAL)
    assert first["status"] == "CREATED" and first["telegram"] == {"sent": True}
    assert len(sent) == 1
    text = sent[0]
    assert "Post-Market Final — Thursday, 24 December 2026" in text
    assert "Final Verified" in text
    assert "Nifty 50 25,280.40 (-0.96%)" in text
    assert "Breadth: Weak · Regime: Stay in cash" in text
    assert "FII cash -₹1,855.2 Cr" in text
    assert "2 unavailable" in text

    # NO_CHANGE regeneration must not re-send
    again = generate_report(engine, settings, "final", SESSION, now=NOW_FINAL + timedelta(minutes=10))
    assert again["status"] == "NO_CHANGE" and again["telegram"]["reason"] == "no new revision"
    assert len(sent) == 1

    # Disabled config never calls the sender
    settings_off = replace(base, reports=ReportConfig(telegram_enabled=False))
    with engine.begin() as conn:
        conn.execute(DatasetFreshness.__table__.delete())
    res = generate_report(engine, replace(settings, reports=ReportConfig(telegram_enabled=False)), "final", SESSION, now=NOW_FINAL + timedelta(minutes=20), send_telegram=False)
    assert res["status"] == "NO_CHANGE"
    assert len(sent) == 1


# ---------------------------------------------------------------------------
# Source registry
# ---------------------------------------------------------------------------


def test_report_sources_seeded() -> None:
    engine = build_engine("sqlite://")
    init_schema(engine)
    with engine.begin() as conn:
        seed_reference_tables(conn)
        codes = {r[0] for r in conn.execute(select(__import__("alphadesk.models", fromlist=["DataSource"]).DataSource.code)).all()}
    assert {"YAHOO_FINANCE_GLOBAL", "NEWS_RSS_FEEDS", "ALPHADESK_REPORT_ENGINE"} <= codes
    assert {"YAHOO_FINANCE_HISTORY", "ALPHADESK_RESEARCH_ENGINE", "ALPHADESK_OPS"} <= codes
    assert {"UPSTOX_MARKET_QUOTES", "ALPHADESK_INTRADAY_ENGINE"} <= codes
    assert len(codes) == 27  # + NSE_ANNOUNCEMENTS, NSE_BULK_BLOCK_DEALS, SCREENER_SHAREHOLDING (Wave B)
