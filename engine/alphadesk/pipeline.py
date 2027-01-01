"""Central pipeline orchestrator following the AlphaDesk Job Contract."""

from __future__ import annotations

import io
import logging
import os
import time
from bisect import bisect_right
from datetime import date, datetime, time as dt_time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.engine import Connection, Engine

from alphadesk.calcs.breadth import compute_breadth_rows
from alphadesk.calcs.corporate_actions import (
    apply_verified_corporate_actions,
    detect_price_jump_anomalies,
)
from alphadesk.calcs.flows import (
    FPI_BACKTEST_INDEX_MAP,
    FPI_SECTOR_NAMES,
    NSE_SEGMENT_COMBINED,
    UPSTOX_SEGMENT_NSE,
    FlowParseError,
    compute_fpi_backtest,
    compute_streak_and_cum,
)
from alphadesk.calcs.fundamentals import (
    aggregate_sector_fundamentals,
    compute_opm,
    compute_post_move,
    compute_sales_yoy,
    fy_quarter_info,
    profit_yoy_and_flag,
    read_results_file,
)
from alphadesk.calcs.indicators import compute_indicators_frame
from alphadesk.calcs.sectors import (
    SECTOR_INDEX_LINKS,
    TIMEFRAMES,
    add_rank_positions_and_shift,
    compute_rrg_batch,
    compute_sector_composites,
    to_db_record,
)
from alphadesk.calendar_seed import is_nse_holiday_or_weekend, now_ist, seed_calendar, trading_days_between
from alphadesk.collectors.amfi_import import import_amfi_file
from alphadesk.collectors.http_client import PoliteHttpClient, SourceBlockedError, SourceNotFoundError
from alphadesk.collectors.nse_bhavcopy import fetch_and_merge_daily_bhavcopy
from alphadesk.collectors.llm_summary import llm_summary
from alphadesk.collectors.nse_concalls import (
    extractive_summary,
    summarize_existing_concalls,
    sync_concalls,
)
from alphadesk.collectors.nse_corporate_actions import sync_corporate_actions
from alphadesk.collectors.nse_fii_dii import fetch_nse_fii_dii, fetch_upstox_cash
from alphadesk.collectors.nse_indices import (
    backfill_index_valuations,
    sync_daily_indices,
    sync_index_history,
)
from alphadesk.collectors.nse_deals import fetch_deals_range, fetch_latest_deals_archive
from alphadesk.collectors.nse_master import sync_equity_master, sync_index_constituents
from alphadesk.collectors.screener_shareholding import fetch_shareholding
from alphadesk.collectors.nsdl_fpi import (
    fetch_fortnight_data,
    fetch_fortnight_options,
    fortnights_to_sync,
    normalize_fortnight_upload,
    read_fpi_upload_file,
)
from alphadesk.config import Settings
from alphadesk.db import upsert_rows
from alphadesk.models import (
    Concall,
    BulkBlockDeal,
    CorporateAction,
    CorporateEvent,
    DailyPrice,
    DataSource,
    DatasetFreshness,
    FinancialResult,
    FpiSectorBacktest,
    FpiSectorFlow,
    IndexDaily,
    IndexMaster,
    IndexRrgDaily,
    IndexValuationHistory,
    IngestionRun,
    InstitutionalFlowDaily,
    MarketBreadthDaily,
    MarketCalendar,
    Sector,
    SectorFundamentalsQuarterly,
    SectorMetricsDaily,
    ShareholdingQuarterly,
    Stock,
    StockIndicatorDaily,
)

IST = ZoneInfo("Asia/Kolkata")

logger = logging.getLogger(__name__)

# --- Incremental recompute (Batch B) -------------------------------------------
# Longest finite lookbacks: 252 sessions (ret_12m / 52w highs / RS rank),
# 200DMA, weekly 30W SMA (~150 sessions), RRG daily 50SMA+15EMA.
# Recursive EMA-50 / Wilder RSI need warm-up beyond that: with ~790 buffer
# sessions before the first written session, EMA-50 seed weight is
# (1-2/51)^790 ~= 3e-14 and RSI seed weight (13/14)^790 ~= 4e-25, i.e. exact
# at stored 4dp precision. All-time aggregates (pct_from_ath, weekly
# loaded-history high) are seeded from a SQL aggregate over pre-window rows,
# so the window never truncates them.
INCREMENTAL_WINDOW_SESSIONS = 800  # per-stock trailing rows loaded
INCREMENTAL_MIN_WRITE_SESSIONS = 5  # sessions upserted per incremental run


def _phase_log(phase: str, started: float, rows: int | None = None) -> None:
    msg = f"  [recompute] {phase}: {time.monotonic() - started:.2f}s"
    if rows is not None:
        msg += f" ({rows:,} rows)"
    print(msg, flush=True)


def _windowed_prices_query(window_sessions: int):
    """DailyPrice select restricted to each stock's trailing ``window_sessions`` rows."""
    rn = (
        func.row_number()
        .over(partition_by=DailyPrice.stock_id, order_by=DailyPrice.trade_date.desc())
        .label("rn")
    )
    sub = select(
        DailyPrice.stock_id,
        DailyPrice.trade_date,
        DailyPrice.open,
        DailyPrice.high,
        DailyPrice.low,
        DailyPrice.close,
        DailyPrice.prev_close,
        DailyPrice.volume,
        DailyPrice.traded_value_cr,
        DailyPrice.adj_factor,
        rn,
    ).subquery()
    return select(
        sub.c.stock_id,
        sub.c.trade_date,
        sub.c.open,
        sub.c.high,
        sub.c.low,
        sub.c.close,
        sub.c.prev_close,
        sub.c.volume,
        sub.c.traded_value_cr,
        sub.c.adj_factor,
    ).where(sub.c.rn <= window_sessions)


_PRICE_COLS = (
    "stock_id", "trade_date", "open", "high", "low", "close",
    "prev_close", "volume", "traded_value_cr", "adj_factor",
)


def _read_frame_copy(conn: Connection, query: Any) -> pd.DataFrame:
    """Load a select into a DataFrame, via COPY TO STDOUT on PostgreSQL.

    pd.read_sql over psycopg builds ~900k Python tuples row-by-row; COPY
    streams CSV that pandas parses in C (local PG: 2.9s vs 4.9s for 1M rows,
    and fewer round-trip stalls over the Mac->Neon link). PostgreSQL prints
    float8 in shortest round-trip form, so values are bit-identical.
    Falls back to pd.read_sql on SQLite (tests) or any COPY failure.
    """
    if conn.dialect.name != "postgresql":
        return pd.read_sql(query, conn)
    try:
        sql = str(query.compile(dialect=conn.dialect, compile_kwargs={"literal_binds": True}))
        raw = conn.connection.dbapi_connection
        buf = io.BytesIO()
        with raw.cursor() as cur:
            with cur.copy(f"COPY ({sql}) TO STDOUT WITH (FORMAT CSV, HEADER true)") as cp:
                for chunk in cp:
                    buf.write(chunk)
        buf.seek(0)
        df = pd.read_csv(buf, parse_dates=["trade_date"] if "trade_date" in sql else None)
        if "trade_date" in df.columns and len(df):
            # Match pd.read_sql's object-of-date trade_date exactly.
            df["trade_date"] = df["trade_date"].dt.date
        return df
    except Exception:
        # A failed COPY aborts the PG transaction; roll back so the
        # fallback (and the caller's later queries) can proceed.
        try:
            conn.rollback()
        except Exception:
            pass
        return pd.read_sql(query, conn)


def _load_prices_frame(
    conn: Connection, full: bool
) -> tuple[pd.DataFrame, dict[int, tuple[float, int, int]]]:
    """Load daily_prices for recompute + ATH seed (incremental only).

    When total history fits inside the incremental window (currently 377
    sessions vs the 800 window), the row_number() window scan and the
    ATH-seed aggregate are pure overhead — a plain ordered select returns
    exactly the same rows and no seed is needed.
    """
    base = select(
        DailyPrice.stock_id,
        DailyPrice.trade_date,
        DailyPrice.open,
        DailyPrice.high,
        DailyPrice.low,
        DailyPrice.close,
        DailyPrice.prev_close,
        DailyPrice.volume,
        DailyPrice.traded_value_cr,
        DailyPrice.adj_factor,
    ).order_by(DailyPrice.stock_id, DailyPrice.trade_date)
    if full:
        return _read_frame_copy(conn, base), {}
    sessions = conn.execute(
        select(func.count(func.distinct(DailyPrice.trade_date)))
    ).scalar_one()
    if sessions <= INCREMENTAL_WINDOW_SESSIONS:
        return _read_frame_copy(conn, base), {}
    windowed = _windowed_prices_query(INCREMENTAL_WINDOW_SESSIONS).order_by(
        "stock_id", "trade_date"
    )
    return _read_frame_copy(conn, windowed), _ath_seed(conn, INCREMENTAL_WINDOW_SESSIONS)


def _ath_seed(conn: Connection, window_sessions: int) -> dict[int, tuple[float, int, int]]:
    """Per-stock (all-time adj high, sessions, ~weeks) over rows older than the window.

    Weeks are approximated as sessions//5 capped at 26: only the >=26-week
    eligibility threshold uses it, and written sessions sit ~790 sessions
    into the window, so the approximation cannot flip eligibility there.
    Returns {} when no stock has pre-window history (window == full history).
    """
    rn = (
        func.row_number()
        .over(partition_by=DailyPrice.stock_id, order_by=DailyPrice.trade_date.desc())
        .label("rn")
    )
    sub = select(
        DailyPrice.stock_id,
        (DailyPrice.high * DailyPrice.adj_factor).label("adj_high"),
        rn,
    ).subquery()
    rows = conn.execute(
        select(
            sub.c.stock_id,
            func.max(sub.c.adj_high),
            func.count(),
        )
        .where(sub.c.rn > window_sessions)
        .group_by(sub.c.stock_id)
    ).all()
    return {
        int(sid): (float(ath), int(cnt), min(26, int(cnt) // 5))
        for sid, ath, cnt in rows
        if ath is not None
    }


DEFAULT_DATA_SOURCES = [
    {
        "code": "NSE_EQUITY_MASTER",
        "name": "NSE Equity Master (EQUITY_L.csv)",
        "base_url": "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv",
        "classification": "A / B",
        "expected_schedule": "Weekly / Daily (Mon–Fri)",
        "terms_note": "Official NSE archive. Residential IP recommended; personal research use.",
        "personal_only": True,
    },
    {
        "code": "NSE_UDIFF_BHAVCOPY",
        "name": "NSE UDiFF CM Bhavcopy + Delivery (sec_bhavdata_full)",
        "base_url": "https://nsearchives.nseindia.com/content/cm/",
        "classification": "B",
        "expected_schedule": "Trading days ~18:30 IST",
        "terms_note": "Official EOD archive; unadjusted for splits/bonuses; no public redistribution.",
        "personal_only": True,
    },
    {
        "code": "NSE_INDICES_ARCHIVE",
        "name": "NSE Daily All-Indices Snapshot (ind_close_all)",
        "base_url": "https://nsearchives.nseindia.com/content/indices/",
        "classification": "B",
        "expected_schedule": "Trading days ~18:30 IST",
        "terms_note": "Includes OHLC, Close, Turnover, P/E, P/B, Div Yield. Public display requires MDV license.",
        "personal_only": True,
    },
    {
        "code": "NSE_CORPORATE_ACTIONS",
        "name": "NSE Corporate Actions (Splits & Bonuses)",
        "base_url": "https://www.nseindia.com/api/corporates-corporateActions",
        "classification": "B",
        "expected_schedule": "Daily (ex-date check)",
        "terms_note": "Official NSE corporate actions JSON. Used to verify split/bonus price adjustments; personal research use.",
        "personal_only": True,
    },
    {
        "code": "NIFTY_INDICES_HISTORICAL",
        "name": "Nifty Indices Historical Index Data",
        "base_url": "https://www.niftyindices.com/reports/historical-data",
        "classification": "B",
        "expected_schedule": "One-time 18M backfill + on-demand",
        "terms_note": "Official Nifty Indices OHLC history for core broad/sectoral indices. No P/E, P/B or yield; no public redistribution.",
        "personal_only": True,
    },
    {
        "code": "NSE_INDEX_CONSTITUENTS",
        "name": "Nifty Index Constituents (50/100/Mid150/Small250/500/Total750)",
        "base_url": "https://nsearchives.nseindia.com/content/indices/",
        "classification": "A",
        "expected_schedule": "On rebalance / Monthly",
        "terms_note": "Official constituent CSVs; supplies Industry labels and proxy cap tiers until AMFI upload.",
        "personal_only": True,
    },
    {
        "code": "AMFI_MCAP_LIST",
        "name": "AMFI Half-Yearly Market Cap Categorisation",
        "base_url": "https://www.amfiindia.com",
        "classification": "C",
        "expected_schedule": "Half-yearly (Jan & Jul)",
        "terms_note": "Manual .xlsx upload; official SEBI/AMFI Large/Mid/Small list.",
        "personal_only": True,
    },
    {
        "code": "ALPHADESK_BREADTH_ENGINE",
        "name": "AlphaDesk Calculated Indicators & Breadth (breadth_v1.0)",
        "base_url": "internal://alphadesk/calcs",
        "classification": "E",
        "expected_schedule": "Post-Bhavcopy daily",
        "terms_note": "Derived deterministically from NSE mainboard EQ/BE/BZ prices excluding ETFs/REITs.",
        "personal_only": False,
    },
    {
        "code": "ALPHADESK_SECTOR_ENGINE",
        "name": "AlphaDesk Sector Strength, Breadth & RRG (sector_v1.0)",
        "base_url": "internal://alphadesk/sectors",
        "classification": "E",
        "expected_schedule": "Post-Bhavcopy daily",
        "terms_note": "Derived from mapped Nifty Total Market constituents (NSE industry labels) and official NSE/Nifty index closes; open RRG approximation, not proprietary RRG®.",
        "personal_only": False,
    },
    {
        "code": "MANUAL_FINANCIALS_UPLOAD",
        "name": "Manual Quarterly Results Upload (CSV / Excel)",
        "base_url": "internal://alphadesk/manual-results",
        "classification": "C",
        "expected_schedule": "As reported (quarterly)",
        "terms_note": "User-supplied CSV/Excel of reported quarterly results (₹ crore). Optionally carries an exact filing timestamp for the post-result move.",
        "personal_only": False,
    },
    {
        "code": "YAHOO_FINANCE_QUARTERLY",
        "name": "Yahoo Finance Quarterly Statements (fallback)",
        "base_url": "https://finance.yahoo.com",
        "classification": "B",
        "expected_schedule": "Best effort / on demand (partial coverage)",
        "terms_note": "Unofficial third-party fallback for personal research only. Partial coverage, no exact filing timestamps, no redistribution.",
        "personal_only": True,
    },
    {
        "code": "ALPHADESK_FUNDAMENTALS_ENGINE",
        "name": "AlphaDesk Sector Revenue & Profit (fund_v1.0)",
        "base_url": "internal://alphadesk/fundamentals",
        "classification": "E",
        "expected_schedule": "On results import / recompute",
        "terms_note": "Derived from stored quarterly results: equal-company-weight medians, ₹ cr totals and percentile blended ranks. Informational only, not investment advice.",
        "personal_only": False,
    },
    {
        "code": "NSE_FII_DII_CASH",
        "name": "NSE FII/FPI & DII Cash Trading Activity (combined provisional)",
        "base_url": "https://www.nseindia.com/api/fiidiiTradeReact",
        "classification": "B",
        "expected_schedule": "Trading days ~18:30–20:00 IST",
        "terms_note": "Official NSE provisional cash-market buy/sell/net across NSE, BSE and MSEI. The free endpoint serves the latest session only; AlphaDesk accumulates history one session per sync (session cookies, residential IP, polite throttle).",
        "personal_only": True,
    },
    {
        "code": "UPSTOX_FII_DII",
        "name": "Upstox Market Information API — FII/DII cash (NSE only, optional)",
        "base_url": "https://api.upstox.com/v2/market",
        "classification": "B",
        "expected_schedule": "Optional — on demand when UPSTOX_ANALYTICS_TOKEN is set",
        "terms_note": "Optional personal Analytics Token from Upstox. Returns NSE cash-segment activity only (latest 30 trading days per daily request) in ₹ crore, stored as a separate NSE_CASH segment. Not active unless the token is configured.",
        "personal_only": True,
    },
    {
        "code": "NSDL_FPI_SECTOR",
        "name": "NSDL Fortnightly Sector-wise FPI Investment Data",
        "base_url": "https://www.fpi.nsdl.co.in/web/Reports/FPI_Fortnightly_Selection.aspx",
        "classification": "A",
        "expected_schedule": "Fortnightly (1st–15th & 16th–end; published with a lag)",
        "terms_note": "Official NSDL/SEBI custodian-settled FPI net investment and AUC by 23 BSE/NSDL sectors. Static HTML pages; AlphaDesk parses the 4-group table (prior/selected AUC & net investment). Separate from NSE FII cash — never add the two together.",
        "personal_only": True,
    },
    {
        "code": "MANUAL_FPI_UPLOAD",
        "name": "Manual FPI Sector Upload (CSV / Excel / saved NSDL HTML)",
        "base_url": "internal://alphadesk/manual-fpi",
        "classification": "C",
        "expected_schedule": "Fallback — as needed",
        "terms_note": "User-supplied tidy CSV/Excel (period_end, sector_name, net_equity_cr, …) or a saved NSDL fortnightly HTML page. Used when scripted NSDL download is blocked or a period must be corrected.",
        "personal_only": False,
    },
    {
        "code": "ALPHADESK_FLOWS_ENGINE",
        "name": "AlphaDesk Flow Derived Metrics (flow_v1.0)",
        "base_url": "internal://alphadesk/flows",
        "classification": "E",
        "expected_schedule": "After each flows sync / import",
        "terms_note": "Derived from stored NSDL sector flows and official Nifty sectoral index closes: equity streaks, trailing 12-fortnight cumulative net and the 4-row empirical same/next-fortnight backtest. Historical correlation, not causation or advice.",
        "personal_only": False,
    },
    {
        "code": "YAHOO_FINANCE_GLOBAL",
        "name": "Yahoo Finance Global Indices, Commodities/FX & Preliminary Index Quotes (yfinance)",
        "base_url": "https://finance.yahoo.com",
        "classification": "B",
        "expected_schedule": "Report editions — weekdays 08:30, 16:15 & 20:00 IST",
        "terms_note": "Unofficial third-party daily closes for 9 global indices and 6 commodities/FX instruments, plus preliminary Indian benchmark closes for the 16:15 IST edition when official NSE EOD is not stored yet. Daily closes only, not real-time; personal research use only.",
        "personal_only": True,
    },
    {
        "code": "NEWS_RSS_FEEDS",
        "name": "Public RSS News Feeds (RBI, SEBI, Business Standard, Mint, CNBC)",
        "base_url": "https://www.rbi.org.in/pressreleases_rss.xml",
        "classification": "B",
        "expected_schedule": "Report editions — weekdays 08:30, 16:15 & 20:00 IST",
        "terms_note": "Official and media RSS feeds. Only the headline title, link-out URL, publisher name and timestamp are stored; article text is never stored, reproduced or summarised.",
        "personal_only": True,
    },
    {
        "code": "ALPHADESK_REPORT_ENGINE",
        "name": "AlphaDesk Automated Report Engine (report_v1.0)",
        "base_url": "internal://alphadesk/reports",
        "classification": "E",
        "expected_schedule": "Weekdays 08:30 (morning), 16:15 (prelim) & 20:00 IST (final); NSE trading days only",
        "terms_note": "Deterministic assembly from stored datasets and clearly labelled external snapshots; no LLM narrative. Every missing input is listed as Pending Update or Unavailable. Personal research use only; not investment advice.",
        "personal_only": False,
    },
    {
        "code": "YAHOO_FINANCE_HISTORY",
        "name": "Yahoo Finance 20Y Daily Price History (yfinance fallback)",
        "base_url": "https://finance.yahoo.com",
        "classification": "B",
        "expected_schedule": "Weekly refresh on instabox (Sat 06:00 IST)",
        "terms_note": "Unofficial third-party daily OHLCV for the current active NSE universe. Close is split/bonus adjusted; Adj Close also adjusts for dividends. Delisted/merged/renamed symbols are missing — all studies disclose survivorship bias. Personal research only, no redistribution.",
        "personal_only": True,
    },
    {
        "code": "ALPHADESK_RESEARCH_ENGINE",
        "name": "AlphaDesk Market Data Studies (study_v1.0, DuckDB/Parquet)",
        "base_url": "internal://alphadesk/research",
        "classification": "E",
        "expected_schedule": "After each weekly archive refresh (Sat 06:00 IST on instabox)",
        "terms_note": "Deterministic rule-generated Data Points, Multibagger/Comeback studies and equal-weight thematic baskets computed over the local ZSTD Parquet archive. Survivorship-biased, no transaction costs, not investment advice.",
        "personal_only": False,
    },
    {
        "code": "ALPHADESK_OPS",
        "name": "AlphaDesk Personal Ops (ops_v1.0 — health alerts & backups)",
        "base_url": "internal://alphadesk/ops",
        "classification": "E",
        "expected_schedule": "Daily after the evening sync + weekly backup (Sat 06:00 IST on instabox)",
        "terms_note": "Internal operations: health-check digests delivered to the owner's Telegram, and portable gzipped JSONL backups of the AlphaDesk database stored on the runner (instabox box or Mac). No external data is collected.",
        "personal_only": False,
    },
    {
        "code": "UPSTOX_MARKET_QUOTES",
        "name": "Upstox Market Quote v3 — NSE Mainboard Full Quotes (intraday breadth input)",
        "base_url": "https://api.upstox.com/v3/market-quote/quotes",
        "classification": "B",
        "expected_schedule": "Trading days every 5 minutes 09:15–15:30 IST (scheduled on instabox; 500 keys per request)",
        "terms_note": "Read-only full-market quote snapshots fetched with the owner's Upstox Analytics Token (personal use only). Up to 500 instrument keys per request, ~6 requests per sample; only aggregate breadth counters are stored — no per-stock ticks, depth or order data. Respect Upstox API rate limits and terms; revoke the token to stop access.",
        "personal_only": True,
    },
    {
        "code": "NSE_ANNOUNCEMENTS",
        "name": "NSE Corporate Announcements — Con-Call Schedules, Transcripts, Presentations & Recordings",
        "base_url": "https://www.nseindia.com/api/corporate-announcements",
        "classification": "B",
        "expected_schedule": "Daily (results season: several times a day)",
        "terms_note": "SEBI LODR Regulation 30 filings via NSE's public announcements JSON; attachment PDFs on nsearchives. NSE terms restrict automated collection/redistribution — personal research use only, polite throttle, residential IP recommended. Transcript summaries are generated by the owner's configured LLM (Gemini/Groq/OpenAI-compatible) from the downloaded transcript text; older rows retain extractive keyword summaries.",
        "code": "NSE_BULK_BLOCK_DEALS",
        "name": "NSE Bulk & Block Deal Disclosures",
        "base_url": "https://www.nseindia.com/report-detail/display-bulk-and-block-deals",
        "classification": "B",
        "expected_schedule": "Trading days after close (historical CSV range download)",
        "terms_note": "Official NSE client-level bulk (>0.5% equity) and block deal disclosures. % of equity is not published and is never estimated. Residential IP recommended; personal research use.",
        "personal_only": True,
    },
    {
        "code": "SCREENER_SHAREHOLDING",
        "name": "Screener.in Quarterly Shareholding Pattern (aggregated filings)",
        "base_url": "https://www.screener.in/company",
        "classification": "B",
        "expected_schedule": "Quarterly, after results season (resumable sync)",
        "terms_note": "Third-party aggregation of exchange shareholding filings: promoter/FII/DII/government/public %. No MF split and no promoter pledge — those stay blank. Personal research only, polite rate limit, no redistribution.",
        "personal_only": True,
    },
    {
        "code": "ALPHADESK_INTRADAY_ENGINE",
        "name": "AlphaDesk Intraday Breadth (intraday_v1.0)",
        "base_url": "internal://alphadesk/intraday",
        "classification": "E",
        "expected_schedule": "Per stored sample (scheduled on instabox: trading days every 5 min, 09:15–15:30 IST)",
        "terms_note": "Aggregate intraday breadth computed from stored Upstox quote snapshots: advance/decline/unchanged counts, near day high/low by range position, average range position and average change. One aggregate row per 5-minute slot; not investment advice.",
        "personal_only": False,
    },
]


def seed_reference_tables(conn: Connection) -> dict[str, int]:
    """Seed data_sources registry and official NSE 2025–2027 trading calendar."""
    ds_count = upsert_rows(
        conn,
        DataSource.__table__,
        DEFAULT_DATA_SOURCES,
        conflict_cols=["code"],
    )
    cal_count = seed_calendar(conn)
    return {"data_sources": ds_count, "calendar_days": cal_count}


def _get_source_id(conn: Connection, code: str) -> int | None:
    return conn.execute(select(DataSource.source_id).where(DataSource.code == code)).scalar_one_or_none()


def _log_run_start(conn: Connection, source_id: int | None, job_name: str, target_date: date | None) -> int:
    res = conn.execute(
        IngestionRun.__table__.insert().values(
            source_id=source_id,
            job_name=job_name,
            target_date=target_date,
            started_at=now_ist(),
            status="RUNNING",
            rows_in=0,
            rows_upserted=0,
            rows_rejected=0,
        )
    )
    return int(res.inserted_primary_key[0])


def _log_run_end(
    conn: Connection,
    run_id: int,
    t0: float,
    status: str,
    rows_in: int = 0,
    rows_upserted: int = 0,
    rows_rejected: int = 0,
    error_message: str | None = None,
) -> None:
    # Driver errors can embed the entire failing SQL statement and bind parameters
    # (megabytes). Keep the audit message useful but bounded so one failure cannot
    # bloat the table or the Data Health page.
    if error_message is not None and len(error_message) > 4000:
        error_message = error_message[:4000] + f" … [truncated; full message was {len(error_message):,} chars]"
    conn.execute(
        IngestionRun.__table__.update()
        .where(IngestionRun.run_id == run_id)
        .values(
            finished_at=now_ist(),
            status=status,
            rows_in=rows_in,
            rows_upserted=rows_upserted,
            rows_rejected=rows_rejected,
            duration_ms=int((time.monotonic() - t0) * 1000),
            error_message=error_message,
        )
    )


def _update_freshness(
    conn: Connection,
    dataset_key: str,
    display_name: str,
    source_id: int | None,
    status: str,
    expected_cadence: str,
    latest_data_date: date | None = None,
    row_count: int = 0,
    warning_count: int = 0,
    details: dict[str, Any] | None = None,
    succeeded: bool = False,
) -> None:
    existing = conn.execute(
        select(
            DatasetFreshness.last_success_at,
            DatasetFreshness.latest_data_date,
            DatasetFreshness.row_count,
        ).where(DatasetFreshness.dataset_key == dataset_key)
    ).one_or_none()

    last_ok = now_ist() if succeeded else (existing.last_success_at if existing else None)
    eff_date = latest_data_date if latest_data_date is not None else (existing.latest_data_date if existing else None)
    eff_count = row_count if (row_count > 0 or succeeded) else (existing.row_count if existing else 0)

    upsert_rows(
        conn,
        DatasetFreshness.__table__,
        [
            {
                "dataset_key": dataset_key,
                "display_name": display_name,
                "source_id": source_id,
                "status": status,
                "latest_data_date": eff_date,
                "last_success_at": last_ok,
                "expected_cadence": expected_cadence,
                "row_count": eff_count,
                "warning_count": warning_count,
                "details_json": details or {},
            }
        ],
        conflict_cols=["dataset_key"],
    )


def _make_client(settings: Settings) -> PoliteHttpClient:
    return PoliteHttpClient(
        raw_dir=settings.raw_dir,
        timeout_s=settings.http_timeout_s,
        max_retries=settings.http_max_retries,
        polite_delay_s=settings.polite_delay_s,
    )


def run_seed_master(engine: Engine, settings: Settings, refresh: bool = False) -> None:
    client = _make_client(settings)
    today = now_ist().date()

    with engine.begin() as conn:
        seed_reference_tables(conn)
        src_eq = _get_source_id(conn, "NSE_EQUITY_MASTER")
        src_const = _get_source_id(conn, "NSE_INDEX_CONSTITUENTS")

    # 1. EQUITY_L.csv
    t0 = time.monotonic()
    with engine.begin() as conn:
        run_id = _log_run_start(conn, src_eq, "sync_equity_master", today)
    try:
        with engine.begin() as conn:
            res = sync_equity_master(conn, client, today, refresh=refresh)
            total_stocks = int(conn.execute(select(func.count()).select_from(Stock)).scalar_one())
            _log_run_end(conn, run_id, t0, "SUCCESS", res["rows_in"], res["rows_upserted"])
            _update_freshness(
                conn,
                "equity_master",
                "NSE Equity Master (EQUITY_L)",
                src_eq,
                "Current",
                "Weekly / Daily",
                latest_data_date=today,
                row_count=total_stocks,
                succeeded=True,
            )
    except Exception as exc:
        logger.exception("sync_equity_master failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
            _update_freshness(
                conn,
                "equity_master",
                "NSE Equity Master (EQUITY_L)",
                src_eq,
                "Update Failed",
                "Weekly / Daily",
                details={"error": str(exc)},
            )
        raise

    # 2. Index constituents + sector labels + proxy cap tiers
    t0 = time.monotonic()
    with engine.begin() as conn:
        run_id = _log_run_start(conn, src_const, "sync_index_constituents", today)
    try:
        with engine.begin() as conn:
            res = sync_index_constituents(conn, client, today, refresh=refresh)
            _log_run_end(conn, run_id, t0, "SUCCESS", res["rows_in"], res["rows_upserted"])
            _update_freshness(
                conn,
                "index_constituents",
                "Nifty Index Constituents & Sectors",
                src_const,
                "Current",
                "Monthly / On rebalance",
                latest_data_date=today,
                row_count=res["rows_upserted"],
                details={"cap_proxy_note": "NSE index tiers used until official AMFI .xlsx is imported"},
                succeeded=True,
            )
    except Exception as exc:
        logger.exception("sync_index_constituents failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
            _update_freshness(
                conn,
                "index_constituents",
                "Nifty Index Constituents & Sectors",
                src_const,
                "Update Failed",
                "Monthly / On rebalance",
                details={"error": str(exc)},
            )


def run_sync_corporate_actions(
    engine: Engine,
    settings: Settings,
    start: date,
    end: date,
    client: PoliteHttpClient | None = None,
) -> dict[str, Any]:
    """Sync NSE splits/bonuses for [start, end], log the job, and update freshness."""
    client = client or _make_client(settings)
    with engine.begin() as conn:
        src = _get_source_id(conn, "NSE_CORPORATE_ACTIONS")
        run_id = _log_run_start(conn, src, "sync_corporate_actions", end)
    t0 = time.monotonic()
    try:
        with engine.begin() as conn:
            res = sync_corporate_actions(conn, client, start, end, source_id=src)
            total_verified = int(
                conn.execute(
                    select(func.count()).select_from(CorporateAction).where(CorporateAction.verified.is_(True))
                ).scalar_one()
            )
            unresolved = int(
                conn.execute(
                    select(func.count()).select_from(CorporateAction).where(CorporateAction.verified.is_(False))
                ).scalar_one()
            )
            _log_run_end(
                conn,
                run_id,
                t0,
                "SUCCESS",
                rows_in=res["rows_in"],
                rows_upserted=res["rows_upserted"],
                error_message=(
                    f"{res['unmatched']} actions not matched to stock master" if res["unmatched"] else None
                ),
            )
            _update_freshness(
                conn,
                "corporate_actions",
                "NSE Corporate Actions (Splits & Bonuses)",
                src,
                "Current",
                "Daily (ex-date check)",
                latest_data_date=res["latest_ex_date"],
                row_count=total_verified,
                warning_count=unresolved,
                details={
                    "window": [start.isoformat(), end.isoformat()],
                    "splits_checked": res["splits"],
                    "bonuses_checked": res["bonuses"],
                    "other_actions_ignored": res["other_actions"],
                    "unmatched": res["unmatched"],
                    "anomalies_cleared": res["anomalies_cleared"],
                },
                succeeded=True,
            )
        return res
    except Exception as exc:  # noqa: BLE001 - keep price ingestion alive; surface failure in Data Health
        logger.exception("sync_corporate_actions failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
            _update_freshness(
                conn,
                "corporate_actions",
                "NSE Corporate Actions (Splits & Bonuses)",
                src,
                "Update Failed",
                "Daily (ex-date check)",
                details={"error": str(exc), "window": [start.isoformat(), end.isoformat()]},
            )
        return {
            "rows_in": 0,
            "rows_upserted": 0,
            "splits": 0,
            "bonuses": 0,
            "unmatched": 0,
            "other_actions": 0,
            "anomalies_cleared": 0,
            "latest_ex_date": None,
            "error": str(exc),
        }


def run_sync_index_history(
    engine: Engine,
    settings: Settings,
    start: date,
    end: date,
) -> dict[str, Any]:
    """Backfill official Nifty Indices OHLC history for the trailing window."""
    with engine.begin() as conn:
        src = _get_source_id(conn, "NIFTY_INDICES_HISTORICAL")
        run_id = _log_run_start(conn, src, "backfill_index_history", end)
    t0 = time.monotonic()
    try:
        with engine.begin() as conn:
            res = sync_index_history(conn, settings.raw_dir, start, end, source_id=src)
            # Track the Nifty Indices historical series itself, not rows that the daily
            # NSE ind_close_all snapshot adds to index_daily for the most recent sessions.
            latest_hist_dt = conn.execute(
                select(func.max(IndexDaily.trade_date)).where(IndexDaily.source_id == src)
            ).scalar_one_or_none()
            hist_cnt = int(
                conn.execute(
                    select(func.count()).select_from(IndexDaily).where(IndexDaily.source_id == src)
                ).scalar_one()
            )
            n_ok = len(res["indices_ok"])
            n_fail = len(res["indices_failed"])
            status = "SUCCESS" if n_fail == 0 else ("PARTIAL" if n_ok else "FAILED")
            _log_run_end(
                conn,
                run_id,
                t0,
                status,
                rows_in=res["rows_in"],
                rows_upserted=res["rows_upserted"],
                error_message=(
                    f"{n_fail} index histories unavailable: {', '.join(list(res['indices_failed'])[:8])}"
                    if n_fail
                    else None
                ),
            )
            _update_freshness(
                conn,
                "index_history",
                "Nifty Indices Historical Index Data",
                src,
                "Historical",
                "One-time 18M backfill + on-demand",
                latest_data_date=latest_hist_dt or end,
                row_count=hist_cnt,
                warning_count=n_fail,
                details={
                    "window": [start.isoformat(), end.isoformat()],
                    "indices_ok": n_ok,
                    "indices_failed": res["indices_failed"],
                    "note": "OHLC only; P/E, P/B and yield come from the daily NSE ind_close_all snapshot",
                },
                succeeded=n_ok > 0,
            )
        return res
    except Exception as exc:  # noqa: BLE001
        logger.exception("backfill_index_history failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
            _update_freshness(
                conn,
                "index_history",
                "Nifty Indices Historical Index Data",
                src,
                "Update Failed",
                "One-time 18M backfill + on-demand",
                details={"error": str(exc), "window": [start.isoformat(), end.isoformat()]},
            )
        return {"rows_in": 0, "rows_upserted": 0, "indices_ok": [], "indices_failed": {"*": str(exc)}}


def run_backfill_index_valuations(
    engine: Engine,
    settings: Settings,
    start: date,
    end: date,
) -> dict[str, Any]:
    """Backfill weekly index valuation samples (P/E, P/B, yield) from the NSE archive.

    Stores rows in ``index_valuation_history`` only (never touches ``index_daily``).
    """
    with engine.begin() as conn:
        src = _get_source_id(conn, "NSE_INDICES_ARCHIVE")
        run_id = _log_run_start(conn, src, "backfill_index_valuations", end)
    t0 = time.monotonic()
    try:
        with engine.begin() as conn:
            client = _make_client(settings)
            res = backfill_index_valuations(conn, client, start, end, source_id=src)
            total_cnt = int(
                conn.execute(
                    select(func.count())
                    .select_from(IndexValuationHistory)
                    .where(IndexValuationHistory.source_id == src)
                ).scalar_one()
            )
            latest_dt = conn.execute(
                select(func.max(IndexValuationHistory.trade_date)).where(
                    IndexValuationHistory.source_id == src
                )
            ).scalar_one_or_none()
            missing = res["weeks_missing"]
            ok = bool(res["weeks_ok"])
            _log_run_end(
                conn,
                run_id,
                t0,
                "SUCCESS" if ok and not missing else ("PARTIAL" if ok else "FAILED"),
                rows_in=res["rows_in"],
                rows_upserted=res["rows_upserted"],
                error_message=(
                    f"{len(missing)} week(s) had no archive file (e.g. {', '.join(missing[:5])})"
                    if missing
                    else None
                ),
            )
            _update_freshness(
                conn,
                "index_valuations",
                "NSE Index Valuation History (weekly archive)",
                src,
                "Historical" if ok else "Update Failed",
                "Weekly samples, one-time 7Y backfill",
                latest_data_date=latest_dt,
                row_count=total_cnt,
                warning_count=len(missing),
                details={
                    "window": [start.isoformat(), end.isoformat()],
                    "weeks_requested": res["weeks_requested"],
                    "weeks_ok": res["weeks_ok"],
                    "weeks_missing": len(missing),
                    "history_start": res["history_start"],
                    "history_end": res["history_end"],
                    "sample_dates": res["sample_dates"],
                    "note": "Weekly NSE ind_close_all archive samples; used for 7-year P/E percentile bands (index_val_v1.0)",
                },
                succeeded=ok,
            )
        return res
    except Exception as exc:  # noqa: BLE001
        logger.exception("backfill_index_valuations failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
            _update_freshness(
                conn,
                "index_valuations",
                "NSE Index Valuation History (weekly archive)",
                src,
                "Update Failed",
                "Weekly samples, one-time 7Y backfill",
                details={"error": str(exc), "window": [start.isoformat(), end.isoformat()]},
            )
        return {"rows_in": 0, "rows_upserted": 0, "weeks_ok": 0, "error": str(exc)}


def ingest_single_trading_day(
    engine: Engine,
    settings: Settings,
    target: date,
    client: PoliteHttpClient | None = None,
    skip_if_present: bool = False,
    sync_actions: bool = True,
    fetch_index_snapshot: bool = True,
) -> str:
    """Ingest UDiFF Bhavcopy + delivery, optional corporate actions and index snapshot for one date.

    Returns one of: SUCCESS | ALREADY_PRESENT | SKIPPED_HOLIDAY | NOT_FOUND | FAILED.
    A HTTP 404 on a past weekday is reported as NOT_FOUND (missing archive) and never mutates
    the trading calendar.
    """
    client = client or _make_client(settings)

    is_closed, desc = is_nse_holiday_or_weekend(target)
    is_muhurat = bool(desc and "Muhurat" in desc)

    with engine.begin() as conn:
        src_bhav = _get_source_id(conn, "NSE_UDIFF_BHAVCOPY")
        src_idx = _get_source_id(conn, "NSE_INDICES_ARCHIVE")
        if is_closed:
            run_id = _log_run_start(conn, src_bhav, "ingest_daily_eod", target)
            _log_run_end(conn, run_id, time.monotonic(), "SKIPPED_HOLIDAY", error_message=desc)
            return "SKIPPED_HOLIDAY"
        if skip_if_present:
            cnt = int(
                conn.execute(
                    select(func.count()).select_from(DailyPrice).where(DailyPrice.trade_date == target)
                ).scalar_one()
            )
            idx_cnt = 0
            if fetch_index_snapshot:
                idx_cnt = int(
                    conn.execute(
                        select(func.count()).select_from(IndexDaily).where(IndexDaily.trade_date == target)
                    ).scalar_one()
                )
            if cnt >= 1500 and (not fetch_index_snapshot or idx_cnt >= 50):
                return "ALREADY_PRESENT"

    t0 = time.monotonic()
    with engine.begin() as conn:
        run_id = _log_run_start(conn, src_bhav, "ingest_bhavcopy", target)

    try:
        with engine.begin() as conn:
            price_rows, rejected = fetch_and_merge_daily_bhavcopy(
                conn,
                client,
                target,
                source_id=src_bhav,
                allowed_series=settings.breadth.mainboard_series,
                is_muhurat=is_muhurat,
            )
            upserted = upsert_rows(
                conn,
                DailyPrice.__table__,
                price_rows,
                conflict_cols=["stock_id", "trade_date"],
            )
            anomalies = detect_price_jump_anomalies(
                conn, target, threshold_pct=settings.breadth.jump_anomaly_pct
            )
            _log_run_end(
                conn,
                run_id,
                t0,
                "SUCCESS",
                rows_in=len(price_rows) + rejected,
                rows_upserted=upserted,
                rows_rejected=rejected,
                error_message=f"{len(anomalies)} jump anomalies flagged" if anomalies else None,
            )
    except SourceNotFoundError:
        with engine.begin() as conn:
            _log_run_end(
                conn,
                run_id,
                t0,
                "MISSING_SOURCE",
                error_message="Bhavcopy HTTP 404 — holiday or archive not published; calendar NOT modified",
            )
        return "NOT_FOUND"
    except SourceBlockedError as exc:
        logger.error("NSE blocked request for %s: %s", target, exc)
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
            _update_freshness(
                conn,
                "daily_prices",
                "NSE Daily Stock Prices (Bhavcopy)",
                src_bhav,
                "Update Failed",
                "Trading days ~18:30 IST",
                details={"error": str(exc)},
            )
        raise
    except Exception as exc:
        logger.exception("Bhavcopy ingestion failed for %s", target)
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
        return "FAILED"

    # Corporate actions (splits/bonuses) for a small window around the target (daily mode)
    if sync_actions:
        run_sync_corporate_actions(
            engine, settings, max(target - timedelta(days=7), date(2025, 1, 1)), target, client=client
        )

    # Fetch all-index snapshot for the same session (only if requested; historical dates use Nifty API)
    if fetch_index_snapshot:
        t1 = time.monotonic()
        with engine.begin() as conn:
            idx_run = _log_run_start(conn, src_idx, "ingest_indices", target)
        try:
            with engine.begin() as conn:
                r_in, r_up = sync_daily_indices(conn, client, target, source_id=src_idx)
                _log_run_end(conn, idx_run, t1, "SUCCESS", rows_in=r_in, rows_upserted=r_up)
        except SourceNotFoundError:
            with engine.begin() as conn:
                _log_run_end(
                    conn,
                    idx_run,
                    t1,
                    "MISSING_SOURCE",
                    error_message="Index snapshot 404 — historical dates use Nifty Indices API backfill",
                )
        except Exception as exc:
            logger.warning("Index close failed for %s: %s", target, exc)
            with engine.begin() as conn:
                _log_run_end(conn, idx_run, t1, "FAILED", error_message=str(exc))

    return "SUCCESS"


def recompute_sector_intelligence(
    engine: Engine,
    settings: Settings,
    full: bool = False,
    write_sessions: int = INCREMENTAL_MIN_WRITE_SESSIONS,
    write_from: date | None = None,
    shared_prices: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """Compute Sector Overview metrics, Sectoral Shift ranks and RRG approximations.

    Writes:
    - ``sector_metrics_daily`` (22 stock sectors × 5 benchmarks × daily/weekly)
    - ``index_rrg_daily`` (18 official sectoral + 14 broad indices × 5 benchmarks × daily/weekly)
    - ``sectors.linked_index_id`` for sectors with an exact tracked Nifty sectoral index
    - ``dataset_freshness`` row ``sector_metrics``

    All inputs are already-stored ``daily_prices`` / ``index_daily`` / reference rows; no network.
    """
    cfg = settings.sector
    t0 = time.monotonic()
    with engine.begin() as conn:
        src_sector = _get_source_id(conn, "ALPHADESK_SECTOR_ENGINE")
        if src_sector is None:
            seed_reference_tables(conn)
            src_sector = _get_source_id(conn, "ALPHADESK_SECTOR_ENGINE")
        run_id = _log_run_start(conn, src_sector, "recompute_sectors", None)

    try:
        with engine.connect() as conn:
            indices_df = pd.read_sql(
                select(
                    IndexMaster.index_id,
                    IndexMaster.symbol,
                    IndexMaster.name,
                    IndexMaster.category,
                ),
                conn,
            )
            sector_meta = pd.read_sql(
                select(Sector.sector_id, Sector.code, Sector.name),
                conn,
            )
            members_df = pd.read_sql(
                select(Stock.stock_id, Stock.sector_id, Stock.symbol).where(
                    Stock.is_active.is_(True),
                    Stock.sector_id.is_not(None),
                    Stock.series.in_(settings.breadth.mainboard_series),
                    Stock.is_etf_or_reit.is_(False),
                ),
                conn,
            )
            _t = time.monotonic()
            if shared_prices is not None and not full:
                # Frame shared from the indicators recompute (same window);
                # restrict to mapped members so the calendar matches a
                # standalone sector run.
                member_ids = set(members_df["stock_id"].astype(int).tolist())
                prices_df = shared_prices[shared_prices["stock_id"].isin(member_ids)][
                    ["stock_id", "trade_date", "adj_close"]
                ].copy()
            elif full:
                prices_df = pd.read_sql(
                    select(
                        DailyPrice.stock_id,
                        DailyPrice.trade_date,
                        (DailyPrice.close * DailyPrice.adj_factor).label("adj_close"),
                    )
                    .join(Stock, Stock.stock_id == DailyPrice.stock_id)
                    .where(
                        Stock.is_active.is_(True),
                        Stock.sector_id.is_not(None),
                        Stock.series.in_(settings.breadth.mainboard_series),
                        Stock.is_etf_or_reit.is_(False),
                    ),
                    conn,
                )
            else:
                _wq = _windowed_prices_query(INCREMENTAL_WINDOW_SESSIONS).subquery()
                prices_df = pd.read_sql(
                    select(
                        _wq.c.stock_id,
                        _wq.c.trade_date,
                        (_wq.c.close * _wq.c.adj_factor).label("adj_close"),
                    )
                    .join(Stock, Stock.stock_id == _wq.c.stock_id)
                    .where(
                        Stock.is_active.is_(True),
                        Stock.sector_id.is_not(None),
                        Stock.series.in_(settings.breadth.mainboard_series),
                        Stock.is_etf_or_reit.is_(False),
                    ),
                    conn,
                )
            _phase_log("sectors load_prices", _t, len(prices_df))
            anomalies = conn.execute(
                select(CorporateAction.stock_id, CorporateAction.ex_date).where(
                    CorporateAction.action_type == "ANOMALY_REVIEW",
                    CorporateAction.verified.is_(False),
                )
            ).all()
            unmapped_active = int(
                conn.execute(
                    select(func.count())
                    .select_from(Stock)
                    .where(
                        Stock.is_active.is_(True),
                        Stock.sector_id.is_(None),
                        Stock.series.in_(settings.breadth.mainboard_series),
                        Stock.is_etf_or_reit.is_(False),
                    )
                ).scalar_one()
            )
            total_active = int(
                conn.execute(
                    select(func.count())
                    .select_from(Stock)
                    .where(
                        Stock.is_active.is_(True),
                        Stock.series.in_(settings.breadth.mainboard_series),
                        Stock.is_etf_or_reit.is_(False),
                    )
                ).scalar_one()
            )

            symbol_to_id = {str(r.symbol): int(r.index_id) for r in indices_df.itertuples(index=False)}
            id_to_symbol = {v: k for k, v in symbol_to_id.items()}
            bench_ids = [symbol_to_id[s] for s in cfg.benchmarks if s in symbol_to_id]
            rrg_entity_ids = [
                int(r.index_id)
                for r in indices_df.itertuples(index=False)
                if str(r.category) in ("SECTORAL", "BROAD") and str(r.symbol) != "INDIA_VIX"
            ]
            needed_ids = sorted(set(bench_ids + rrg_entity_ids)) or [-1]
            _hist_q = select(IndexDaily.index_id, IndexDaily.trade_date, IndexDaily.close).where(
                IndexDaily.index_id.in_(needed_ids)
            )
            if not full:
                # 800-session stock window + ~2y index warm-up for RRG EMA seeding.
                _latest_px = conn.execute(select(func.max(DailyPrice.trade_date))).scalar_one_or_none()
                if _latest_px is not None:
                    _hist_q = _hist_q.where(
                        IndexDaily.trade_date >= _latest_px - timedelta(days=1700)
                    )
            hist_df = pd.read_sql(_hist_q, conn)

        bench_series_by_symbol: dict[str, pd.Series] = {}
        series_by_index: dict[int, pd.Series] = {}
        if not hist_df.empty:
            hist_df["trade_date"] = pd.to_datetime(hist_df["trade_date"]).dt.normalize()
            hist_df["close"] = pd.to_numeric(hist_df["close"], errors="coerce")
            hist_df = hist_df.dropna(subset=["close"])
            for idx_id, g in hist_df.groupby("index_id", sort=False):
                s = (
                    g.sort_values("trade_date")
                    .drop_duplicates("trade_date", keep="last")
                    .set_index("trade_date")["close"]
                    .astype("float64")
                )
                series_by_index[int(idx_id)] = s
                sym = id_to_symbol.get(int(idx_id))
                if sym is not None:
                    bench_series_by_symbol[sym] = s

        calendar: list[pd.Timestamp] = []
        if not prices_df.empty and not members_df.empty:
            prices_df["trade_date"] = pd.to_datetime(prices_df["trade_date"]).dt.normalize()
            price_dates = sorted(prices_df["trade_date"].unique())
            ref_sym = "NIFTY_500" if "NIFTY_500" in bench_series_by_symbol else next(
                (s for s in cfg.benchmarks if s in bench_series_by_symbol), None
            )
            if ref_sym is not None:
                ref_dates = set(bench_series_by_symbol[ref_sym].index)
                calendar = [pd.Timestamp(d) for d in price_dates if pd.Timestamp(d) in ref_dates]

        if prices_df.empty or members_df.empty or not calendar:
            with engine.begin() as conn:
                _log_run_end(
                    conn,
                    run_id,
                    t0,
                    "PARTIAL",
                    rows_in=int(len(prices_df)),
                    error_message="No mapped active stock prices or benchmark calendar available",
                )
            return {
                "sector_rows": 0,
                "index_rrg_rows": 0,
                "latest_date": None,
                "unmapped_active": unmapped_active,
                "error": "no mapped active stock prices or benchmark calendar",
            }

        excluded = {(int(r[0]), r[1]) for r in anomalies}
        composites = compute_sector_composites(
            prices_df,
            members_df,
            calendar,
            excluded_stock_dates=excluded,
            ret_4w_sessions=cfg.ret_4w_sessions,
        )

        # Incremental write window: only the last ``write_sessions`` calendar
        # sessions are upserted (plus rank-change buffer rows computed but
        # not written). Full mode writes everything, as before.
        if full:
            write_start = calendar[0].date()
            rank_buffer_start = write_start
        else:
            _ws_idx = max(0, len(calendar) - max(1, write_sessions))
            write_start = write_from or calendar[_ws_idx].date()
            rank_buffer_start = calendar[max(0, _ws_idx - 20)].date()
            # Composite closes are chained from 100 at the calendar start, so a
            # windowed calendar rescales each sector's level by a constant.
            # RS-Ratio/Momentum are scale-invariant, but the stored ``rs``
            # level is not: rescale composites to the full-history level using
            # a stored RS anchor ~100 sessions before the write window.
            _anchor = calendar[max(0, _ws_idx - 100)].date()
            _anchor_bench_sym = next((b for b in cfg.benchmarks if b in bench_series_by_symbol), None)
            if _anchor_bench_sym is not None and bench_series_by_symbol[_anchor_bench_sym].index.min() <= pd.Timestamp(_anchor):
                _bench_close_anchor = bench_series_by_symbol[_anchor_bench_sym].get(pd.Timestamp(_anchor))
                if _bench_close_anchor:
                    with engine.connect() as _conn:
                        _stored = _conn.execute(
                            select(SectorMetricsDaily.sector_id, SectorMetricsDaily.rs).where(
                                SectorMetricsDaily.trade_date == _anchor,
                                SectorMetricsDaily.timeframe == "daily",
                                SectorMetricsDaily.benchmark_index_id == symbol_to_id[_anchor_bench_sym],
                                SectorMetricsDaily.rs.is_not(None),
                            )
                        ).all()
                    _comp_anchor = composites[pd.to_datetime(composites["trade_date"]) == pd.Timestamp(_anchor)]
                    _comp_close = {
                        int(r.sector_id): float(r.close) for r in _comp_anchor.itertuples(index=False)
                    }
                    _scales = {
                        int(sid): (float(rs) * float(_bench_close_anchor) / 100.0) / _comp_close[int(sid)]
                        for sid, rs in _stored
                        if int(sid) in _comp_close and _comp_close[int(sid)] > 0
                    }
                    if _scales:
                        composites["close"] = composites["close"] * composites["sector_id"].map(_scales).fillna(1.0)
                        print(
                            f"  [recompute] sectors composite rescaled for {len(_scales)} sectors "
                            f"(anchor {_anchor})",
                            flush=True,
                        )
        print(
            f"  [recompute] sectors mode={'full' if full else 'incremental'} "
            f"calendar_sessions={len(calendar)} write_from={write_start}",
            flush=True,
        )

        # Batched RRG: one matrix computation per (benchmark, timeframe) for
        # all sectors, filtered to the write/rank-buffer window before any
        # row materialisation (was 22x5x2 series computations + iterrows over
        # the full calendar).
        comp_close_mat = composites.pivot_table(
            index="trade_date", columns="sector_id", values="close", aggfunc="last"
        )
        comp_close_mat.index = pd.to_datetime(comp_close_mat.index).normalize()
        comp_fields = composites.set_index(["sector_id", "trade_date"])[
            [
                "ret_1d", "ret_4w", "pct_above_50dma", "advances", "declines",
                "unchanged", "eligible_50dma", "members", "strongest_symbol",
                "strongest_ret_1d",
            ]
        ]
        metric_frames: list[pd.DataFrame] = []
        for bench_symbol in cfg.benchmarks:
            bench_series = bench_series_by_symbol.get(bench_symbol)
            bench_id = symbol_to_id.get(bench_symbol)
            if bench_series is None or bench_id is None or len(bench_series) < 2:
                continue
            for tf in TIMEFRAMES:
                rrg = compute_rrg_batch(comp_close_mat, bench_series, tf)
                if rrg.empty:
                    continue
                if tf == "daily":
                    rrg = rrg[rrg["trade_date"] >= rank_buffer_start]
                else:
                    rrg = rrg[rrg["trade_date"] >= write_start - timedelta(days=7)]
                if rrg.empty:
                    continue
                rrg = rrg.rename(columns={"entity_id": "sector_id"})
                rrg["benchmark_index_id"] = int(bench_id)
                rrg["timeframe"] = tf
                rrg = rrg.join(comp_fields, on=["sector_id", "trade_date"])
                rrg["formula_version"] = cfg.formula_version
                metric_frames.append(rrg)
        metric_rows: list[dict[str, Any]] = (
            pd.concat(metric_frames, ignore_index=True).to_dict(orient="records")
            if metric_frames
            else []
        )

        int_cols = (
            "sector_id",
            "benchmark_index_id",
            "rank_pos",
            "rank_change_15d",
            "advances",
            "declines",
            "unchanged",
            "eligible_50dma",
            "members",
        )
        float_cols = (
            "rs",
            "rs_ratio",
            "rs_momentum",
            "ret_1d",
            "ret_4w",
            "pct_above_50dma",
            "strongest_ret_1d",
        )
        sector_records: list[dict[str, Any]] = []
        if metric_rows:
            metrics_df = add_rank_positions_and_shift(
                pd.DataFrame(metric_rows), rank_change_sessions=cfg.rank_change_sessions
            )
            if not full:
                _keep = (
                    ((metrics_df["timeframe"] == "daily") & (metrics_df["trade_date"] >= write_start))
                    | (
                        (metrics_df["timeframe"] == "weekly")
                        & (metrics_df["trade_date"] >= write_start - timedelta(days=7))
                    )
                )
                metrics_df = metrics_df[_keep]
            sector_records = [
                to_db_record(rec, int_cols=int_cols, float_cols=float_cols)
                for rec in metrics_df.to_dict(orient="records")
            ]

        calendar_set = pd.DatetimeIndex(calendar)
        # Restrict index series to the same trading calendar as the stock composites before
        # computing RRG. Otherwise, when index history runs a session ahead of Bhavcopy prices,
        # weekly resampling picks that later session as the week anchor and the filter below then
        # drops the whole partial week, making weekly index RRG lag a week behind sector weekly.
        bench_cal_by_symbol = {
            sym: s[s.index.isin(calendar_set)] for sym, s in bench_series_by_symbol.items()
        }
        # Batched index RRG, same pattern as sector metrics above.
        index_close_mat = pd.DataFrame(
            {
                idx_id: series_by_index[idx_id]
                for idx_id in rrg_entity_ids
                if idx_id in series_by_index and len(series_by_index[idx_id]) >= 2
            }
        ).reindex(calendar_set)
        index_frames: list[pd.DataFrame] = []
        if not index_close_mat.empty:
            for bench_symbol in cfg.benchmarks:
                bench_series = bench_cal_by_symbol.get(bench_symbol)
                bench_id = symbol_to_id.get(bench_symbol)
                if bench_series is None or bench_id is None or len(bench_series) < 2:
                    continue
                for tf in TIMEFRAMES:
                    rrg = compute_rrg_batch(index_close_mat, bench_series, tf)
                    if rrg.empty:
                        continue
                    if not full:
                        rrg = rrg[rrg["trade_date"] >= write_start - timedelta(days=7)]
                    if rrg.empty:
                        continue
                    rrg = rrg.rename(columns={"entity_id": "index_id"})
                    rrg["benchmark_index_id"] = int(bench_id)
                    rrg["timeframe"] = tf
                    rrg["formula_version"] = cfg.formula_version
                    index_frames.append(rrg)
        index_records: list[dict[str, Any]] = (
            pd.concat(index_frames, ignore_index=True).to_dict(orient="records")
            if index_frames
            else []
        )

        idx_int_cols = ("index_id", "benchmark_index_id")
        idx_float_cols = ("rs", "rs_ratio", "rs_momentum")
        index_records = [
            to_db_record(rec, int_cols=idx_int_cols, float_cols=idx_float_cols)
            for rec in index_records
        ]

        members_by_sector = (
            composites.groupby("sector_id")["members"].first().astype(int).to_dict()
            if not composites.empty
            else {}
        )
        code_by_sector = {int(r.sector_id): str(r.code) for r in sector_meta.itertuples(index=False)}
        thin_sectors = sorted(
            code_by_sector.get(int(sid), str(sid))
            for sid, cnt in members_by_sector.items()
            if cnt < cfg.thin_members_threshold
        )
        latest_dt = composites["trade_date"].max() if not composites.empty else None
        if isinstance(latest_dt, pd.Timestamp):
            latest_dt = latest_dt.date()

        with engine.begin() as conn:
            # Repeatable sector -> official sectoral index links (only exact matches)
            for code, symbol in SECTOR_INDEX_LINKS.items():
                target_id = symbol_to_id.get(symbol)
                if target_id is not None:
                    conn.execute(
                        Sector.__table__.update()
                        .where(Sector.code == code)
                        .values(linked_index_id=target_id)
                    )

            s_up = upsert_rows(
                conn,
                SectorMetricsDaily.__table__,
                sector_records,
                conflict_cols=["sector_id", "trade_date", "benchmark_index_id", "timeframe"],
                chunk_size=1500,
            )
            i_up = upsert_rows(
                conn,
                IndexRrgDaily.__table__,
                index_records,
                conflict_cols=["index_id", "trade_date", "benchmark_index_id", "timeframe"],
                chunk_size=2000,
            )
            sector_total = int(
                conn.execute(select(func.count()).select_from(SectorMetricsDaily)).scalar_one()
            )
            index_total = int(
                conn.execute(select(func.count()).select_from(IndexRrgDaily)).scalar_one()
            )
            mapped_count = int(len(members_df))
            coverage_pct = (
                round(mapped_count / (mapped_count + unmapped_active) * 100.0, 1)
                if (mapped_count + unmapped_active) > 0
                else None
            )
            _update_freshness(
                conn,
                "sector_metrics",
                "Sector Strength, Shift & RRG (sector_v1.0)",
                src_sector,
                _infer_eod_freshness_label(latest_dt),
                "Post-Bhavcopy daily",
                latest_data_date=latest_dt,
                row_count=sector_total + index_total,
                warning_count=len(thin_sectors),
                details={
                    "formula_version": cfg.formula_version,
                    "sector_metric_rows": sector_total,
                    "index_rrg_rows": index_total,
                    "benchmarks": list(cfg.benchmarks),
                    "timeframes": list(TIMEFRAMES),
                    "mapped_active_stocks": mapped_count,
                    "unmapped_active_stocks": unmapped_active,
                    "active_universe": total_active,
                    "coverage_pct": coverage_pct,
                    "thin_sectors": thin_sectors,
                    "composite_basis": "equal-weight, split/bonus-adjusted close",
                    "rrg_note": "Open approximation, not proprietary RRG®",
                },
                succeeded=True,
            )
            _log_run_end(
                conn,
                run_id,
                t0,
                "SUCCESS",
                rows_in=int(len(prices_df)),
                rows_upserted=s_up + i_up,
            )

        return {
            "sector_rows": s_up,
            "index_rrg_rows": i_up,
            "latest_date": latest_dt.isoformat() if latest_dt else None,
            "mapped_active": mapped_count,
            "unmapped_active": unmapped_active,
            "thin_sectors": thin_sectors,
            "sector_metrics_table_rows": sector_total,
            "index_rrg_table_rows": index_total,
        }
    except Exception as exc:
        logger.exception("recompute_sector_intelligence failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
            _update_freshness(
                conn,
                "sector_metrics",
                "Sector Strength, Shift & RRG (sector_v1.0)",
                src_sector,
                "Update Failed",
                "Post-Bhavcopy daily",
                details={"error": str(exc)},
                succeeded=False,
            )
        raise


def _ca_post_move_overlap(ca_ex_by_stock, filed_rows) -> bool:
    """True if a CA restatement can change a stored post-result move.

    Post-move is an adjacent-session adj-close ratio, so a split/bonus
    restatement only matters when the ex-date falls inside the move window
    around a filing (conservatively, filed within 10 days of ex-date).
    """
    for sid, filed_at in filed_rows:
        fdate = filed_at.date() if isinstance(filed_at, datetime) else filed_at
        if fdate is None:
            continue
        if any(abs((fdate - ex).days) <= 10 for ex in ca_ex_by_stock.get(int(sid), [])):
            return True
    return False


def recompute_all_indicators_and_breadth(
    engine: Engine,
    settings: Settings,
    full: bool = False,
    write_sessions: int | None = None,
    new_sessions: int = 0,
) -> dict[str, Any]:
    """Recompute adjusted indicators, breadth, and Phase 2 sector intelligence.

    Incremental (default): load each stock's trailing
    ``INCREMENTAL_WINDOW_SESSIONS`` rows, seed all-time aggregates from SQL,
    and upsert only the last ``write_sessions`` sessions (default
    max(5, new_sessions + 2)). ``full=True`` restores the historical
    load-everything behavior exactly: indicators rewritten for the hot
    window (``indicator_hot_sessions``), breadth/sectors for all sessions.
    """
    if write_sessions is None:
        write_sessions = max(INCREMENTAL_MIN_WRITE_SESSIONS, new_sessions + 2)
    if full:
        # write_sessions/window only apply to incremental; full loads all
        # history and rewrites breadth/sectors entirely (indicators stay
        # capped at the hot window), so don't print the incremental values.
        print(
            "  [recompute] mode=full window_sessions=all "
            f"write=indicators hot-window({settings.breadth.indicator_hot_sessions} sessions) "
            "breadth+sectors=all",
            flush=True,
        )
    else:
        print(
            "  [recompute] mode=incremental "
            f"window_sessions={INCREMENTAL_WINDOW_SESSIONS} write_sessions={write_sessions}",
            flush=True,
        )
    t0 = time.monotonic()
    with engine.begin() as conn:
        src_calc = _get_source_id(conn, "ALPHADESK_BREADTH_ENGINE")
        run_id = _log_run_start(conn, src_calc, "recompute_breadth", None)

    try:
        with engine.begin() as conn:
            apply_verified_corporate_actions(conn)  # safe no-op if none yet

        ath_seed: dict[int, tuple[float, int, int]] = {}
        ca_affected_stocks: set[int] = set()
        ca_ex_by_stock: dict[int, list[date]] = {}
        ca_earliest_ex: date | None = None
        _t = time.monotonic()
        with engine.connect() as conn:
            prices_df, ath_seed = _load_prices_frame(conn, full)
            if not full:
                # Corporate-action safety: a verified split/bonus/rights with a
                # recent ex-date restates adj_factor for all earlier rows, so
                # stored indicator rows for that stock (hot window) and breadth/
                # sector rows from the ex-date onward must be rewritten even
                # though they are outside the last-N write window. Older
                # ex-dates were handled when they were recent; manually
                # verifying an old action requires `recompute --full`.
                _latest_px = conn.execute(
                    select(func.max(DailyPrice.trade_date))
                ).scalar_one_or_none()
                if _latest_px is not None:
                    _ca_rows = conn.execute(
                        select(CorporateAction.stock_id, CorporateAction.ex_date).where(
                            CorporateAction.verified.is_(True),
                            CorporateAction.action_type.in_(("SPLIT", "BONUS", "RIGHTS")),
                            CorporateAction.ex_date > _latest_px - timedelta(days=45),
                            CorporateAction.ex_date <= _latest_px,
                        )
                    ).all()
                    ca_affected_stocks = {int(r[0]) for r in _ca_rows}
                    for _sid, _ex in _ca_rows:
                        ca_ex_by_stock.setdefault(int(_sid), []).append(_ex)
                    if _ca_rows:
                        ca_earliest_ex = min(r[1] for r in _ca_rows)
                        print(
                            f"  [recompute] corporate-action widening: "
                            f"{len(ca_affected_stocks)} stock(s), earliest ex-date "
                            f"{ca_earliest_ex}; rewriting their hot-window indicators "
                            f"and breadth/sector rows from ex-date",
                            flush=True,
                        )
            _phase_log("load_prices", _t, len(prices_df))
            stock_meta = pd.read_sql(
                select(
                    Stock.stock_id,
                    Stock.is_active,
                    Stock.amfi_category,
                    Stock.cap_source,
                    Stock.is_etf_or_reit,
                    Sector.name.label("sector_name"),
                ).outerjoin(Sector, Stock.sector_id == Sector.sector_id),
                conn,
            )
            index_df = pd.read_sql(
                select(
                    IndexMaster.symbol,
                    IndexDaily.trade_date,
                    IndexDaily.close,
                )
                .join(IndexMaster, IndexDaily.index_id == IndexMaster.index_id)
                .where(IndexMaster.symbol.in_(("NIFTY_MIDCAP_150", "NIFTY_SMALLCAP_250"))),
                conn,
            )

        if prices_df.empty:
            with engine.begin() as conn:
                _log_run_end(conn, run_id, t0, "PARTIAL", error_message="No daily_prices available yet")
            return {"breadth_days": 0, "indicator_rows": 0, "anomalies": 0}

        # Breadth/indicator universe = active EQUITY_L mainboard stocks (EQ/BE/BZ), excluding
        # ETFs/REITs and inactive stubs that are not in the current equity master.
        active_ids = set(stock_meta.loc[stock_meta["is_active"].fillna(False), "stock_id"].tolist())
        _t = time.monotonic()
        ind_df = compute_indicators_frame(
            prices_df[prices_df["stock_id"].isin(active_ids)].copy(),
            ath_seed=ath_seed or None,
        )
        _phase_log("indicators", _t, len(ind_df))

        all_dates = sorted(ind_df["trade_date"].unique())
        # Keep only trailing indicator_hot_sessions inside Postgres to respect Neon 1 GB free ceiling
        keep_dates = set(all_dates[-settings.breadth.indicator_hot_sessions :])
        if full:
            write_dates = set(all_dates)
            hot_ind = ind_df[ind_df["trade_date"].isin(keep_dates)].copy()
        else:
            write_dates = set(all_dates[-write_sessions:])
            if ca_earliest_ex is not None:
                write_dates |= {d for d in all_dates if d >= ca_earliest_ex}
            hot_ind = ind_df[
                ind_df["trade_date"].isin(write_dates)
                | (
                    ind_df["stock_id"].isin(ca_affected_stocks)
                    & ind_df["trade_date"].isin(keep_dates)
                )
            ].copy()
        _t = time.monotonic()
        # Breadth for a date depends only on that date's indicator rows, so
        # incremental mode aggregates just the sessions being written.
        breadth_input = ind_df if full else ind_df[ind_df["trade_date"].isin(write_dates)]
        breadth_rows = compute_breadth_rows(breadth_input, stock_meta, index_df, cfg=settings.breadth)
        _phase_log("breadth", _t, len(breadth_rows))

        def _py_num(v: Any) -> float | None:
            if v is None or (isinstance(v, float) and (np.isnan(v) or np.isinf(v))):
                return None
            try:
                if pd.isna(v):
                    return None
            except (TypeError, ValueError):
                pass
            return round(float(v), 4)

        def _py_bool(v: Any) -> bool | None:
            if v is None:
                return None
            try:
                if pd.isna(v):
                    return None
            except (TypeError, ValueError):
                pass
            return bool(v)

        def _py_json_list(v: Any) -> list[str] | None:
            if v is None:
                return None
            if isinstance(v, (list, tuple)):
                return [str(x) for x in v] or None
            return None

        ind_records: list[dict[str, Any]] = []
        for r in hot_ind[
            [
                "stock_id", "trade_date", "adj_close", "ret_1d", "ret_1w", "ret_1m",
                "ret_3m", "ret_6m", "ret_12m", "sma_20", "sma_50", "sma_200",
                "ema_10", "ema_20", "ema_21", "ema_50", "rsi_14", "rs_rank",
                "at20_cr", "pct_from_52wh", "stage",
                "sma_10", "ret_10d", "vol_ratio_20", "pct_from_ath", "gap_pct",
                "is_nh_3m", "is_nh_52w", "range_10d_pct", "range_30d_pct", "range_60d_pct",
                "setup_flags", "weekly_setup_flags", "is_weekly_inside",
            ]
        ].itertuples(index=False, name=None):
            ind_records.append(
                {
                    "stock_id": int(r[0]),
                    "trade_date": r[1],
                    "adj_close": float(r[2]),
                    "ret_1d": _py_num(r[3]),
                    "ret_1w": _py_num(r[4]),
                    "ret_1m": _py_num(r[5]),
                    "ret_3m": _py_num(r[6]),
                    "ret_6m": _py_num(r[7]),
                    "ret_12m": _py_num(r[8]),
                    "sma_20": _py_num(r[9]),
                    "sma_50": _py_num(r[10]),
                    "sma_200": _py_num(r[11]),
                    "ema_10": _py_num(r[12]),
                    "ema_20": _py_num(r[13]),
                    "ema_21": _py_num(r[14]),
                    "ema_50": _py_num(r[15]),
                    "rsi_14": _py_num(r[16]),
                    "rs_rank": _py_num(r[17]),
                    "at20_cr": _py_num(r[18]),
                    "pct_from_52wh": _py_num(r[19]),
                    "stage": r[20] if isinstance(r[20], str) else None,
                    "sma_10": _py_num(r[21]),
                    "ret_10d": _py_num(r[22]),
                    "vol_ratio_20": _py_num(r[23]),
                    "pct_from_ath": _py_num(r[24]),
                    "gap_pct": _py_num(r[25]),
                    "is_nh_3m": _py_bool(r[26]),
                    "is_nh_52w": _py_bool(r[27]),
                    "range_10d_pct": _py_num(r[28]),
                    "range_30d_pct": _py_num(r[29]),
                    "range_60d_pct": _py_num(r[30]),
                    "setup_flags": _py_json_list(r[31]),
                    "weekly_setup_flags": _py_json_list(r[32]),
                    "is_weekly_inside": _py_bool(r[33]),
                    "formula_version": settings.breadth.indicator_version,
                }
            )

        _t_upsert = time.monotonic()
        with engine.begin() as conn:
            # Prune indicators older than hot window
            if keep_dates:
                oldest_keep = min(keep_dates)
                conn.execute(
                    StockIndicatorDaily.__table__.delete().where(
                        StockIndicatorDaily.trade_date < oldest_keep
                    )
                )
            b_up = upsert_rows(
                conn,
                MarketBreadthDaily.__table__,
                breadth_rows,
                conflict_cols=["trade_date", "universe"],
                chunk_size=500,
            )
            # Keep bind parameters under Postgres's 65,535 limit (columns × chunk size)
            ind_chunk = max(100, 60_000 // len(StockIndicatorDaily.__table__.columns))
            i_up = upsert_rows(
                conn,
                StockIndicatorDaily.__table__,
                ind_records,
                conflict_cols=["stock_id", "trade_date"],
                chunk_size=ind_chunk,
            )

            latest_price_dt = conn.execute(select(func.max(DailyPrice.trade_date))).scalar_one_or_none()
            price_cnt = int(conn.execute(select(func.count()).select_from(DailyPrice)).scalar_one())
            latest_idx_dt = conn.execute(select(func.max(IndexDaily.trade_date))).scalar_one_or_none()
            idx_cnt = int(conn.execute(select(func.count()).select_from(IndexDaily)).scalar_one())
            anomaly_cnt = int(
                conn.execute(
                    select(func.count())
                    .select_from(CorporateAction)
                    .where(CorporateAction.verified.is_(False))
                ).scalar_one()
            )
            # Keep the corporate_actions freshness warning in step with anomalies created by the latest ingest.
            conn.execute(
                text(
                    "UPDATE dataset_freshness SET warning_count = :cnt "
                    "WHERE dataset_key = 'corporate_actions'"
                ),
                {"cnt": anomaly_cnt},
            )
            latest_b_dt = max(r["trade_date"] for r in breadth_rows) if breadth_rows else None

            fresh_status = _infer_eod_freshness_label(latest_price_dt)
            _update_freshness(
                conn,
                "daily_prices",
                "NSE Daily Stock Prices (Bhavcopy)",
                _get_source_id(conn, "NSE_UDIFF_BHAVCOPY"),
                fresh_status,
                "Trading days ~18:30 IST",
                latest_data_date=latest_price_dt,
                row_count=price_cnt,
                warning_count=anomaly_cnt,
                details={"sessions_loaded": len(all_dates), "mode": "full" if full else "incremental"},
                succeeded=True,
            )
            _update_freshness(
                conn,
                "index_daily",
                "NSE All-Indices Snapshot + Nifty Indices History",
                _get_source_id(conn, "NSE_INDICES_ARCHIVE"),
                _infer_eod_freshness_label(latest_idx_dt),
                "Trading days ~18:30 IST",
                latest_data_date=latest_idx_dt,
                row_count=idx_cnt,
                details={
                    "snapshot_source": "NSE ind_close_all (latest session: OHLC + P/E, P/B, yield)",
                    "history_source": "Nifty Indices API (core indices OHLC backfill)",
                },
                succeeded=True,
            )
            _update_freshness(
                conn,
                "market_breadth",
                "Market Breadth & Regime (breadth_v1.0)",
                src_calc,
                _infer_eod_freshness_label(latest_b_dt),
                "Post-Bhavcopy daily",
                latest_data_date=latest_b_dt,
                row_count=int(
                    conn.execute(select(func.count()).select_from(MarketBreadthDaily)).scalar_one()
                ),
                warning_count=anomaly_cnt,
                details={"formula_version": settings.breadth.formula_version, "hot_indicator_days": len(keep_dates)},
                succeeded=True,
            )
            _log_run_end(conn, run_id, t0, "SUCCESS", rows_in=len(prices_df), rows_upserted=b_up + i_up)
        _phase_log("upsert_indicators+breadth", _t_upsert, b_up + i_up)

        try:
            _t = time.monotonic()
            _shared = None
            if not full:
                _shared = prices_df[["stock_id", "trade_date"]].copy()
                _shared["adj_close"] = (
                    prices_df["close"].astype("float64")
                    * prices_df["adj_factor"].fillna(1.0).astype("float64")
                )
            sector_res = recompute_sector_intelligence(
                engine,
                settings,
                full=full,
                write_sessions=write_sessions,
                write_from=ca_earliest_ex if not full else None,
                shared_prices=_shared,
            )
            _phase_log("sectors", _t, sector_res.get("sector_rows", 0) + sector_res.get("index_rrg_rows", 0))
        except Exception as exc:  # breadth results are stored; sector failure is visible in Data Health
            logger.exception("recompute_sector_intelligence failed after breadth recompute")
            sector_res = {"sector_rows": 0, "index_rrg_rows": 0, "error": str(exc)}

        try:
            _t = time.monotonic()
            # Skip the chained fundamentals recompute when nothing it depends
            # on changed since the last successful breadth recompute: no
            # result rows updated, no recent filing still awaiting its
            # post-result move, and no corporate-action restatement overlapping
            # a filed result's post-move window (see _ca_overlap below).
            # Sector-mapping changes (seed-master) are not detectable here;
            # `recompute-fundamentals` / `recompute --full` force it.
            _skip_fundamentals = False
            if not full:
                with engine.connect() as _conn:
                    _prev_ok = _conn.execute(
                        select(IngestionRun.finished_at)
                        .where(
                            IngestionRun.job_name == "recompute_breadth",
                            IngestionRun.run_id != run_id,
                            IngestionRun.status == "SUCCESS",
                            IngestionRun.finished_at.is_not(None),
                        )
                        .order_by(IngestionRun.finished_at.desc())
                        .limit(1)
                    ).scalar_one_or_none()
                    if _prev_ok is not None:
                        _new_results = int(
                            _conn.execute(
                                select(func.count())
                                .select_from(FinancialResult)
                                .where(FinancialResult.updated_at > _prev_ok)
                            ).scalar_one()
                        )
                        _pending_moves = int(
                            _conn.execute(
                                select(func.count())
                                .select_from(FinancialResult)
                                .where(
                                    FinancialResult.filed_at.is_not(None),
                                    FinancialResult.post_move_pct.is_(None),
                                    FinancialResult.filed_at > _prev_ok - timedelta(days=10),
                                )
                            ).scalar_one()
                        )
                        # Corporate-action restatement only affects fundamentals
                        # via post-result moves (adjacent-session adj-close
                        # ratio): it matters only when a CA stock has a filed
                        # result whose move window straddles the ex-date.
                        # YoY/OPM and sector aggregates are price-independent.
                        _ca_overlap = 0
                        if ca_ex_by_stock:
                            _filed = _conn.execute(
                                select(FinancialResult.stock_id, FinancialResult.filed_at).where(
                                    FinancialResult.stock_id.in_(sorted(ca_ex_by_stock)),
                                    FinancialResult.filed_at.is_not(None),
                                )
                            ).all()
                            _ca_overlap = int(
                                _ca_post_move_overlap(ca_ex_by_stock, _filed)
                            )
                        _skip_fundamentals = (
                            _new_results == 0 and _pending_moves == 0 and _ca_overlap == 0
                        )
            if _skip_fundamentals:
                print("  [recompute] fundamentals: skipped (no new results)", flush=True)
                pm_res = {"results": 0, "updated": 0, "skipped": True}
                sf_res = {"sector_fundamental_rows": 0, "skipped": True}
            else:
                pm_res = recompute_result_derivatives(engine)
                sf_res = recompute_sector_fundamentals(engine, settings)
            _phase_log("fundamentals", _t)
        except Exception as exc:  # indicators stay stored; fundamentals failure is visible in Data Health
            logger.exception("fundamentals recompute failed after breadth recompute")
            pm_res = {"results": 0, "updated": 0}
            sf_res = {"sector_fundamental_rows": 0, "error": str(exc)}

        return {
            "breadth_days": b_up,
            "indicator_rows": i_up,
            "anomalies": anomaly_cnt,
            "sector_rows": sector_res.get("sector_rows", 0),
            "index_rrg_rows": sector_res.get("index_rrg_rows", 0),
            "sector_latest_date": sector_res.get("latest_date"),
            "sector_unmapped_active": sector_res.get("unmapped_active"),
            "sector_error": sector_res.get("error"),
            "results_updated": pm_res.get("updated", 0),
            "sector_fundamental_rows": sf_res.get("sector_fundamental_rows", 0),
            "fundamentals_error": sf_res.get("error"),
        }
    except Exception as exc:
        logger.exception("recompute_all_indicators_and_breadth failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
        raise


def _infer_eod_freshness_label(latest_dt: date | None) -> str:
    if latest_dt is None:
        return "Unavailable"
    now = now_ist()
    today = now.date()
    if latest_dt == today:
        return "Current"
    # If today is a trading day and after 19:30 IST, missing today is Pending Update
    is_closed, _ = is_nse_holiday_or_weekend(today)
    if not is_closed and now.hour >= 20:
        return "Pending Update"
    return "Latest Available"


def run_backfill(
    engine: Engine,
    settings: Settings,
    months: int = 18,
    end_date: date | None = None,
    recompute: bool = True,
) -> dict[str, Any]:
    """Backfill trading days across the trailing N months (default 18).

    Flow: UDiFF Bhavcopy + delivery per session → NSE corporate actions (splits/bonuses) →
    Nifty Indices OHLC history for core indices → recompute adjusted indicators & breadth.
    """
    end = end_date or now_ist().date()
    start = end - timedelta(days=int(round(months * 30.44)))
    days = trading_days_between(start, end)
    client = _make_client(settings)

    counts: dict[str, Any] = {
        "SUCCESS": 0,
        "ALREADY_PRESENT": 0,
        "SKIPPED_HOLIDAY": 0,
        "NOT_FOUND": 0,
        "FAILED": 0,
    }
    total = len(days)
    for idx, d in enumerate(days, start=1):
        # Skip today if before 18:00 IST (avoid unnecessary 404 before Bhavcopy publishes)
        if d == now_ist().date() and now_ist().hour < 18:
            logger.info("[%d/%d] %s skipped (before 18:00 IST publish window)", idx, total, d)
            continue
        # NSE ind_close_all only hosts the most recent 1-2 sessions; historical index closes come
        # from the Nifty Indices history backfill below.
        fetch_snapshot = (end - d).days <= 3
        status = ingest_single_trading_day(
            engine,
            settings,
            d,
            client=client,
            skip_if_present=True,
            sync_actions=False,
            fetch_index_snapshot=fetch_snapshot,
        )
        counts[status] = counts.get(status, 0) + 1
        if idx % 20 == 0 or idx == total or status in ("FAILED", "NOT_FOUND"):
            logger.info("[%d/%d] %s -> %s | tallies=%s", idx, total, d, status, counts)

    actions_res = run_sync_corporate_actions(engine, settings, start, end, client=client)
    history_start = end - timedelta(days=int(round(settings.index_history_years * 365.25)))
    history_res = run_sync_index_history(engine, settings, history_start, end)

    recompute_res: dict[str, Any] = {}
    if recompute:
        recompute_res = recompute_all_indicators_and_breadth(engine, settings, full=True)

    counts["corporate_actions_synced"] = int(actions_res.get("rows_upserted") or 0)
    counts["corporate_action_splits"] = int(actions_res.get("splits") or 0)
    counts["corporate_action_bonuses"] = int(actions_res.get("bonuses") or 0)
    counts["index_history_rows"] = int(history_res.get("rows_upserted") or 0)
    counts["index_history_failed"] = len(history_res.get("indices_failed") or {})
    counts["breadth_days"] = int(recompute_res.get("breadth_days") or 0)
    counts["indicator_rows"] = int(recompute_res.get("indicator_rows") or 0)
    counts["unverified_anomalies"] = int(recompute_res.get("anomalies") or 0)
    counts["sector_rows"] = int(recompute_res.get("sector_rows") or 0)
    counts["index_rrg_rows"] = int(recompute_res.get("index_rrg_rows") or 0)
    return counts


def run_amfi_import(engine: Engine, file_path: Any, as_of: date) -> dict[str, int]:
    with engine.begin() as conn:
        src = _get_source_id(conn, "AMFI_MCAP_LIST")
        res = import_amfi_file(conn, file_path, as_of)
        _update_freshness(
            conn,
            "amfi_mcap",
            "AMFI Market Cap Categorisation",
            src,
            "Current",
            "Half-yearly (Jan & Jul)",
            latest_data_date=as_of,
            row_count=res["rows_matched"],
            succeeded=True,
        )
        return res


# --- Phase 3: quarterly results, events & sector revenue/profit (fund_v1.0) ---


def _prev_year_date(d: date) -> date:
    try:
        return d.replace(year=d.year - 1)
    except ValueError:  # 29 Feb
        return d.replace(year=d.year - 1, day=28)


def _row_num(v: Any) -> float | None:
    if v is None:
        return None
    try:
        if pd.isna(v):
            return None
    except (TypeError, ValueError):
        pass
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def recompute_result_derivatives(engine: Engine) -> dict[str, Any]:
    """Derive YoY %, OPM %, loss/turnaround flags and post-result moves from stored results."""
    with engine.connect() as conn:
        res_df = pd.read_sql(select(FinancialResult), conn)
        if res_df.empty:
            return {"results": 0, "updated": 0, "with_yoy": 0, "with_post_move": 0, "turnarounds": 0}
        res_df["period_end"] = pd.to_datetime(res_df["period_end"]).dt.date
        filed_mask = res_df["filed_at"].notna()
        filed_ids = sorted({int(x) for x in res_df.loc[filed_mask, "stock_id"].unique().tolist()})
        price_rows = pd.DataFrame()
        if filed_ids:
            price_rows = pd.read_sql(
                select(
                    DailyPrice.stock_id,
                    DailyPrice.trade_date,
                    (DailyPrice.close * DailyPrice.adj_factor).label("adj_close"),
                )
                .where(DailyPrice.stock_id.in_(filed_ids))
                .order_by(DailyPrice.stock_id, DailyPrice.trade_date),
                conn,
            )

    prices_by_stock: dict[int, tuple[list[date], list[float]]] = {}
    if not price_rows.empty:
        price_rows["trade_date"] = pd.to_datetime(price_rows["trade_date"]).dt.date
        for sid, grp in price_rows.groupby("stock_id", sort=False):
            prices_by_stock[int(sid)] = (grp["trade_date"].tolist(), grp["adj_close"].astype(float).tolist())

    basis_rank = {"CONSOLIDATED": 0, "STANDALONE": 1}
    lookup: dict[tuple[int, date, str], dict[str, Any]] = {}
    by_stock_period: dict[tuple[int, date], list[dict[str, Any]]] = {}
    periods_by_stock: dict[int, list[date]] = {}
    records: list[dict[str, Any]] = []
    for rec in res_df.to_dict(orient="records"):
        sid = int(rec["stock_id"])
        pe = rec["period_end"]
        rec["stock_id"] = sid
        rec["period_end"] = pe
        records.append(rec)
        lookup[(sid, pe, str(rec["basis"]))] = rec
        by_stock_period.setdefault((sid, pe), []).append(rec)
    for (sid, pe) in by_stock_period:
        periods_by_stock.setdefault(sid, []).append(pe)
    for sid in periods_by_stock:
        periods_by_stock[sid].sort()

    def _prev_record(sid: int, pe: date, basis: str) -> dict[str, Any] | None:
        target = _prev_year_date(pe)
        candidates = periods_by_stock.get(sid, [])
        if target in candidates:
            match = target
        else:
            near = [d for d in candidates if abs((d - target).days) <= 10]
            if not near:
                return None
            match = min(near, key=lambda d: abs((d - target).days))
        same = lookup.get((sid, match, basis))
        if same is not None:
            return same
        alts = by_stock_period.get((sid, match), [])
        if not alts:
            return None
        return sorted(alts, key=lambda r: basis_rank.get(str(r["basis"]), 2))[0]

    updates: list[dict[str, Any]] = []
    with_yoy = 0
    with_move = 0
    turnarounds = 0
    for rec in records:
        sid = int(rec["stock_id"])
        pe = rec["period_end"]
        rev = _row_num(rec.get("revenue_cr"))
        op = _row_num(rec.get("op_profit_cr"))
        np_ = _row_num(rec.get("net_profit_cr"))
        prev = _prev_record(sid, pe, str(rec["basis"]))
        if prev is not None:
            p_rev = _row_num(prev.get("revenue_cr"))
            p_np = _row_num(prev.get("net_profit_cr"))
        else:
            p_rev = p_np = None
        sales_yoy = compute_sales_yoy(rev, p_rev)
        profit_yoy, turn_flag = profit_yoy_and_flag(np_, p_np)
        opm = compute_opm(op, rev)

        post_move: float | None = None
        filed_raw = rec.get("filed_at")
        if filed_raw is not None and not (isinstance(filed_raw, float) and np.isnan(filed_raw)) and not pd.isna(filed_raw):
            ts = pd.Timestamp(filed_raw)
            if ts.tzinfo is not None:
                ts = ts.tz_convert(IST)
            dates_closes = prices_by_stock.get(sid)
            if dates_closes is not None:
                post_move = compute_post_move(ts.to_pydatetime(), dates_closes[0], dates_closes[1])

        if sales_yoy is not None or profit_yoy is not None or (turn_flag and turn_flag != "TURNAROUND"):
            with_yoy += 1
        if turn_flag == "TURNAROUND":
            turnarounds += 1
        if post_move is not None:
            with_move += 1

        def _changed(new: Any, old: Any) -> bool:
            if new is None and (old is None or (isinstance(old, float) and np.isnan(old))):
                return False
            if new is None or old is None:
                return True
            if isinstance(new, str) or isinstance(old, str):
                return str(new) != str(old)
            try:
                return abs(float(new) - float(old)) > 1e-4
            except (TypeError, ValueError):
                return True

        old_flag = rec.get("profit_turn_flag")
        if old_flag is not None and pd.isna(old_flag):
            old_flag = None
        if (
            _changed(sales_yoy, _row_num(rec.get("sales_yoy_pct")))
            or _changed(profit_yoy, _row_num(rec.get("profit_yoy_pct")))
            or (turn_flag or None) != (old_flag if isinstance(old_flag, str) else None)
            or _changed(opm, _row_num(rec.get("opm_pct")))
            or _changed(post_move, _row_num(rec.get("post_move_pct")))
        ):
            updates.append(
                {
                    "result_id": int(rec["result_id"]),
                    "sales_yoy_pct": sales_yoy,
                    "profit_yoy_pct": profit_yoy,
                    "profit_turn_flag": turn_flag,
                    "opm_pct": opm,
                    "post_move_pct": post_move,
                }
            )

    if updates:
        # ORM bulk UPDATE by primary key (Core connection.execute would treat the list as a
        # plain executemany SET without a WHERE clause).
        from sqlalchemy.orm import Session

        with Session(engine) as session:
            session.execute(update(FinancialResult), updates)
            session.commit()

    return {
        "results": len(records),
        "updated": len(updates),
        "with_yoy": with_yoy,
        "with_post_move": with_move,
        "turnarounds": turnarounds,
    }


def _refresh_fundamentals_freshness(conn: Connection, settings: Settings) -> None:
    """Keep dataset_freshness rows in step with financial_results / events / sector aggregates."""
    cfg = settings.fundamentals
    today = now_ist().date()
    fin_rows = int(conn.execute(select(func.count()).select_from(FinancialResult)).scalar_one())
    ev_total = int(conn.execute(select(func.count()).select_from(CorporateEvent)).scalar_one())
    sf_rows = int(conn.execute(select(func.count()).select_from(SectorFundamentalsQuarterly)).scalar_one())

    src_rows = conn.execute(
        select(DataSource.code, func.count(FinancialResult.result_id))
        .join(FinancialResult, FinancialResult.source_id == DataSource.source_id)
        .group_by(DataSource.code)
    ).all()
    sources = {str(code): int(cnt) for code, cnt in src_rows}

    universe = int(
        conn.execute(
            select(func.count())
            .select_from(Stock)
            .where(
                Stock.is_active.is_(True),
                Stock.is_etf_or_reit.is_(False),
                Stock.series.in_(settings.breadth.mainboard_series),
            )
        ).scalar_one()
    )

    max_pe = conn.execute(select(func.max(FinancialResult.period_end))).scalar_one_or_none()
    stocks_covered = int(conn.execute(select(func.count(func.distinct(FinancialResult.stock_id)))).scalar_one())
    latest_q_stocks = 0
    latest_label: str | None = None
    if max_pe is not None:
        latest_q_stocks = int(
            conn.execute(
                select(func.count(func.distinct(FinancialResult.stock_id))).where(FinancialResult.period_end == max_pe)
            ).scalar_one()
        )
        latest_label = fy_quarter_info(max_pe)[2]

    # Sector aggregate coverage at its latest quarter
    sf_latest_pe = conn.execute(select(func.max(SectorFundamentalsQuarterly.period_end))).scalar_one_or_none()
    sf_quarters = int(conn.execute(select(func.count(func.distinct(SectorFundamentalsQuarterly.period_end)))).scalar_one())
    sf_total_sectors = 0
    sf_ranked = 0
    sf_below_min = 0
    sf_zero: list[str] = []
    if sf_latest_pe is not None:
        latest_sf = conn.execute(
            select(
                SectorFundamentalsQuarterly.sector_id,
                SectorFundamentalsQuarterly.reported_count,
                SectorFundamentalsQuarterly.blended_rank,
                Sector.name,
            )
            .join(Sector, Sector.sector_id == SectorFundamentalsQuarterly.sector_id)
            .where(SectorFundamentalsQuarterly.period_end == sf_latest_pe)
        ).all()
        sf_total_sectors = len(latest_sf)
        sf_ranked = sum(1 for r in latest_sf if r.blended_rank is not None)
        sf_below_min = sum(1 for r in latest_sf if int(r.reported_count) < int(cfg.sector_min_reported))
        sf_zero = sorted([r.name for r in latest_sf if int(r.reported_count) == 0])

    upcoming_events = int(
        conn.execute(
            select(func.count())
            .select_from(CorporateEvent)
            .where(CorporateEvent.event_type == "EARNINGS", CorporateEvent.event_date >= today)
        ).scalar_one()
    )
    next_event = conn.execute(
        select(func.min(CorporateEvent.event_date)).where(
            CorporateEvent.event_type == "EARNINGS", CorporateEvent.event_date >= today
        )
    ).scalar_one_or_none()
    max_event = conn.execute(select(func.max(CorporateEvent.event_date))).scalar_one_or_none()

    src_fin = _get_source_id(conn, "ALPHADESK_FUNDAMENTALS_ENGINE")
    src_manual = _get_source_id(conn, "MANUAL_FINANCIALS_UPLOAD")
    src_yahoo = _get_source_id(conn, "YAHOO_FINANCE_QUARTERLY")

    if fin_rows == 0:
        _update_freshness(
            conn,
            "financial_results",
            "Quarterly Financial Results (manual upload / Yahoo fallback)",
            src_manual,
            "Unavailable",
            "Quarterly (as reported) — manual / best-effort fallback",
            latest_data_date=None,
            row_count=0,
            warning_count=0,
            details={
                "note": "No quarterly results loaded yet. Use `alphadesk import-results <file.csv|.xlsx>` "
                "or `alphadesk import-results-yahoo`.",
                "sources": sources,
            },
            succeeded=False,
        )
    else:
        coverage_pct = round(latest_q_stocks / universe * 100.0, 2) if universe else None
        _update_freshness(
            conn,
            "financial_results",
            "Quarterly Financial Results (manual upload / Yahoo fallback)",
            src_manual,
            "Latest Available",
            "Quarterly (as reported) — manual / best-effort fallback",
            latest_data_date=max_pe,
            row_count=fin_rows,
            warning_count=len(sf_zero),
            details={
                "latest_quarter": latest_label,
                "latest_quarter_stocks": latest_q_stocks,
                "stocks_covered": stocks_covered,
                "universe_active": universe,
                "latest_quarter_coverage_pct": coverage_pct,
                "sources": sources,
                "rows_by_source": sources,
                "note": "Quarterly results come from manual CSV/Excel uploads and/or the partial Yahoo "
                "Finance fallback. This is not an official bulk feed; coverage is partial and "
                "third-party fields may be delayed or unavailable for some companies.",
            },
            succeeded=True,
        )

    _update_freshness(
        conn,
        "corporate_events",
        "Corporate Events Calendar (expected earnings dates)",
        src_yahoo,
        "Latest Available" if upcoming_events > 0 else "Unavailable",
        "Best effort (Yahoo Finance calendar, partial)",
        latest_data_date=next_event or max_event,
        row_count=ev_total,
        warning_count=0,
        details={
            "upcoming_earnings": upcoming_events,
            "next_earnings_date": next_event.isoformat() if next_event else None,
            "note": "Expected earnings dates come from the Yahoo Finance calendar. Dates are estimates "
            "unless Yahoo marks them confirmed, and coverage is partial.",
        },
        succeeded=upcoming_events > 0,
    )

    _update_freshness(
        conn,
        "sector_fundamentals",
        "Sector Revenue & Profit (fund_v1.0)",
        src_fin,
        "Latest Available" if sf_rows > 0 else "Unavailable",
        "On results import / recompute",
        latest_data_date=sf_latest_pe,
        row_count=sf_rows,
        warning_count=sf_below_min if sf_rows > 0 else 0,
        details={
            "formula_version": cfg.formula_version,
            "quarters": sf_quarters,
            "sectors": sf_total_sectors,
            "sectors_ranked": sf_ranked,
            "sectors_awaiting_results": sf_zero,
            "min_reported_for_rank": cfg.sector_min_reported,
            "note": "Equal-company-weight medians from stored financial_results (Consolidated preferred); "
            "blended ranks need at least 2 reported companies in a sector.",
        },
        succeeded=sf_rows > 0,
    )


def recompute_sector_fundamentals(engine: Engine, settings: Settings) -> dict[str, Any]:
    """Aggregate stored results into sector_fundamentals_quarterly and refresh freshness."""
    t0 = time.monotonic()
    cfg = settings.fundamentals
    with engine.begin() as conn:
        run_id = _log_run_start(conn, _get_source_id(conn, "ALPHADESK_FUNDAMENTALS_ENGINE"), "recompute_fundamentals", None)
    try:
        with engine.connect() as conn:
            results_df = pd.read_sql(
                select(
                    FinancialResult.stock_id,
                    FinancialResult.period_end,
                    FinancialResult.basis,
                    FinancialResult.filed_date,
                    FinancialResult.revenue_cr,
                    FinancialResult.op_profit_cr,
                    FinancialResult.opm_pct,
                    FinancialResult.net_profit_cr,
                    FinancialResult.sales_yoy_pct,
                    FinancialResult.profit_yoy_pct,
                ),
                conn,
            )
            members_df = pd.read_sql(
                select(Stock.stock_id, Stock.sector_id).where(
                    Stock.is_active.is_(True),
                    Stock.sector_id.is_not(None),
                    Stock.series.in_(settings.breadth.mainboard_series),
                    Stock.is_etf_or_reit.is_(False),
                ),
                conn,
            )
        records = aggregate_sector_fundamentals(
            results_df,
            members_df,
            min_reported=cfg.sector_min_reported,
            yoy_clip_pct=cfg.yoy_clip_pct,
            formula_version=cfg.formula_version,
        )
        with engine.begin() as conn:
            conn.execute(delete(SectorFundamentalsQuarterly))
            if records:
                conn.execute(SectorFundamentalsQuarterly.__table__.insert(), records)
            _refresh_fundamentals_freshness(conn, settings)
            _log_run_end(conn, run_id, t0, "SUCCESS", rows_in=len(results_df), rows_upserted=len(records))

        periods = sorted({r["period_end"] for r in records})
        latest_period = periods[-1] if periods else None
        latest_rows = [r for r in records if r["period_end"] == latest_period] if latest_period else []
        return {
            "sector_fundamental_rows": len(records),
            "periods": len(periods),
            "latest_period": latest_period,
            "sectors_ranked_latest": sum(1 for r in latest_rows if r.get("blended_rank") is not None),
        }
    except Exception as exc:
        logger.exception("recompute_sector_fundamentals failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
        raise


def run_manual_results_import(engine: Engine, settings: Settings, file_path: Any) -> dict[str, Any]:
    """Import a manual CSV/Excel of quarterly results, then recompute derivatives & sector aggregates."""
    t0 = time.monotonic()
    with engine.begin() as conn:
        src = _get_source_id(conn, "MANUAL_FINANCIALS_UPLOAD")
        run_id = _log_run_start(conn, src, "import_results_manual", None)
    try:
        parsed = read_results_file(file_path)
    except Exception as exc:
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
        raise

    rows, errors = parsed["rows"], list(parsed["errors"])
    unknown: list[str] = []
    upsert_rows_list: list[dict[str, Any]] = []
    if rows:
        with engine.connect() as conn:
            sym_map = {
                str(sym).upper(): int(sid)
                for sym, sid in conn.execute(select(Stock.symbol, Stock.stock_id)).all()
            }
        now = now_ist()
        for r in rows:
            sid = sym_map.get(r["symbol"])
            if sid is None:
                unknown.append(r["symbol"])
                continue
            pe = r["period_end"]
            upsert_rows_list.append(
                {
                    "stock_id": sid,
                    "period_end": pe,
                    "fy_label": fy_quarter_info(pe)[2],
                    "basis": r["basis"],
                    "revenue_cr": r["revenue_cr"],
                    "op_profit_cr": r["op_profit_cr"],
                    "opm_pct": compute_opm(r["op_profit_cr"], r["revenue_cr"]),
                    "net_profit_cr": r["net_profit_cr"],
                    "eps": r["eps"],
                    "sales_yoy_pct": None,
                    "profit_yoy_pct": None,
                    "profit_turn_flag": None,
                    "filed_date": r["filed_date"],
                    "filed_at": r["filed_at"],
                    "post_move_pct": None,
                    "source_id": src,
                    "updated_at": now,
                }
            )

    with engine.begin() as conn:
        up = upsert_rows(
            conn,
            FinancialResult.__table__,
            upsert_rows_list,
            conflict_cols=["stock_id", "period_end", "basis"],
        )

    deriv = recompute_result_derivatives(engine)
    sf = recompute_sector_fundamentals(engine, settings)

    rejected = len(errors) + len(unknown)
    status = "SUCCESS" if rejected == 0 and up > 0 else "PARTIAL"
    err_msg_parts = errors[:5] + [f"Unknown symbol: {u}" for u in sorted(set(unknown))[:10]]
    if rejected and not err_msg_parts:
        err_msg_parts = ["No valid rows to import"]
    with engine.begin() as conn:
        _log_run_end(
            conn,
            run_id,
            t0,
            status,
            rows_in=len(rows) + len(errors),
            rows_upserted=up,
            rows_rejected=rejected,
            error_message="; ".join(err_msg_parts)[:900] if err_msg_parts else None,
        )
    return {
        "rows_in": len(rows) + len(errors),
        "rows_upserted": up,
        "rows_rejected": rejected,
        "unknown_symbols": sorted(set(unknown)),
        "errors": errors[:25],
        "derived": deriv,
        "sector_rows": sf.get("sector_fundamental_rows", 0),
    }


def _yahoo_fetch_stream(syms, sym_map, fetch_fn, *, today, pause, workers=4):
    """Yield (index, symbol, stock_id, data, error) in input order.

    Fetches run on a small thread pool, but a shared rate limiter spaces
    fetch *starts* at least ``pause`` seconds apart, so the aggregate request
    rate never exceeds the old sequential loop's pause spacing (parallelism
    only overlaps fetch latency). Results are consumed in input order, so
    tallies and the consecutive-error abort keep sequential semantics; DB
    writes stay in the consuming (main) thread. Closing the generator
    cancels not-yet-started fetches.
    """
    import threading
    from collections import deque
    from concurrent.futures import ThreadPoolExecutor

    limiter_lock = threading.Lock()
    next_start = [0.0]

    def _task(sym):
        if pause > 0:
            with limiter_lock:
                now = time.monotonic()
                start = max(now, next_start[0])
                next_start[0] = start + pause
                wait = start - now
            if wait > 0:
                time.sleep(wait)
        return fetch_fn(sym, today=today)

    known = [(i, sym, sym_map[sym]) for i, sym in enumerate(syms, start=1) if sym in sym_map]
    unknown = [(i, sym, None) for i, sym in enumerate(syms, start=1) if sym not in sym_map]
    # Merge unknown symbols back at their original positions.
    pending_unknown = deque(unknown)
    executor = ThreadPoolExecutor(max_workers=max(1, workers), thread_name_prefix="yahoo")
    futures: deque = deque()
    submit_idx = 0
    window = max(1, workers) * 2
    try:
        while submit_idx < len(known) or futures or pending_unknown:
            while submit_idx < len(known) and len(futures) < window:
                i, sym, sid = known[submit_idx]
                futures.append((i, sym, sid, executor.submit(_task, sym)))
                submit_idx += 1
            next_known_i = futures[0][0] if futures else None
            if pending_unknown and (next_known_i is None or pending_unknown[0][0] < next_known_i):
                i, sym, sid = pending_unknown.popleft()
                yield i, sym, sid, None, None
                continue
            if not futures:
                continue
            i, sym, sid, fut = futures.popleft()
            try:
                data = fut.result()
                yield i, sym, sid, data, None
            except Exception as exc:  # network / rate limit
                yield i, sym, sid, None, exc
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


def run_yahoo_results_import(
    engine: Engine,
    settings: Settings,
    symbols: list[str] | None = None,
    limit: int | None = None,
    min_at20_cr: float | None = None,
    pause_s: float | None = None,
    skip_existing: bool = False,
) -> dict[str, Any]:
    """Fetch quarterly statements from Yahoo Finance (fallback) for a liquid universe."""
    from alphadesk.collectors.yahoo_fundamentals import fetch_yahoo_stock

    cfg = settings.fundamentals
    limit = int(limit if limit is not None else cfg.yahoo_default_limit)
    min_at20 = float(cfg.yahoo_min_at20_cr if min_at20_cr is None else min_at20_cr)
    pause = float(cfg.yahoo_pause_s if pause_s is None else pause_s)
    today = now_ist().date()
    t0 = time.monotonic()

    with engine.begin() as conn:
        src = _get_source_id(conn, "YAHOO_FINANCE_QUARTERLY")
        run_id = _log_run_start(conn, src, "import_results_yahoo", None)

    try:
        if symbols:
            syms = [s.strip().upper() for s in symbols if s.strip()]
        else:
            with engine.connect() as conn:
                latest_dt = conn.execute(select(func.max(StockIndicatorDaily.trade_date))).scalar_one_or_none()
                if latest_dt is None:
                    syms = []
                else:
                    q = (
                        select(Stock.symbol)
                        .join(StockIndicatorDaily, StockIndicatorDaily.stock_id == Stock.stock_id)
                        .where(
                            StockIndicatorDaily.trade_date == latest_dt,
                            StockIndicatorDaily.at20_cr >= min_at20,
                            Stock.is_active.is_(True),
                            Stock.is_etf_or_reit.is_(False),
                            Stock.series.in_(settings.breadth.mainboard_series),
                        )
                        .order_by(StockIndicatorDaily.at20_cr.desc())
                        .limit(limit)
                    )
                    syms = [r[0] for r in conn.execute(q).all()]
            if skip_existing:
                with engine.connect() as conn:
                    have = set(
                        conn.execute(
                            select(Stock.symbol)
                            .join(FinancialResult, FinancialResult.stock_id == Stock.stock_id)
                            .where(FinancialResult.source_id == src)
                            .distinct()
                        )
                        .scalars()
                        .all()
                    )
                syms = [s for s in syms if s not in have]

        with engine.connect() as conn:
            sym_map = {
                str(sym).upper(): int(sid)
                for sym, sid in conn.execute(select(Stock.symbol, Stock.stock_id)).all()
            }

        requested = len(syms)
        fetched = 0
        with_quarters = 0
        rows_up = 0
        events_up = 0
        no_data = 0
        errors = 0
        consecutive = 0
        aborted = False
        error_samples: list[str] = []
        unknown: list[str] = []
        _stream = _yahoo_fetch_stream(
            syms, sym_map, fetch_yahoo_stock, today=today, pause=pause
        )
        for i, sym, sid, data, exc in _stream:
            if sid is None:
                unknown.append(sym)
                continue
            if exc is not None:  # network / rate limit
                errors += 1
                consecutive += 1
                if len(error_samples) < 12:
                    error_samples.append(f"{sym}: {type(exc).__name__}: {str(exc)[:140]}")
                if consecutive >= 30:
                    aborted = True
                    _stream.close()
                    break
                time.sleep(pause * (3.0 if consecutive >= 5 else 1.0))
                continue

            fetched += 1
            consecutive = 0
            if data.get("errors"):
                errors += 1
                if len(error_samples) < 12:
                    error_samples.append(f"{sym}: {data['errors'][0]}")
            quarters = data.get("quarters") or []
            future = data.get("future_dates") or []
            now = now_ist()
            fin_rows: list[dict[str, Any]] = []
            for qrow in quarters:
                pe = qrow["period_end"]
                fin_rows.append(
                    {
                        "stock_id": sid,
                        "period_end": pe,
                        "fy_label": fy_quarter_info(pe)[2],
                        "basis": "CONSOLIDATED",
                        "revenue_cr": qrow["revenue_cr"],
                        "op_profit_cr": qrow["op_profit_cr"],
                        "opm_pct": compute_opm(qrow["op_profit_cr"], qrow["revenue_cr"]),
                        "net_profit_cr": qrow["net_profit_cr"],
                        "eps": qrow["eps"],
                        "sales_yoy_pct": None,
                        "profit_yoy_pct": None,
                        "profit_turn_flag": None,
                        "filed_date": qrow["filed_date"],
                        "filed_at": None,
                        "post_move_pct": None,
                        "source_id": src,
                        "updated_at": now,
                    }
                )
            if quarters:
                with_quarters += 1
            else:
                no_data += 1
            with engine.begin() as conn:
                if fin_rows:
                    rows_up += upsert_rows(
                        conn, FinancialResult.__table__, fin_rows, conflict_cols=["stock_id", "period_end", "basis"]
                    )
                conn.execute(
                    delete(CorporateEvent).where(
                        CorporateEvent.stock_id == sid,
                        CorporateEvent.event_type == "EARNINGS",
                        CorporateEvent.event_date >= today,
                        CorporateEvent.source_id == src,
                    )
                )
                if future:
                    ev_rows = [
                        {
                            "stock_id": sid,
                            "event_date": d,
                            "event_type": "EARNINGS",
                            "title": "Expected earnings date (Yahoo Finance)",
                            "url": None,
                            "value_cr": None,
                            "source_id": src,
                            "updated_at": now,
                        }
                        for d in future
                    ]
                    events_up += upsert_rows(
                        conn, CorporateEvent.__table__, ev_rows, conflict_cols=["stock_id", "event_date", "event_type"]
                    )
            if i % 25 == 0 or i == requested:
                logger.info(
                    "[%d/%d] yahoo results: fetched=%d with_quarters=%d no_data=%d errors=%d rows=%d events=%d",
                    i, requested, fetched, with_quarters, no_data, errors, rows_up, events_up,
                )

        deriv = recompute_result_derivatives(engine)
        sf = recompute_sector_fundamentals(engine, settings)

        partial = aborted or errors > 0 or no_data > 0 or bool(unknown)
        status = "PARTIAL" if partial else "SUCCESS"
        msg_parts: list[str] = []
        if aborted:
            msg_parts.append("aborted after 30 consecutive fetch errors")
        if errors:
            msg_parts.append(f"{errors} fetch/parse issue(s)")
        if no_data:
            msg_parts.append(f"{no_data} symbol(s) had no usable quarterly statement")
        if unknown:
            msg_parts.append(f"{len(unknown)} unknown symbol(s)")
        with engine.begin() as conn:
            _log_run_end(
                conn,
                run_id,
                t0,
                status,
                rows_in=fetched,
                rows_upserted=rows_up + events_up,
                rows_rejected=len(unknown),
                error_message="; ".join(msg_parts)[:900] if msg_parts else None,
            )
        return {
            "requested": requested,
            "fetched": fetched,
            "with_quarters": with_quarters,
            "no_data": no_data,
            "rows_upserted": rows_up,
            "events_upserted": events_up,
            "errors": errors,
            "aborted": aborted,
            "unknown_symbols": unknown,
            "error_samples": error_samples,
            "derived": deriv,
            "sector_rows": sf.get("sector_fundamental_rows", 0),
        }
    except Exception as exc:
        logger.exception("run_yahoo_results_import failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc)[:900])
        raise


# ============================================================================
# Phase 4 — Institutional Flows (flow_v1.0)
# ============================================================================


def _last_completed_session(conn: Connection, now: datetime | None = None) -> date | None:
    """Latest NSE trading session whose EOD data should exist at ``now`` (20:00 IST cutoff)."""
    now = now or now_ist()
    cutoff = now.date() if now.hour >= 20 else now.date() - timedelta(days=1)
    row = conn.execute(
        select(func.max(MarketCalendar.cal_date)).where(
            MarketCalendar.is_trading_day.is_(True), MarketCalendar.cal_date <= cutoff
        )
    ).scalar_one_or_none()
    return row


def _refresh_institutional_flows_freshness(
    conn: Connection,
    settings: Settings,
    *,
    extra: dict[str, Any] | None = None,
    error: str | None = None,
) -> None:
    """Refresh ``dataset_freshness.institutional_flows`` from stored cash-flow rows."""
    src_nse = _get_source_id(conn, "NSE_FII_DII_CASH")
    cadence = "Trading days ~18:30–20:00 IST"
    total = int(conn.execute(select(func.count()).select_from(InstitutionalFlowDaily)).scalar_one())
    token = bool((os.getenv("UPSTOX_ANALYTICS_TOKEN") or "").strip())

    if total == 0:
        details: dict[str, Any] = {
            "note": "No FII/DII cash rows yet. Run `alphadesk sync-flows` on a trading evening after ~19:30 IST.",
            "upstox_configured": token,
        }
        if extra:
            details.update(extra)
        _update_freshness(
            conn,
            "institutional_flows",
            "FII / DII Daily Cash (NSE provisional)",
            src_nse,
            "Update Failed" if error else "Unavailable",
            cadence,
            latest_data_date=None,
            row_count=0,
            warning_count=1 if error else 0,
            details={**details, **({"error": error} if error else {})},
            succeeded=False,
        )
        return

    seg_rows = conn.execute(
        select(
            InstitutionalFlowDaily.segment,
            func.count(),
            func.min(InstitutionalFlowDaily.trade_date),
            func.max(InstitutionalFlowDaily.trade_date),
        ).group_by(InstitutionalFlowDaily.segment)
    ).all()
    segments: dict[str, dict[str, Any]] = {}
    for seg, cnt, mn, mx in seg_rows:
        segments[str(seg)] = {
            "rows": int(cnt),
            "first_date": mn.isoformat() if mn else None,
            "latest_date": mx.isoformat() if mx else None,
        }
    primary = NSE_SEGMENT_COMBINED if NSE_SEGMENT_COMBINED in segments else (UPSTOX_SEGMENT_NSE if UPSTOX_SEGMENT_NSE in segments else seg_rows[0][0])
    latest_date = conn.execute(
        select(func.max(InstitutionalFlowDaily.trade_date)).where(InstitutionalFlowDaily.segment == primary)
    ).scalar_one_or_none()
    latest_rows = conn.execute(
        select(
            InstitutionalFlowDaily.category,
            InstitutionalFlowDaily.buy_cr,
            InstitutionalFlowDaily.sell_cr,
            InstitutionalFlowDaily.net_cr,
            InstitutionalFlowDaily.is_provisional,
        ).where(
            InstitutionalFlowDaily.segment == primary,
            InstitutionalFlowDaily.trade_date == latest_date,
        )
    ).all()
    latest = {
        str(cat): {
            "trade_date": latest_date.isoformat() if latest_date else None,
            "buy_cr": float(buy_v),
            "sell_cr": float(sell_v),
            "net_cr": float(net_v),
            "is_provisional": bool(prov),
        }
        for cat, buy_v, sell_v, net_v, prov in latest_rows
    }

    expected = _last_completed_session(conn)
    missing_cats = [c for c in ("FII", "DII") if c not in latest]
    if error:
        status = "Update Failed"
    elif expected is None:
        status = "Latest Available"
    elif latest_date is not None and latest_date >= expected:
        status = "Current"
    elif expected is not None and latest_date is not None and (expected - latest_date).days <= 5:
        status = "Pending Update"
    else:
        status = "Delayed"

    note = (
        "NSE's free fiidiiTradeReact endpoint serves the latest session only, so combined provisional cash "
        "history accumulates one session per sync."
    )
    if UPSTOX_SEGMENT_NSE in segments:
        note += " Upstox NSE-cash history is stored separately as segment NSE_CASH and is never blended with the combined series."
    details = {
        "primary_segment": primary,
        "segments": segments,
        "latest": latest,
        "expected_session": expected.isoformat() if expected else None,
        "upstox_configured": token,
        "formula_version": settings.flows.formula_version,
        "note": note,
    }
    if extra:
        details.update(extra)
    if error:
        details["error"] = error
    _update_freshness(
        conn,
        "institutional_flows",
        "FII / DII Daily Cash (NSE provisional)",
        src_nse,
        status,
        cadence,
        latest_data_date=latest_date,
        row_count=total,
        warning_count=len(missing_cats) + (1 if error else 0),
        details=details,
        succeeded=(not error and total > 0),
    )


def _refresh_fpi_sector_freshness(
    conn: Connection,
    settings: Settings,
    *,
    extra: dict[str, Any] | None = None,
    error: str | None = None,
) -> None:
    """Refresh ``dataset_freshness.fpi_sector_flows`` from stored NSDL fortnight rows."""
    cfg = settings.flows
    src_nsdl = _get_source_id(conn, "NSDL_FPI_SECTOR")
    cadence = "Fortnightly (1st–15th & 16th–end; published with a lag)"
    total = int(conn.execute(select(func.count()).select_from(FpiSectorFlow)).scalar_one())
    if total == 0:
        details: dict[str, Any] = {
            "note": "No NSDL FPI sector rows yet. Run `alphadesk sync-flows` or import a tidy CSV/Excel/HTML with `alphadesk import-fpi-sectors <file>`.",
            "formula_version": cfg.formula_version,
            "taxonomy": "23-sector NSDL/BSE taxonomy beginning 30 Apr 2022",
        }
        if extra:
            details.update(extra)
        if error:
            details["error"] = error
        _update_freshness(
            conn,
            "fpi_sector_flows",
            "NSDL Fortnightly FPI Sector Flows & AUC",
            src_nsdl,
            "Update Failed" if error else "Unavailable",
            cadence,
            latest_data_date=None,
            row_count=0,
            warning_count=1 if error else 0,
            details=details,
            succeeded=False,
        )
        return

    n_periods = int(
        conn.execute(
            select(func.count(func.distinct(FpiSectorFlow.period_end))).select_from(FpiSectorFlow)
        ).scalar_one()
    )
    first_end, latest_end = conn.execute(
        select(func.min(FpiSectorFlow.period_end), func.max(FpiSectorFlow.period_end))
    ).one()
    latest_rows = conn.execute(
        select(
            FpiSectorFlow.sector_name,
            FpiSectorFlow.period_start,
            FpiSectorFlow.row_type,
            FpiSectorFlow.net_equity_cr,
            FpiSectorFlow.net_total_cr,
            FpiSectorFlow.auc_equity_cr,
            FpiSectorFlow.auc_total_cr,
        ).where(FpiSectorFlow.period_end == latest_end)
    ).all()
    latest_start = min((r.period_start for r in latest_rows if r.period_start), default=None)
    sector_rows = [r for r in latest_rows if r.row_type == "SECTOR"]
    total_row = next((r for r in latest_rows if r.row_type == "TOTAL"), None)
    other_row = next((r for r in latest_rows if r.row_type == "OTHER"), None)
    latest_totals: dict[str, Any] = {}
    if total_row is not None:
        latest_totals = {
            "auc_total_cr": total_row.auc_total_cr,
            "auc_equity_cr": total_row.auc_equity_cr,
            "net_total_cr": total_row.net_total_cr,
            "net_equity_cr": total_row.net_equity_cr,
        }
    elif sector_rows:
        latest_totals = {
            "auc_total_cr": round(sum(float(r.auc_total_cr) for r in sector_rows if r.auc_total_cr is not None), 2) if any(r.auc_total_cr is not None for r in sector_rows) else None,
            "auc_equity_cr": round(sum(float(r.auc_equity_cr) for r in sector_rows if r.auc_equity_cr is not None), 2) if any(r.auc_equity_cr is not None for r in sector_rows) else None,
            "net_total_cr": round(sum(float(r.net_total_cr) for r in sector_rows if r.net_total_cr is not None), 2) if any(r.net_total_cr is not None for r in sector_rows) else None,
            "net_equity_cr": round(sum(float(r.net_equity_cr) for r in sector_rows if r.net_equity_cr is not None), 2) if any(r.net_equity_cr is not None for r in sector_rows) else None,
        }

    bt_rows = conn.execute(
        select(
            FpiSectorBacktest.signal,
            FpiSectorBacktest.horizon,
            FpiSectorBacktest.observations,
            FpiSectorBacktest.fortnights,
            FpiSectorBacktest.avg_sector_return_pct,
            FpiSectorBacktest.avg_benchmark_return_pct,
            FpiSectorBacktest.avg_excess_return_pct,
            FpiSectorBacktest.hit_rate_pct,
        )
    ).all()
    backtest = [
        {
            "signal": r.signal,
            "horizon": r.horizon,
            "observations": int(r.observations),
            "fortnights": int(r.fortnights),
            "avg_sector_return_pct": r.avg_sector_return_pct,
            "avg_benchmark_return_pct": r.avg_benchmark_return_pct,
            "avg_excess_return_pct": r.avg_excess_return_pct,
            "hit_rate_pct": r.hit_rate_pct,
        }
        for r in sorted(bt_rows, key=lambda x: (x.signal != "BUY", x.horizon != "SAME"))
    ]

    status = "Update Failed" if error else "Latest Available"
    missing_sectors = [s for s in FPI_SECTOR_NAMES if s not in {r.sector_name for r in sector_rows}]
    details = {
        "formula_version": cfg.formula_version,
        "periods": n_periods,
        "first_period_end": first_end.isoformat() if first_end else None,
        "latest_period_start": latest_start.isoformat() if latest_start else None,
        "latest_period_end": latest_end.isoformat() if latest_end else None,
        "sectors_this_period": len(sector_rows),
        "missing_sectors": missing_sectors,
        "latest_totals": latest_totals,
        "latest_others": {
            "auc_total_cr": other_row.auc_total_cr if other_row else None,
            "net_equity_cr": other_row.net_equity_cr if other_row else None,
            "net_total_cr": other_row.net_total_cr if other_row else None,
        },
        "taxonomy": "23-sector NSDL/BSE taxonomy; history backfilled from the first fortnight in this taxonomy (30 Apr 2022)",
        "backtest": {
            "threshold_cr": cfg.backtest_threshold_cr,
            "mapped_sectors": [s for s in FPI_SECTOR_NAMES if s in FPI_BACKTEST_INDEX_MAP],
            "mapped_index_symbols": sorted(set(FPI_BACKTEST_INDEX_MAP.values())),
            "rows": backtest,
        },
    }
    if extra:
        details.update(extra)
    if error:
        details["error"] = error
    _update_freshness(
        conn,
        "fpi_sector_flows",
        "NSDL Fortnightly FPI Sector Flows & AUC",
        src_nsdl,
        status,
        cadence,
        latest_data_date=latest_end,
        row_count=total,
        warning_count=len(missing_sectors) + (1 if error else 0),
        details=details,
        succeeded=(not error and total > 0),
    )


def recompute_flow_derivatives(
    engine: Engine,
    settings: Settings,
    *,
    refresh_freshness: bool = True,
) -> dict[str, Any]:
    """Recompute flow_v1.0 derivatives: sector streaks, trailing 12-fortnight net, backtest."""
    cfg = settings.flows
    now = now_ist()
    with engine.connect() as conn:
        rows = conn.execute(
            select(
                FpiSectorFlow.period_end,
                FpiSectorFlow.sector_name,
                FpiSectorFlow.period_start,
                FpiSectorFlow.row_type,
                FpiSectorFlow.net_equity_cr,
            ).order_by(FpiSectorFlow.period_end, FpiSectorFlow.display_order)
        ).all()
        spans = {pe: ps for pe, _name, ps, _rt, _net in rows}
        periods = sorted(spans)
        sector_names = {name for _pe, name, _ps, rt, _net in rows if rt == "SECTOR"}
        sectors_present = [s for s in FPI_SECTOR_NAMES if s in sector_names]
        values = {
            (pe, name): net
            for pe, name, _ps, rt, net in rows
            if rt == "SECTOR"
        }
        row_keys = [(pe, name, rt) for pe, name, _ps, rt, _net in rows]

        returns: dict[tuple[date, str], float | None] = {}
        index_closes: dict[str, list[tuple[date, float]]] = {}
        mapped_present = [s for s in FPI_SECTOR_NAMES if s in FPI_BACKTEST_INDEX_MAP and s in sector_names]
        if periods and mapped_present:
            symbols = sorted({FPI_BACKTEST_INDEX_MAP[s] for s in mapped_present})
            win_start = min(spans.values()) - timedelta(days=14)
            win_end = max(periods)
            idx_rows = conn.execute(
                select(IndexMaster.symbol, IndexDaily.trade_date, IndexDaily.close)
                .join(IndexDaily, IndexDaily.index_id == IndexMaster.index_id)
                .where(
                    IndexMaster.symbol.in_(symbols),
                    IndexDaily.trade_date >= win_start,
                    IndexDaily.trade_date <= win_end,
                )
                .order_by(IndexMaster.symbol, IndexDaily.trade_date)
            ).all()
            for sym, dt_, close in idx_rows:
                if close is None:
                    continue
                index_closes.setdefault(str(sym), []).append((dt_, float(close)))

            def _close_on_or_before(series: list[tuple[date, float]] | None, target: date) -> float | None:
                if not series:
                    return None
                pos = bisect_right(series, (target, float("inf"))) - 1
                if pos < 0:
                    return None
                return series[pos][1]

            for p in periods:
                ps = spans[p]
                prev_day = ps - timedelta(days=1)
                for sector in mapped_present:
                    series = index_closes.get(FPI_BACKTEST_INDEX_MAP[sector])
                    c0 = _close_on_or_before(series, prev_day)
                    c1 = _close_on_or_before(series, p)
                    if c0 is not None and c1 is not None and c0 > 0:
                        returns[(p, sector)] = round((c1 / c0 - 1.0) * 100.0, 4)

    streak_map = compute_streak_and_cum(
        periods, values, sectors_present, window=cfg.cum_window_fortnights
    )
    backtest = compute_fpi_backtest(
        periods,
        values,
        returns,
        threshold_cr=cfg.backtest_threshold_cr,
        mapped_sectors=mapped_present,
    )

    updates: list[dict[str, Any]] = []
    for pe, name, row_type in row_keys:
        if row_type == "SECTOR":
            streak_len, streak_dir, cum = streak_map.get((pe, name), (0, 0, None))
        else:
            streak_len, streak_dir, cum = None, None, None
        updates.append(
            {
                "period_end": pe,
                "sector_name": name,
                "equity_streak_len": streak_len,
                "equity_streak_dir": streak_dir,
                "cum_6m_net_equity_cr": cum,
            }
        )

    if updates:
        # ORM bulk UPDATE by primary key (composite period_end + sector_name),
        # mirroring recompute_result_derivatives: one executemany
        # instead of one UPDATE round-trip per sector-period row (~550 to
        # Neon). Core connection.execute would treat the list as a plain
        # executemany SET without a WHERE clause.
        from sqlalchemy.orm import Session

        with Session(engine) as session:
            session.execute(update(FpiSectorFlow), updates)
            session.commit()

    with engine.begin() as conn:
        conn.execute(delete(FpiSectorBacktest))
        if periods:
            bt_rows = [
                {
                    "signal": b["signal"],
                    "horizon": b["horizon"],
                    "as_of_period_end": max(periods),
                    "threshold_cr": float(b["threshold_cr"]),
                    "observations": int(b["observations"]),
                    "fortnights": int(b["fortnights"]),
                    "mapped_sectors": int(b["mapped_sectors"]),
                    "avg_sector_return_pct": b["avg_sector_return_pct"],
                    "avg_benchmark_return_pct": b["avg_benchmark_return_pct"],
                    "avg_excess_return_pct": b["avg_excess_return_pct"],
                    "hit_rate_pct": b["hit_rate_pct"],
                    "formula_version": cfg.formula_version,
                    "computed_at": now,
                }
                for b in backtest
            ]
            conn.execute(FpiSectorBacktest.__table__.insert(), bt_rows)
        if refresh_freshness:
            _refresh_fpi_sector_freshness(conn, settings)
            _refresh_institutional_flows_freshness(conn, settings)

    return {
        "periods": len(periods),
        "rows": len(row_keys),
        "updated": len(updates),
        "backtest_rows": 4 if periods else 0,
        "mapped_sectors": len(mapped_present),
        "backtest_observations": {
            f"{b['signal']}_{b['horizon']}": int(b["observations"]) for b in backtest
        },
        "formula_version": cfg.formula_version,
    }


def run_sync_fii_dii(
    engine: Engine,
    settings: Settings,
    *,
    refresh: bool = False,
    run_date: date | None = None,
    fetch_upstox: bool = True,
) -> dict[str, Any]:
    """Sync NSE combined provisional FII/DII cash (latest session) and optional Upstox NSE cash."""
    cfg = settings.flows
    today = run_date or now_ist().date()
    with engine.begin() as conn:
        seed_reference_tables(conn)
        src_nse = _get_source_id(conn, "NSE_FII_DII_CASH")
        run_id = _log_run_start(conn, src_nse, "sync_nse_fii_dii", today)

    t0 = time.monotonic()
    client = _make_client(settings)
    nse_rows: list[dict[str, Any]] = []
    nse_error: str | None = None
    try:
        nse_rows = fetch_nse_fii_dii(client, cfg, on_date=today, refresh=refresh)
        now = now_ist()
        db_rows = [
            {
                "trade_date": r["trade_date"],
                "category": r["category"],
                "segment": r["segment"],
                "buy_cr": r["buy_cr"],
                "sell_cr": r["sell_cr"],
                "net_cr": r["net_cr"],
                "is_provisional": r["is_provisional"],
                "source_id": src_nse,
                "updated_at": now,
            }
            for r in nse_rows
        ]
        with engine.begin() as conn:
            upserted = upsert_rows(
                conn,
                InstitutionalFlowDaily.__table__,
                db_rows,
                conflict_cols=["trade_date", "category", "segment"],
            )
            _log_run_end(conn, run_id, t0, "SUCCESS", rows_in=len(nse_rows), rows_upserted=upserted)
    except Exception as exc:  # noqa: BLE001 - surface via freshness + CLI summary
        logger.exception("sync_nse_fii_dii failed")
        nse_error = str(exc)
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc)[:1000])

    token = (os.getenv("UPSTOX_ANALYTICS_TOKEN") or "").strip()
    upstox_rows = 0
    upstox_error: str | None = None
    if fetch_upstox and token:
        with engine.begin() as conn:
            src_up = _get_source_id(conn, "UPSTOX_FII_DII")
            run_up = _log_run_start(conn, src_up, "sync_upstox_cash", today)
        t1 = time.monotonic()
        try:
            all_up: list[dict[str, Any]] = []
            for i, cat in enumerate(("FII", "DII")):
                if i:
                    time.sleep(0.5)
                all_up.extend(fetch_upstox_cash(cfg, token, cat))
            now = now_ist()
            db_up = [
                {
                    "trade_date": r["trade_date"],
                    "category": r["category"],
                    "segment": r["segment"],
                    "buy_cr": r["buy_cr"],
                    "sell_cr": r["sell_cr"],
                    "net_cr": r["net_cr"],
                    "is_provisional": r["is_provisional"],
                    "source_id": src_up,
                    "updated_at": now,
                }
                for r in all_up
            ]
            with engine.begin() as conn:
                upserted_up = upsert_rows(
                    conn,
                    InstitutionalFlowDaily.__table__,
                    db_up,
                    conflict_cols=["trade_date", "category", "segment"],
                )
                _log_run_end(
                    conn, run_up, t1, "SUCCESS", rows_in=len(all_up), rows_upserted=upserted_up
                )
                upstox_rows = len(all_up)
        except Exception as exc:  # noqa: BLE001 - optional path, never blocks NSE data
            upstox_error = str(exc)
            logger.warning("Upstox FII/DII sync failed: %s", exc)
            with engine.begin() as conn:
                _log_run_end(conn, run_up, t1, "FAILED", error_message=str(exc)[:1000])

    with engine.begin() as conn:
        _refresh_institutional_flows_freshness(
            conn,
            settings,
            extra={
                "last_sync": {
                    "run_date": today.isoformat(),
                    "nse_rows": len(nse_rows),
                    "upstox_rows": upstox_rows,
                    "upstox_error": upstox_error,
                }
            },
            error=nse_error,
        )

    latest = max((r["trade_date"] for r in nse_rows), default=None)
    return {
        "nse_rows": len(nse_rows),
        "nse_trade_date": latest.isoformat() if latest else None,
        "nse_categories": sorted({r["category"] for r in nse_rows}),
        "nse_latest": {
            r["category"]: {"buy_cr": r["buy_cr"], "sell_cr": r["sell_cr"], "net_cr": r["net_cr"]}
            for r in nse_rows
        },
        "upstox_configured": bool(token),
        "upstox_rows": upstox_rows,
        "upstox_error": upstox_error,
        "error": nse_error,
    }


def run_sync_nsdl_fpi(
    engine: Engine,
    settings: Settings,
    *,
    since: date | None = None,
    limit: int | None = None,
    refresh: bool = False,
    run_date: date | None = None,
) -> dict[str, Any]:
    """Backfill/sync NSDL fortnightly FPI sector flows since ``since`` (default 30 Apr 2022)."""
    cfg = settings.flows
    today = run_date or now_ist().date()
    since_date = since or cfg.fpi_since
    with engine.begin() as conn:
        seed_reference_tables(conn)
        src_nsdl = _get_source_id(conn, "NSDL_FPI_SECTOR")
        run_id = _log_run_start(conn, src_nsdl, "sync_nsdl_fpi_sector", today)

    t0 = time.monotonic()
    client = _make_client(settings)
    imported: list[str] = []
    failed: dict[str, str] = {}
    rows_upserted = 0
    options_count = 0
    targets_count = 0
    aborted = False
    outer_error: str | None = None
    try:
        options = fetch_fortnight_options(client, cfg, on_date=today, refresh=refresh)
        options_count = len(options)
        with engine.connect() as conn:
            existing = set(
                conn.execute(select(FpiSectorFlow.period_end).distinct()).scalars().all()
            )
        targets = fortnights_to_sync(
            options,
            since=since_date,
            existing_periods=existing,
            limit=limit,
            refresh=refresh,
        )
        targets_count = len(targets)
        for idx, ref in enumerate(targets, start=1):
            try:
                parsed = fetch_fortnight_data(client, cfg, ref, refresh=refresh, expected_sectors=23)
                if ref.get("period_end") and parsed.period_end != ref["period_end"]:
                    logger.warning(
                        "NSDL %s header period_end %s differs from filename date %s; using header",
                        ref["filename"], parsed.period_end, ref["period_end"],
                    )
                now = now_ist()
                db_rows = [
                    {
                        "period_end": parsed.period_end,
                        "sector_name": r["sector_name"],
                        "period_start": parsed.period_start,
                        "row_type": r["row_type"],
                        "display_order": r["display_order"],
                        "net_equity_cr": r["net_equity_cr"],
                        "net_debt_cr": r["net_debt_cr"],
                        "net_hybrid_cr": r["net_hybrid_cr"],
                        "net_total_cr": r["net_total_cr"],
                        "auc_equity_cr": r["auc_equity_cr"],
                        "auc_debt_cr": r["auc_debt_cr"],
                        "auc_hybrid_cr": r["auc_hybrid_cr"],
                        "auc_total_cr": r["auc_total_cr"],
                        "equity_streak_len": None,
                        "equity_streak_dir": None,
                        "cum_6m_net_equity_cr": None,
                        "source_id": src_nsdl,
                        "updated_at": now,
                    }
                    for r in parsed.rows
                ]
                with engine.begin() as conn:
                    up = upsert_rows(
                        conn,
                        FpiSectorFlow.__table__,
                        db_rows,
                        conflict_cols=["period_end", "sector_name"],
                    )
                rows_upserted += up
                imported.append(parsed.period_end.isoformat())
            except SourceBlockedError as exc:
                failed[ref["filename"]] = f"blocked: {exc}"
                aborted = True
                break
            except Exception as exc:  # noqa: BLE001 - record per-file failure, keep going politely
                logger.warning("NSDL %s failed: %s", ref["filename"], exc)
                failed[ref["filename"]] = str(exc)[:300]
                time.sleep(1.0)
            if idx % 10 == 0 or idx == targets_count:
                logger.info(
                    "NSDL FPI sync [%d/%d]: imported=%d failed=%d rows=%d",
                    idx, targets_count, len(imported), len(failed), rows_upserted,
                )

        if failed and not imported and targets_count:
            status = "FAILED"
        elif failed or (aborted and targets_count and len(imported) < targets_count):
            status = "PARTIAL"
        else:
            status = "SUCCESS"
        with engine.begin() as conn:
            _log_run_end(
                conn,
                run_id,
                t0,
                status,
                rows_in=targets_count,
                rows_upserted=rows_upserted,
                rows_rejected=len(failed),
                error_message=(
                    f"{len(failed)} fortnight file(s) failed: {', '.join(list(failed)[:5])}"
                    if failed
                    else None
                ),
            )
    except Exception as exc:  # noqa: BLE001
        logger.exception("sync_nsdl_fpi_sector failed")
        outer_error = str(exc)
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc)[:1000])

    # Derived metrics are cheap; always recompute after a sync attempt.
    with engine.begin() as conn:
        src_eng = _get_source_id(conn, "ALPHADESK_FLOWS_ENGINE")
        run_eng = _log_run_start(conn, src_eng, "recompute_flow_derivatives", today)
    t_eng = time.monotonic()
    try:
        derived = recompute_flow_derivatives(engine, settings, refresh_freshness=False)
        with engine.begin() as conn:
            _log_run_end(conn, run_eng, t_eng, "SUCCESS", rows_in=derived["periods"], rows_upserted=derived["rows"])
    except Exception as exc:  # noqa: BLE001
        logger.exception("recompute_flow_derivatives failed")
        outer_error = outer_error or str(exc)
        with engine.begin() as conn:
            _log_run_end(conn, run_eng, t_eng, "FAILED", error_message=str(exc)[:1000])
    with engine.begin() as conn:
        _refresh_fpi_sector_freshness(
            conn,
            settings,
            extra={
                "last_sync": {
                    "run_date": today.isoformat(),
                    "options": options_count,
                    "targets": targets_count,
                    "imported": imported,
                    "failed": failed,
                    "aborted": aborted,
                }
            },
            error=outer_error,
        )
        _refresh_institutional_flows_freshness(conn, settings)

    all_periods = sorted(imported)
    return {
        "options": options_count,
        "targets": targets_count,
        "imported_periods": len(imported),
        "latest_imported": all_periods[-1] if all_periods else None,
        "rows_upserted": rows_upserted,
        "failed": failed,
        "aborted": aborted,
        "error": outer_error,
    }


def run_sync_flows(
    engine: Engine,
    settings: Settings,
    *,
    since: date | None = None,
    limit: int | None = None,
    refresh_fpi: bool = False,
    refresh_nse: bool = False,
) -> dict[str, Any]:
    """Sync both flow datasets: NSE FII/DII cash (latest) + NSDL fortnightly FPI sectors."""
    fii = run_sync_fii_dii(engine, settings, refresh=refresh_nse)
    fpi = run_sync_nsdl_fpi(engine, settings, since=since, limit=limit, refresh=refresh_fpi)
    return {"fii_dii": fii, "fpi_sectors": fpi}


def run_manual_fpi_import(engine: Engine, settings: Settings, file_path: Any) -> dict[str, Any]:
    """Import a tidy CSV/Excel or saved NSDL HTML file, then recompute all flow derivatives."""
    with engine.begin() as conn:
        seed_reference_tables(conn)
        src_manual = _get_source_id(conn, "MANUAL_FPI_UPLOAD")
        run_id = _log_run_start(conn, src_manual, "import_manual_fpi", None)

    t0 = time.monotonic()
    try:
        groups = [dict(g) for g in read_fpi_upload_file(file_path)]
        groups.sort(key=lambda g: g["period_end"])
        with engine.connect() as conn:
            prior_end = conn.execute(select(func.max(FpiSectorFlow.period_end))).scalar_one_or_none()
            existing_starts: dict[date, date] = {
                pe: ps
                for pe, ps in conn.execute(
                    select(FpiSectorFlow.period_end, FpiSectorFlow.period_start).distinct()
                ).all()
            }

        all_rows: list[dict[str, Any]] = []
        period_ends: list[str] = []
        for g in groups:
            pe: date = g["period_end"]
            ps: date | None = g.get("period_start")
            if ps is None:
                if pe in existing_starts and existing_starts[pe] is not None:
                    # Re-import of an existing fortnight: keep its stored period_start.
                    ps = existing_starts[pe]
                elif prior_end is not None and 0 < (pe - prior_end).days <= 40:
                    ps = prior_end + timedelta(days=1)
                else:
                    raise FlowParseError(
                        f"period_start missing for {pe}: add a period_start column or import the preceding fortnight first"
                    )
            span_days = (pe - ps).days + 1
            if ps > pe or not (8 <= span_days <= 20):
                raise FlowParseError(f"Invalid fortnight range {ps} → {pe} ({span_days} days)")
            g["period_start"] = ps
            period_ends.append(pe.isoformat())
            prior_end = pe

            seen_names: set[str] = set()
            for r in g["rows"]:
                if r["sector_name"] in seen_names:
                    raise FlowParseError(f"Duplicate sector {r['sector_name']!r} for period_end {pe}")
                seen_names.add(r["sector_name"])
                all_rows.append({**r, "period_start": ps})
        if not all_rows:
            raise FlowParseError("Upload file contained no rows to import")

        now = now_ist()
        db_rows = [
            {
                "period_end": r["period_end"],
                "sector_name": r["sector_name"],
                "period_start": r["period_start"],
                "row_type": r["row_type"],
                "display_order": r["display_order"],
                "net_equity_cr": r["net_equity_cr"],
                "net_debt_cr": r["net_debt_cr"],
                "net_hybrid_cr": r["net_hybrid_cr"],
                "net_total_cr": r["net_total_cr"],
                "auc_equity_cr": r["auc_equity_cr"],
                "auc_debt_cr": r["auc_debt_cr"],
                "auc_hybrid_cr": r["auc_hybrid_cr"],
                "auc_total_cr": r["auc_total_cr"],
                "equity_streak_len": None,
                "equity_streak_dir": None,
                "cum_6m_net_equity_cr": None,
                "source_id": src_manual,
                "updated_at": now,
            }
            for r in all_rows
        ]
        with engine.begin() as conn:
            up = upsert_rows(
                conn,
                FpiSectorFlow.__table__,
                db_rows,
                conflict_cols=["period_end", "sector_name"],
            )
            _log_run_end(conn, run_id, t0, "SUCCESS", rows_in=len(all_rows), rows_upserted=up)

        derived = recompute_flow_derivatives(engine, settings, refresh_freshness=False)
        with engine.begin() as conn:
            _refresh_fpi_sector_freshness(
                conn,
                settings,
                extra={
                    "last_import": {
                        "file": str(getattr(file_path, "name", file_path)),
                        "period_ends": period_ends,
                        "rows": len(all_rows),
                        "source": "MANUAL_FPI_UPLOAD",
                    }
                },
            )
            _refresh_institutional_flows_freshness(conn, settings)
        return {
            "periods": len(period_ends),
            "period_ends": period_ends,
            "rows_upserted": up,
            "derived": derived,
        }
    except Exception as exc:
        logger.exception("run_manual_fpi_import failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc)[:1000])
            _refresh_fpi_sector_freshness(conn, settings, error=str(exc))
        raise


def _concalls_summariser(settings: Settings):
    """Return (summariser_fn, upgrade_extractive) for con-call transcripts."""
    if not settings.llm.enabled:
        return None, False
    llm_cfg = settings.llm

    def summariser(text: str, ctx: dict[str, Any] | None) -> dict[str, Any] | None:
        llm_result = llm_summary(text, llm_cfg, context=ctx)
        if llm_result is not None:
            return llm_result
        # Fall back to deterministic extraction; sync only replaces an
        # existing summary when the new result is method="llm".
        return extractive_summary(text)

    return summariser, True


def run_sync_concalls(
    engine: Engine,
    settings: Settings,
    *,
    days: int = 45,
    end: date | None = None,
    summarise: bool = True,
    max_summaries: int = 40,
) -> dict[str, Any]:
    """Sync earnings con-calls from NSE announcements (Wave B3).

    Fail-soft: a blocked/failed fetch logs the run, marks freshness
    "Update Failed" and returns the error instead of raising, so a daily
    chain is never broken by NSE WAF mood. Prior rows are kept.

    When an LLM key/model is configured (``settings.llm.enabled``), transcript
    summaries are generated by the LLM with extractive fallback, and existing
    extractive summaries are upgraded (within ``max_summaries`` per run).
    """
    end = end or now_ist().date()
    start = end - timedelta(days=max(1, days))
    with engine.begin() as conn:
        seed_reference_tables(conn)
        src = _get_source_id(conn, "NSE_ANNOUNCEMENTS")
        run_id = _log_run_start(conn, src, "sync_concalls", end)
    t0 = time.monotonic()
    summariser, upgrade_extractive = _concalls_summariser(settings)
    try:
        client = _make_client(settings)
        with engine.begin() as conn:
            res = sync_concalls(conn, client, start, end,
                                source_id=src, summarise=summarise,
                                max_summaries=max_summaries,
                                summariser=summariser,
                                upgrade_extractive=upgrade_extractive)
            total = int(conn.execute(select(func.count()).select_from(Concall)).scalar_one())
            latest = conn.execute(select(func.max(Concall.call_date))).scalar_one_or_none()
            _log_run_end(conn, run_id, t0, "SUCCESS",
                         rows_in=res["filings_matched"], rows_upserted=res["calls_upserted"])
            details = {k: res[k] for k in (
                "announcements_in", "filings_matched", "summaries_created",
                "summaries_upgraded", "skipped_unknown_symbol")}
            details["llm_enabled"] = settings.llm.enabled
            if settings.llm.enabled:
                details["llm_model"] = settings.llm.model
            _update_freshness(
                conn, "concalls", "Earnings Con-Calls (NSE announcements)", src,
                "Current", "Daily", latest_data_date=latest, row_count=total,
                details=details,
                succeeded=True,
            )
        return {
            **res,
            "total_calls": total,
            "window": f"{start}..{end}",
            "llm_enabled": settings.llm.enabled,
        }
    except Exception as exc:  # noqa: BLE001 - fail-soft by design
        logger.exception("run_sync_concalls failed (keeping prior data)")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc)[:1000])
            _update_freshness(
                conn, "concalls", "Earnings Con-Calls (NSE announcements)", src,
                "Update Failed", "Daily", details={"error": str(exc)[:500]},
            )
        return {"error": str(exc), "window": f"{start}..{end}"}


def run_summarize_concalls(
    engine: Engine,
    settings: Settings,
    *,
    limit: int = 40,
    refresh_pdf: bool = False,
) -> dict[str, Any]:
    """Backfill / upgrade summaries for stored con-calls (no announcements fetch)."""
    summariser, upgrade_extractive = _concalls_summariser(settings)
    if summariser is None:
        summariser = lambda text, _ctx: extractive_summary(text)
    with engine.begin() as conn:
        seed_reference_tables(conn)
        src = _get_source_id(conn, "NSE_ANNOUNCEMENTS")
        run_id = _log_run_start(conn, src, "summarize_concalls", now_ist().date())
    t0 = time.monotonic()
    try:
        client = _make_client(settings)
        with engine.begin() as conn:
            res = summarize_existing_concalls(
                conn, client, summariser=summariser, limit=limit,
                upgrade_extractive=upgrade_extractive, refresh_cache=refresh_pdf,
            )
            _log_run_end(
                conn, run_id, t0, "SUCCESS",
                rows_in=res["attempted"],
                rows_upserted=res["summaries_created"] + res["summaries_upgraded"],
            )
        return {**res, "llm_enabled": settings.llm.enabled}
    except Exception as exc:  # noqa: BLE001 - fail-soft maintenance command
        logger.exception("run_summarize_concalls failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc)[:1000])
        return {"error": str(exc)}


# --- Wave B: bulk/block deals + shareholding patterns -------------------------

def _refresh_deals_freshness(conn: Connection, *, error: str | None = None,
                             extra: dict[str, Any] | None = None) -> None:
    src = _get_source_id(conn, "NSE_BULK_BLOCK_DEALS")
    total, latest = conn.execute(
        select(func.count(), func.max(BulkBlockDeal.trade_date)).select_from(BulkBlockDeal)
    ).one()
    details: dict[str, Any] = {"rows": int(total)}
    if extra:
        details.update(extra)
    if error:
        details["error"] = error
    _update_freshness(
        conn, "bulk_block_deals", "NSE Bulk & Block Deals", src,
        "Update Failed" if error else ("Latest Available" if total else "Unavailable"),
        "Trading days after close",
        latest_data_date=latest, row_count=int(total),
        warning_count=1 if error else 0, details=details,
        succeeded=(not error and total > 0),
    )


def run_sync_deals(
    engine: Engine,
    settings: Settings,
    *,
    days: int = 7,
    start: date | None = None,
    end: date | None = None,
    refresh: bool = False,
    run_date: date | None = None,
) -> dict[str, Any]:
    """Sync NSE bulk + block deals for a date range (default: trailing ``days``).

    Primary path is the historical CSV download per deal type; if that is
    blocked/fails, falls back to the latest-day archive CSVs so at least the
    most recent session lands. Fail-soft: errors land in freshness + summary.
    """
    cfg = settings.flows
    today = run_date or now_ist().date()
    end_dt = end or today
    start_dt = start or (end_dt - timedelta(days=max(1, days) - 1))
    with engine.begin() as conn:
        seed_reference_tables(conn)
        src = _get_source_id(conn, "NSE_BULK_BLOCK_DEALS")
        run_id = _log_run_start(conn, src, "sync_bulk_block_deals", end_dt)

    t0 = time.monotonic()
    client = _make_client(settings)
    records: list[dict[str, Any]] = []
    errors: dict[str, str] = {}
    used_archive = False
    for deal_type in ("BULK", "BLOCK"):
        try:
            records.extend(fetch_deals_range(client, cfg, deal_type, start_dt, end_dt, refresh=refresh))
        except Exception as exc:  # noqa: BLE001 - fall back to latest-day archive
            logger.warning("Deals %s range fetch failed (%s); trying archive CSV", deal_type, exc)
            errors[deal_type] = str(exc)[:300]
            try:
                records.extend(
                    fetch_latest_deals_archive(client, cfg, deal_type, on_date=today, refresh=refresh)
                )
                used_archive = True
                errors.pop(deal_type, None)
            except Exception as exc2:  # noqa: BLE001
                errors[deal_type] = f"{errors[deal_type]}; archive: {exc2}"[:300]

    # Dedupe identical prints (range + archive overlap) before upsert.
    deduped: dict[tuple, dict[str, Any]] = {}
    for r in records:
        key = (r["trade_date"], r["deal_type"], r["symbol"], r["client_name"],
               r["side"], r["quantity"], r["price"])
        deduped[key] = r
    records = list(deduped.values())

    error = "; ".join(f"{k}: {v}" for k, v in errors.items()) if len(errors) == 2 else None
    upserted = 0
    unmatched = 0
    try:
        with engine.begin() as conn:
            by_symbol = {
                r.symbol: r.stock_id
                for r in conn.execute(select(Stock.symbol, Stock.stock_id)).all()
            }
            now = now_ist()
            db_rows = []
            for r in records:
                sid = by_symbol.get(r["symbol"])
                if sid is None:
                    unmatched += 1
                db_rows.append({**r, "stock_id": sid, "source_id": src, "updated_at": now})
            upserted = upsert_rows(
                conn, BulkBlockDeal.__table__, db_rows,
                conflict_cols=["trade_date", "deal_type", "symbol", "client_name",
                               "side", "quantity", "price"],
                update_cols=["stock_id", "security_name", "value_cr", "remarks",
                             "source_id", "updated_at"],
            )
            status = "FAILED" if error and not records else ("PARTIAL" if errors else "SUCCESS")
            _log_run_end(conn, run_id, t0, status, rows_in=len(records),
                         rows_upserted=upserted, rows_rejected=unmatched,
                         error_message=error)
            _refresh_deals_freshness(conn, error=error, extra={
                "last_sync": {"from": start_dt.isoformat(), "to": end_dt.isoformat(),
                              "rows": len(records), "unmatched_symbols": unmatched,
                              "used_archive_fallback": used_archive, "errors": errors},
            })
    except Exception as exc:  # noqa: BLE001
        logger.exception("sync_bulk_block_deals failed")
        error = str(exc)
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=error[:1000])
            _refresh_deals_freshness(conn, error=error)

    latest = max((r["trade_date"] for r in records), default=None)
    return {
        "from": start_dt.isoformat(), "to": end_dt.isoformat(),
        "rows_in": len(records), "rows_upserted": upserted,
        "bulk": sum(1 for r in records if r["deal_type"] == "BULK"),
        "block": sum(1 for r in records if r["deal_type"] == "BLOCK"),
        "unmatched_symbols": unmatched, "used_archive_fallback": used_archive,
        "latest_trade_date": latest.isoformat() if latest else None,
        "errors": errors, "error": error,
    }


def _latest_completed_quarter_end(today: date) -> date:
    """Most recent calendar quarter-end on/before today."""
    from calendar import monthrange

    q_month = ((today.month - 1) // 3) * 3 + 3
    candidate = date(today.year, q_month, monthrange(today.year, q_month)[1])
    if candidate <= today:
        return candidate
    prev_month = q_month - 3
    year = today.year if prev_month > 0 else today.year - 1
    prev_month = prev_month or 12
    return date(year, prev_month, monthrange(year, prev_month)[1])


def _refresh_shareholding_freshness(conn: Connection, *, error: str | None = None,
                                    extra: dict[str, Any] | None = None) -> None:
    src = _get_source_id(conn, "SCREENER_SHAREHOLDING")
    total, latest, stocks = conn.execute(
        select(func.count(), func.max(ShareholdingQuarterly.period_end),
               func.count(func.distinct(ShareholdingQuarterly.stock_id)))
        .select_from(ShareholdingQuarterly)
    ).one()
    details: dict[str, Any] = {"rows": int(total), "stocks_covered": int(stocks),
                               "mf_and_pledge": "not published by source; stored NULL"}
    if extra:
        details.update(extra)
    if error:
        details["error"] = error
    _update_freshness(
        conn, "shareholding", "Quarterly Shareholding Patterns", src,
        "Update Failed" if error else ("Latest Available" if total else "Unavailable"),
        "Quarterly (resumable sync)",
        latest_data_date=latest, row_count=int(total),
        warning_count=1 if error else 0, details=details,
        succeeded=(not error and total > 0),
    )


def run_sync_shareholding(
    engine: Engine,
    settings: Settings,
    *,
    symbols: list[str] | None = None,
    limit: int | None = None,
    min_at20_cr: float | None = None,
    pause_s: float | None = None,
    force: bool = False,
    run_date: date | None = None,
) -> dict[str, Any]:
    """Sync quarterly shareholding patterns (Screener), resumable + rate-limited.

    Universe defaults to the most liquid ``limit`` stocks by AT20 (latest
    indicators). Symbols already holding the latest completed quarter are
    skipped unless ``force`` — re-running after an interruption resumes.
    Per-symbol failures are recorded and skipped; a blocked streak aborts.
    """
    cfg = settings.flows
    today = run_date or now_ist().date()
    pause = cfg.shareholding_pause_s if pause_s is None else pause_s
    with engine.begin() as conn:
        seed_reference_tables(conn)
        src = _get_source_id(conn, "SCREENER_SHAREHOLDING")
        run_id = _log_run_start(conn, src, "sync_shareholding", today)

    t0 = time.monotonic()
    with engine.connect() as conn:
        if symbols:
            wanted = [s.strip().upper() for s in symbols if s.strip()]
            rows = conn.execute(
                select(Stock.stock_id, Stock.symbol).where(Stock.symbol.in_(wanted))
            ).all()
            order = {s: i for i, s in enumerate(wanted)}
            universe = sorted(rows, key=lambda r: order.get(r.symbol, 9999))
            unknown = sorted(set(wanted) - {r.symbol for r in rows})
        else:
            latest_ind = conn.execute(
                select(func.max(StockIndicatorDaily.trade_date))
            ).scalar_one_or_none()
            q = (
                select(Stock.stock_id, Stock.symbol)
                .join(StockIndicatorDaily, StockIndicatorDaily.stock_id == Stock.stock_id)
                .where(
                    StockIndicatorDaily.trade_date == latest_ind,
                    Stock.is_active.is_(True),
                    Stock.is_etf_or_reit.is_(False),
                    StockIndicatorDaily.at20_cr >= (min_at20_cr or cfg.shareholding_min_at20_cr),
                )
                .order_by(StockIndicatorDaily.at20_cr.desc())
                .limit(limit or cfg.shareholding_default_limit)
            )
            universe = conn.execute(q).all()
            unknown = []
        existing_latest: dict[int, date] = {}
        if universe:
            existing_latest = {
                sid: pe for sid, pe in conn.execute(
                    select(ShareholdingQuarterly.stock_id,
                           func.max(ShareholdingQuarterly.period_end))
                    .where(ShareholdingQuarterly.stock_id.in_([r.stock_id for r in universe]))
                    .group_by(ShareholdingQuarterly.stock_id)
                ).all()
            }

    target_quarter = _latest_completed_quarter_end(today)
    client = _make_client(settings)
    fetched = skipped = failed = rows_upserted = 0
    error_samples: list[str] = []
    consecutive_failures = 0
    aborted = False
    for idx, row in enumerate(universe, start=1):
        if not force and existing_latest.get(row.stock_id, date.min) >= target_quarter:
            skipped += 1
            continue
        if fetched + failed > 0 and pause > 0:
            time.sleep(pause)
        try:
            records = fetch_shareholding(client, cfg, row.symbol, on_date=today, refresh=force)
            now = now_ist()
            db_rows = [
                {**r, "stock_id": row.stock_id, "source_id": src, "updated_at": now}
                for r in records
            ]
            with engine.begin() as conn:
                rows_upserted += upsert_rows(
                    conn, ShareholdingQuarterly.__table__, db_rows,
                    conflict_cols=["stock_id", "period_end"],
                )
            fetched += 1
            consecutive_failures = 0
        except Exception as exc:  # noqa: BLE001 - per-symbol fail-soft
            failed += 1
            consecutive_failures += 1
            if len(error_samples) < 8:
                error_samples.append(f"{row.symbol}: {str(exc)[:160]}")
            logger.warning("Shareholding %s failed: %s", row.symbol, exc)
            if consecutive_failures >= 15:
                aborted = True
                logger.warning("Shareholding sync aborting after %d consecutive failures",
                               consecutive_failures)
                break
        if idx % 50 == 0:
            logger.info("Shareholding sync [%d/%d]: fetched=%d skipped=%d failed=%d",
                        idx, len(universe), fetched, skipped, failed)

    error = None
    if aborted:
        error = f"aborted after {consecutive_failures} consecutive failures"
    elif failed and not fetched and not skipped:
        error = "all symbols failed"
    status = "FAILED" if error and not fetched else ("PARTIAL" if failed or aborted else "SUCCESS")
    with engine.begin() as conn:
        _log_run_end(conn, run_id, t0, status, rows_in=len(universe),
                     rows_upserted=rows_upserted, rows_rejected=failed,
                     error_message=error)
        _refresh_shareholding_freshness(conn, error=error, extra={
            "last_sync": {"run_date": today.isoformat(), "universe": len(universe),
                          "fetched": fetched, "skipped_current": skipped,
                          "failed": failed, "aborted": aborted,
                          "target_quarter": target_quarter.isoformat()},
        })
    return {
        "universe": len(universe), "fetched": fetched, "skipped_current": skipped,
        "failed": failed, "rows_upserted": rows_upserted, "aborted": aborted,
        "target_quarter": target_quarter.isoformat(),
        "unknown_symbols": unknown, "error_samples": error_samples, "error": error,
    }
