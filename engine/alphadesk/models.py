"""SQLAlchemy 2.0 ORM schema (Phase 1 + Phase 2 + Phase 3 + Phase 4 + Phase 5 tables).

Designed to match DATABASE_SCHEMA.md and stay well under Neon's 1 GB free tier.
Portable across PostgreSQL (Neon) and SQLite (unit tests).
"""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


# --- Group 1: Observability & Transparency (Phase 1) ---


class DataSource(Base):
    __tablename__ = "data_sources"

    source_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(48), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    base_url: Mapped[str] = mapped_column(Text, nullable=False)
    classification: Mapped[str] = mapped_column(String(12), nullable=False)  # A, B, C, D, E
    expected_schedule: Mapped[str] = mapped_column(String(120), nullable=False)
    terms_note: Mapped[str] = mapped_column(Text, nullable=False)
    personal_only: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class IngestionRun(Base):
    __tablename__ = "ingestion_runs"

    run_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    job_name: Mapped[str] = mapped_column(String(80), nullable=False)
    target_date: Mapped[date | None] = mapped_column(Date)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(
        String(24), nullable=False
    )  # RUNNING | SUCCESS | PARTIAL | FAILED | SKIPPED_HOLIDAY
    rows_in: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    rows_upserted: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    rows_rejected: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    error_message: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (Index("ix_ingestion_runs_started_at", "started_at"),)


class DatasetFreshness(Base):
    __tablename__ = "dataset_freshness"

    dataset_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    # Current | Latest Available | Delayed | Historical | Pending Update | Unavailable | Update Failed
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    latest_data_date: Mapped[date | None] = mapped_column(Date)
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expected_cadence: Mapped[str] = mapped_column(String(80), nullable=False)
    row_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    warning_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    details_json: Mapped[dict | None] = mapped_column(JSON)


# --- Group 2: Master & Reference Entities ---


class MarketCalendar(Base):
    __tablename__ = "market_calendar"

    cal_date: Mapped[date] = mapped_column(Date, primary_key=True)
    exchange: Mapped[str] = mapped_column(String(12), default="NSE", nullable=False)
    is_trading_day: Mapped[bool] = mapped_column(Boolean, nullable=False)
    session_type: Mapped[str] = mapped_column(
        String(16), nullable=False
    )  # NORMAL | HOLIDAY | WEEKEND | MUHURAT
    description: Mapped[str | None] = mapped_column(Text)


class IndexMaster(Base):
    __tablename__ = "indices"

    index_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(140), nullable=False)
    # BROAD | SECTORAL | THEMATIC | STRATEGY | OTHER
    category: Mapped[str] = mapped_column(String(24), default="OTHER", nullable=False)
    is_primary_benchmark: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class Sector(Base):
    __tablename__ = "sectors"

    sector_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    linked_index_id: Mapped[int | None] = mapped_column(ForeignKey("indices.index_id"))
    display_order: Mapped[int] = mapped_column(Integer, default=100, nullable=False)


class Stock(Base):
    __tablename__ = "stocks"

    stock_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    isin: Mapped[str | None] = mapped_column(String(16), unique=True)
    company_name: Mapped[str] = mapped_column(Text, nullable=False)
    series: Mapped[str] = mapped_column(String(8), default="EQ", nullable=False)
    listing_date: Mapped[date | None] = mapped_column(Date)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_etf_or_reit: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Large | Mid | Small | Micro | None
    amfi_category: Mapped[str | None] = mapped_column(String(16))
    # AMFI | NSE_INDEX_PROXY | None
    cap_source: Mapped[str | None] = mapped_column(String(24))
    amfi_as_of: Mapped[date | None] = mapped_column(Date)
    sector_id: Mapped[int | None] = mapped_column(ForeignKey("sectors.sector_id"))
    # NSE_INDEX | MANUAL | None
    sector_source: Mapped[str | None] = mapped_column(String(24))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        Index("ix_stocks_series_active", "series", "is_active"),
        Index("ix_stocks_sector_id", "sector_id"),
    )


class IndexConstituent(Base):
    __tablename__ = "index_constituents"

    index_id: Mapped[int] = mapped_column(ForeignKey("indices.index_id"), primary_key=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.stock_id"), primary_key=True)
    effective_from: Mapped[date] = mapped_column(Date, primary_key=True)
    effective_to: Mapped[date | None] = mapped_column(Date)
    industry_label: Mapped[str | None] = mapped_column(String(120))


# --- Group 3: Core Market Time-Series ---


class DailyPrice(Base):
    __tablename__ = "daily_prices"

    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.stock_id"), primary_key=True)
    trade_date: Mapped[date] = mapped_column(Date, primary_key=True)
    series: Mapped[str] = mapped_column(String(8), default="EQ", nullable=False)
    open: Mapped[float] = mapped_column(Float, nullable=False)
    high: Mapped[float] = mapped_column(Float, nullable=False)
    low: Mapped[float] = mapped_column(Float, nullable=False)
    close: Mapped[float] = mapped_column(Float, nullable=False)
    prev_close: Mapped[float | None] = mapped_column(Float)
    volume: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    traded_value_cr: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    trades_count: Mapped[int | None] = mapped_column(Integer)
    delivery_qty: Mapped[int | None] = mapped_column(BigInteger)
    delivery_pct: Mapped[float | None] = mapped_column(Float)
    # Multiplier applied to historical OHLC prior to subsequent split/bonus ex-dates
    adj_factor: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))

    __table_args__ = (Index("ix_daily_prices_trade_date", "trade_date"),)


class CorporateAction(Base):
    __tablename__ = "corporate_actions"

    action_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.stock_id"), nullable=False)
    ex_date: Mapped[date] = mapped_column(Date, nullable=False)
    # SPLIT | BONUS | ANOMALY_REVIEW | DIVIDEND | RIGHTS
    action_type: Mapped[str] = mapped_column(String(24), nullable=False)
    ratio_num: Mapped[float | None] = mapped_column(Float)
    ratio_den: Mapped[float | None] = mapped_column(Float)
    adj_multiplier: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    observed_jump_pct: Mapped[float | None] = mapped_column(Float)
    notes: Mapped[str | None] = mapped_column(Text)
    verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))

    __table_args__ = (
        UniqueConstraint("stock_id", "ex_date", "action_type", name="uq_corp_action_key"),
        Index("ix_corporate_actions_ex_date", "ex_date"),
    )


class IndexDaily(Base):
    __tablename__ = "index_daily"

    index_id: Mapped[int] = mapped_column(ForeignKey("indices.index_id"), primary_key=True)
    trade_date: Mapped[date] = mapped_column(Date, primary_key=True)
    open: Mapped[float | None] = mapped_column(Float)
    high: Mapped[float | None] = mapped_column(Float)
    low: Mapped[float | None] = mapped_column(Float)
    close: Mapped[float] = mapped_column(Float, nullable=False)
    points_change: Mapped[float | None] = mapped_column(Float)
    pct_change: Mapped[float | None] = mapped_column(Float)
    volume: Mapped[int | None] = mapped_column(BigInteger)
    turnover_cr: Mapped[float | None] = mapped_column(Float)
    pe_ratio: Mapped[float | None] = mapped_column(Float)
    pb_ratio: Mapped[float | None] = mapped_column(Float)
    div_yield: Mapped[float | None] = mapped_column(Float)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))

    __table_args__ = (Index("ix_index_daily_trade_date", "trade_date"),)


class IndexValuationHistory(Base):
    """Weekly NSE index valuation samples from the public ind_close_all archive (index_val_v1.0).

    Kept separate from ``index_daily`` so the official Nifty Indices OHLC history and daily
    snapshot rows are never overwritten. Used for the trailing 7-year P/E percentile band on
    every tracked index that appears in the archive.
    """

    __tablename__ = "index_valuation_history"

    index_id: Mapped[int] = mapped_column(ForeignKey("indices.index_id"), primary_key=True)
    trade_date: Mapped[date] = mapped_column(Date, primary_key=True)
    close: Mapped[float | None] = mapped_column(Float)
    pct_change: Mapped[float | None] = mapped_column(Float)
    pe_ratio: Mapped[float | None] = mapped_column(Float)
    pb_ratio: Mapped[float | None] = mapped_column(Float)
    div_yield: Mapped[float | None] = mapped_column(Float)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))

    __table_args__ = (Index("ix_index_valuation_history_date", "trade_date"),)


# --- Group 4: Derived Indicators & Market Breadth ---


class StockIndicatorDaily(Base):
    __tablename__ = "stock_indicators_daily"

    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.stock_id"), primary_key=True)
    trade_date: Mapped[date] = mapped_column(Date, primary_key=True)
    adj_close: Mapped[float] = mapped_column(Float, nullable=False)
    ret_1d: Mapped[float | None] = mapped_column(Float)
    ret_1w: Mapped[float | None] = mapped_column(Float)
    ret_1m: Mapped[float | None] = mapped_column(Float)
    ret_3m: Mapped[float | None] = mapped_column(Float)
    ret_6m: Mapped[float | None] = mapped_column(Float)
    ret_12m: Mapped[float | None] = mapped_column(Float)
    sma_10: Mapped[float | None] = mapped_column(Float)
    sma_20: Mapped[float | None] = mapped_column(Float)
    sma_50: Mapped[float | None] = mapped_column(Float)
    sma_200: Mapped[float | None] = mapped_column(Float)
    ema_10: Mapped[float | None] = mapped_column(Float)
    ema_20: Mapped[float | None] = mapped_column(Float)
    ema_21: Mapped[float | None] = mapped_column(Float)
    ema_50: Mapped[float | None] = mapped_column(Float)
    rsi_14: Mapped[float | None] = mapped_column(Float)
    rs_rank: Mapped[float | None] = mapped_column(Float)
    at20_cr: Mapped[float | None] = mapped_column(Float)
    pct_from_52wh: Mapped[float | None] = mapped_column(Float)
    # Phase 3 (ind_v1.1) screener / swing fields
    ret_10d: Mapped[float | None] = mapped_column(Float)
    vol_ratio_20: Mapped[float | None] = mapped_column(Float)
    pct_from_ath: Mapped[float | None] = mapped_column(Float)
    gap_pct: Mapped[float | None] = mapped_column(Float)
    is_nh_3m: Mapped[bool | None] = mapped_column(Boolean)
    is_nh_52w: Mapped[bool | None] = mapped_column(Boolean)
    range_10d_pct: Mapped[float | None] = mapped_column(Float)
    range_30d_pct: Mapped[float | None] = mapped_column(Float)
    range_60d_pct: Mapped[float | None] = mapped_column(Float)
    setup_flags: Mapped[list | None] = mapped_column(JSON)
    weekly_setup_flags: Mapped[list | None] = mapped_column(JSON)
    is_weekly_inside: Mapped[bool | None] = mapped_column(Boolean)
    # Breakout | Uptrend | Pullback | Sideways | Downtrend
    stage: Mapped[str | None] = mapped_column(String(16))
    formula_version: Mapped[str] = mapped_column(String(24), nullable=False)

    __table_args__ = (
        Index("ix_stock_ind_date_stage", "trade_date", "stage"),
        Index("ix_stock_ind_date_rs", "trade_date", "rs_rank"),
    )


class MarketBreadthDaily(Base):
    __tablename__ = "market_breadth_daily"

    trade_date: Mapped[date] = mapped_column(Date, primary_key=True)
    universe: Mapped[str] = mapped_column(String(24), primary_key=True)  # NSE_MAIN
    advances: Mapped[int] = mapped_column(Integer, nullable=False)
    declines: Mapped[int] = mapped_column(Integer, nullable=False)
    unchanged: Mapped[int] = mapped_column(Integer, nullable=False)
    total_stocks: Mapped[int] = mapped_column(Integer, nullable=False)
    ad_ratio: Mapped[float | None] = mapped_column(Float)

    n_elig_20dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    above_20dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    below_20dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    pct_above_20dma: Mapped[float | None] = mapped_column(Float)

    n_elig_50dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    above_50dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    below_50dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    pct_above_50dma: Mapped[float | None] = mapped_column(Float)

    n_elig_200dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    above_200dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    below_200dma: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    pct_above_200dma: Mapped[float | None] = mapped_column(Float)

    up_4p5_pct: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    down_4p5_pct: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    up_20pct_5d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    down_20pct_5d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    up_20pct_10d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    down_20pct_10d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    nh_1m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    nl_1m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    nh_3m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    nl_3m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    nh_6m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    nl_6m: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    nh_52w: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    nl_52w: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    stage_breakout: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    stage_uptrend: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    stage_pullback: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    stage_sideways: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    stage_downtrend: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    breadth_label: Mapped[str] = mapped_column(String(16), nullable=False)  # Weak | Mixed | Strong
    regime_score: Mapped[int | None] = mapped_column(Integer)
    regime_label: Mapped[str | None] = mapped_column(String(24))  # Stay in cash | Play small | Size big
    regime_json: Mapped[dict | None] = mapped_column(JSON)
    cap_breakdown_json: Mapped[dict | None] = mapped_column(JSON)
    sector_breadth_json: Mapped[list | None] = mapped_column(JSON)
    formula_version: Mapped[str] = mapped_column(String(24), nullable=False)


# --- Group 5: Phase 2 Sector Intelligence (derived, price/index only) ---


class SectorMetricsDaily(Base):
    """Daily and weekly sector strength, breadth counts and RRG approximation rows.

    One row per (sector, trade_date, benchmark_index_id, timeframe). Weekly rows exist only on
    weekly anchor dates (last trading session of each week); daily rows exist for every session.
    """

    __tablename__ = "sector_metrics_daily"

    sector_id: Mapped[int] = mapped_column(ForeignKey("sectors.sector_id"), primary_key=True)
    trade_date: Mapped[date] = mapped_column(Date, primary_key=True)
    benchmark_index_id: Mapped[int] = mapped_column(ForeignKey("indices.index_id"), primary_key=True)
    timeframe: Mapped[str] = mapped_column(String(8), primary_key=True)  # daily | weekly
    rs: Mapped[float | None] = mapped_column(Float)
    rs_ratio: Mapped[float | None] = mapped_column(Float)
    rs_momentum: Mapped[float | None] = mapped_column(Float)
    quadrant: Mapped[str | None] = mapped_column(String(16))
    rank_pos: Mapped[int | None] = mapped_column(Integer)
    rank_change_15d: Mapped[int | None] = mapped_column(Integer)
    ret_1d: Mapped[float | None] = mapped_column(Float)
    ret_4w: Mapped[float | None] = mapped_column(Float)
    pct_above_50dma: Mapped[float | None] = mapped_column(Float)
    advances: Mapped[int | None] = mapped_column(Integer)
    declines: Mapped[int | None] = mapped_column(Integer)
    unchanged: Mapped[int | None] = mapped_column(Integer)
    eligible_50dma: Mapped[int | None] = mapped_column(Integer)
    members: Mapped[int | None] = mapped_column(Integer)
    strongest_symbol: Mapped[str | None] = mapped_column(String(32))
    strongest_ret_1d: Mapped[float | None] = mapped_column(Float)
    formula_version: Mapped[str] = mapped_column(String(24), nullable=False)

    __table_args__ = (
        Index("ix_sector_metrics_bench_tf_date", "trade_date", "benchmark_index_id", "timeframe"),
    )


class IndexRrgDaily(Base):
    """RRG approximation rows for official NSE sectoral and broad indices (sector_v1.0)."""

    __tablename__ = "index_rrg_daily"

    index_id: Mapped[int] = mapped_column(ForeignKey("indices.index_id"), primary_key=True)
    trade_date: Mapped[date] = mapped_column(Date, primary_key=True)
    benchmark_index_id: Mapped[int] = mapped_column(ForeignKey("indices.index_id"), primary_key=True)
    timeframe: Mapped[str] = mapped_column(String(8), primary_key=True)  # daily | weekly
    rs: Mapped[float | None] = mapped_column(Float)
    rs_ratio: Mapped[float | None] = mapped_column(Float)
    rs_momentum: Mapped[float | None] = mapped_column(Float)
    quadrant: Mapped[str | None] = mapped_column(String(16))
    formula_version: Mapped[str] = mapped_column(String(24), nullable=False)

    __table_args__ = (
        Index("ix_index_rrg_bench_tf_date", "trade_date", "benchmark_index_id", "timeframe"),
    )


# --- Group 6: Phase 3 Fundamentals & Events (quarterly, partial/manual sources) ---


class FinancialResult(Base):
    """Reported quarterly financials (manual CSV/Excel upload or Yahoo Finance fallback).

    Values are in ₹ crore except EPS (₹ per share). ``filed_date`` is a date-only report date
    (e.g. Yahoo earnings date) while ``filed_at`` carries a precise timestamp only when supplied
    by a manual upload. ``post_move_pct`` is calculated only when ``filed_at`` is present.
    """

    __tablename__ = "financial_results"

    result_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.stock_id"), nullable=False)
    period_end: Mapped[date] = mapped_column(Date, nullable=False)
    fy_label: Mapped[str] = mapped_column(String(12), nullable=False)
    basis: Mapped[str] = mapped_column(String(16), default="CONSOLIDATED", nullable=False)
    revenue_cr: Mapped[float | None] = mapped_column(Float)
    op_profit_cr: Mapped[float | None] = mapped_column(Float)
    opm_pct: Mapped[float | None] = mapped_column(Float)
    net_profit_cr: Mapped[float | None] = mapped_column(Float)
    eps: Mapped[float | None] = mapped_column(Float)
    sales_yoy_pct: Mapped[float | None] = mapped_column(Float)
    profit_yoy_pct: Mapped[float | None] = mapped_column(Float)
    profit_turn_flag: Mapped[str | None] = mapped_column(String(24))
    filed_date: Mapped[date | None] = mapped_column(Date)
    filed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    post_move_pct: Mapped[float | None] = mapped_column(Float)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        UniqueConstraint("stock_id", "period_end", "basis", name="uq_financial_result_key"),
        Index("ix_financial_results_period", "period_end"),
    )


class CorporateEvent(Base):
    """Forward corporate calendar events (Phase 3: expected earnings dates)."""

    __tablename__ = "corporate_events"

    event_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    stock_id: Mapped[int | None] = mapped_column(ForeignKey("stocks.stock_id"))
    event_date: Mapped[date] = mapped_column(Date, nullable=False)
    event_type: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    url: Mapped[str | None] = mapped_column(Text)
    value_cr: Mapped[float | None] = mapped_column(Float)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        UniqueConstraint("stock_id", "event_date", "event_type", name="uq_corporate_event_key"),
        Index("ix_corporate_events_date", "event_date"),
    )


class Concall(Base):
    """Earnings/investor conference call (Wave B3) from NSE corporate announcements.

    One row per (stock, call_date): the schedule intimation, transcript,
    presentation and recording filings for the same call arrive as separate
    announcements days apart and are merged into this row as they appear.
    ``summary_json`` is extractive by default (keyword-section quotes from the
    transcript text, labelled as such); an LLM summariser can later overwrite
    it with the same shape plus ``method: "llm"`` (see collectors/nse_concalls).
    """

    __tablename__ = "concalls"

    concall_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.stock_id"), nullable=False)
    call_date: Mapped[date] = mapped_column(Date, nullable=False)
    call_time: Mapped[str | None] = mapped_column(String(16))  # "16:00 IST" when stated
    quarter: Mapped[str | None] = mapped_column(String(16))  # e.g. "Q2 FY27"
    title: Mapped[str | None] = mapped_column(Text)
    transcript_url: Mapped[str | None] = mapped_column(Text)
    presentation_url: Mapped[str | None] = mapped_column(Text)
    recording_url: Mapped[str | None] = mapped_column(Text)
    summary_json: Mapped[dict | None] = mapped_column(JSON)
    source: Mapped[str] = mapped_column(String(32), default="NSE_ANNOUNCEMENTS", nullable=False)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        UniqueConstraint("stock_id", "call_date", name="uq_concall_key"),
        Index("ix_concalls_call_date", "call_date"),
    )


class SectorFundamentalsQuarterly(Base):
    """Sector revenue & profit aggregates (fund_v1.0) computed from reported results."""

    __tablename__ = "sector_fundamentals_quarterly"

    sector_id: Mapped[int] = mapped_column(ForeignKey("sectors.sector_id"), primary_key=True)
    period_end: Mapped[date] = mapped_column(Date, primary_key=True)
    basis: Mapped[str] = mapped_column(String(16), primary_key=True)
    fy_label: Mapped[str] = mapped_column(String(12), nullable=False)
    reported_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_members: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    median_sales_yoy_pct: Mapped[float | None] = mapped_column(Float)
    median_profit_yoy_pct: Mapped[float | None] = mapped_column(Float)
    total_revenue_cr: Mapped[float | None] = mapped_column(Float)
    total_net_profit_cr: Mapped[float | None] = mapped_column(Float)
    median_opm_pct: Mapped[float | None] = mapped_column(Float)
    profit_up_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    profit_down_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    blended_score: Mapped[float | None] = mapped_column(Float)
    blended_rank: Mapped[int | None] = mapped_column(Integer)
    profit_growth_rank: Mapped[int | None] = mapped_column(Integer)
    sales_growth_rank: Mapped[int | None] = mapped_column(Integer)
    formula_version: Mapped[str] = mapped_column(String(24), nullable=False)


# --- Group 7: Phase 4 Institutional Flows (separate tables — never double-count) ---


class InstitutionalFlowDaily(Base):
    """Daily cash-market buy/sell/net totals by investor category.

    ``segment`` keeps the two measures distinct:
      - ``CASH_PROVISIONAL``: NSE's combined NSE + BSE + MSEI provisional cash figures
        (the headline FII/FPI & DII cash number, published after the close).
      - ``NSE_CASH``: NSE-only cash activity from the optional Upstox Market Information API.

    Rows from different segments are never blended into one series.
    """

    __tablename__ = "institutional_flows_daily"

    trade_date: Mapped[date] = mapped_column(Date, primary_key=True)
    category: Mapped[str] = mapped_column(String(12), primary_key=True)  # FII | DII
    segment: Mapped[str] = mapped_column(String(24), primary_key=True)  # CASH_PROVISIONAL | NSE_CASH
    buy_cr: Mapped[float] = mapped_column(Float, nullable=False)
    sell_cr: Mapped[float] = mapped_column(Float, nullable=False)
    net_cr: Mapped[float] = mapped_column(Float, nullable=False)
    is_provisional: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (Index("ix_inst_flows_segment_date", "segment", "trade_date"),)


class FpiSectorFlow(Base):
    """NSDL fortnightly sector-wise FPI investment flows and AUC (₹ crore).

    Explicitly separate from ``institutional_flows_daily``: NSDL data is custodian-settled
    (primary + secondary market) by BSE/NSDL sector, while NSE FII/FPI cash is provisional
    exchange cash turnover. They must never be added together.

    ``row_type`` is ``SECTOR`` for the 23 NSDL sectors, ``OTHER`` for the NSDL "Others"
    catch-all and ``TOTAL`` for the "Grand Total" row. Derived columns follow flow_v1.0.
    """

    __tablename__ = "fpi_sector_flows"

    period_end: Mapped[date] = mapped_column(Date, primary_key=True)
    sector_name: Mapped[str] = mapped_column(String(96), primary_key=True)
    period_start: Mapped[date] = mapped_column(Date, nullable=False)
    row_type: Mapped[str] = mapped_column(String(12), default="SECTOR", nullable=False)
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    net_equity_cr: Mapped[float | None] = mapped_column(Float)
    net_debt_cr: Mapped[float | None] = mapped_column(Float)
    net_hybrid_cr: Mapped[float | None] = mapped_column(Float)
    net_total_cr: Mapped[float | None] = mapped_column(Float)
    auc_equity_cr: Mapped[float | None] = mapped_column(Float)
    auc_debt_cr: Mapped[float | None] = mapped_column(Float)
    auc_hybrid_cr: Mapped[float | None] = mapped_column(Float)
    auc_total_cr: Mapped[float | None] = mapped_column(Float)
    # Derived (flow_v1.0) — SECTOR rows only
    equity_streak_len: Mapped[int | None] = mapped_column(Integer)
    equity_streak_dir: Mapped[int | None] = mapped_column(Integer)  # +1 buy | -1 sell | 0 flat
    cum_6m_net_equity_cr: Mapped[float | None] = mapped_column(Float)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (Index("ix_fpi_sector_flows_period", "period_end"),)


class FpiSectorBacktest(Base):
    """Derived 4-row empirical backtest for NSDL sector flows (flow_v1.0).

    For each sector-fortnight whose net equity flow is >= +threshold (BUY) or <= -threshold
    (SELL), compares the mapped Nifty sector index return with the equal-weight average of
    all mapped sector indices over the same fortnight and over the next fortnight. This is a
    historical correlation, not causation and not a tradeable strategy (NSDL publishes with a lag).
    """

    __tablename__ = "fpi_sector_backtest"

    signal: Mapped[str] = mapped_column(String(8), primary_key=True)  # BUY | SELL
    horizon: Mapped[str] = mapped_column(String(8), primary_key=True)  # SAME | NEXT
    as_of_period_end: Mapped[date | None] = mapped_column(Date)
    threshold_cr: Mapped[float] = mapped_column(Float, nullable=False)
    observations: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    fortnights: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    mapped_sectors: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    avg_sector_return_pct: Mapped[float | None] = mapped_column(Float)
    avg_benchmark_return_pct: Mapped[float | None] = mapped_column(Float)
    avg_excess_return_pct: Mapped[float | None] = mapped_column(Float)
    hit_rate_pct: Mapped[float | None] = mapped_column(Float)
    formula_version: Mapped[str] = mapped_column(String(24), nullable=False)
    computed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class BulkBlockDeal(Base):
    """NSE bulk/block deal disclosures (one row per client/symbol/side/day print).

    ``stock_id`` is nullable: deals print for symbols outside the stored equity
    master (SME, newly listed, renamed) and are kept with their raw symbol.
    ``pct_equity`` is only stored when a source provides it — the NSE CSV/API
    does not, and shares-outstanding is not stored, so it is normally NULL
    (bulk deals are by definition >0.5% of equity; block deals are >=5 lakh
    shares or >=₹5 cr in the block window).
    """

    __tablename__ = "bulk_block_deals"

    deal_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trade_date: Mapped[date] = mapped_column(Date, nullable=False)
    deal_type: Mapped[str] = mapped_column(String(8), nullable=False)  # BULK | BLOCK
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    stock_id: Mapped[int | None] = mapped_column(ForeignKey("stocks.stock_id"))
    security_name: Mapped[str | None] = mapped_column(Text)
    client_name: Mapped[str] = mapped_column(Text, nullable=False)
    side: Mapped[str] = mapped_column(String(4), nullable=False)  # BUY | SELL
    quantity: Mapped[int] = mapped_column(BigInteger, nullable=False)
    price: Mapped[float] = mapped_column(Float, nullable=False)
    value_cr: Mapped[float] = mapped_column(Float, nullable=False)
    pct_equity: Mapped[float | None] = mapped_column(Float)
    remarks: Mapped[str | None] = mapped_column(Text)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        UniqueConstraint(
            "trade_date", "deal_type", "symbol", "client_name", "side", "quantity", "price",
            name="uq_bulk_block_deals_print",
        ),
        Index("ix_bulk_block_deals_date", "trade_date"),
        Index("ix_bulk_block_deals_symbol_date", "symbol", "trade_date"),
    )


class ShareholdingQuarterly(Base):
    """Quarterly shareholding pattern summary (% of shares) per stock.

    Source is the Screener.in company page (aggregated from exchange filings):
    promoter / FII / DII / government / public. Screener does not split mutual
    funds out of DII and does not publish promoter pledge, so ``mf_pct`` and
    ``pledge_pct`` stay NULL until a filing-level source is added — they are
    never estimated.
    """

    __tablename__ = "shareholding_quarterly"

    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.stock_id"), primary_key=True)
    period_end: Mapped[date] = mapped_column(Date, primary_key=True)
    promoter_pct: Mapped[float | None] = mapped_column(Float)
    fii_pct: Mapped[float | None] = mapped_column(Float)
    dii_pct: Mapped[float | None] = mapped_column(Float)
    mf_pct: Mapped[float | None] = mapped_column(Float)
    government_pct: Mapped[float | None] = mapped_column(Float)
    public_pct: Mapped[float | None] = mapped_column(Float)
    pledge_pct: Mapped[float | None] = mapped_column(Float)
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.source_id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (Index("ix_shareholding_period", "period_end"),)


# --- Group 8: Phase 5 Automated Reports (immutable, deterministic snapshots) ---


class Report(Base):
    """Stored report issue (report_v1.0) for the 08:30 / 16:15 / 20:00 IST editions.

    Each row is an immutable snapshot. Regenerating the same ``(report_type, report_date)``
    with different content inserts a new ``revision`` and flips ``is_latest`` on older rows;
    identical regenerated content is a no-op. ``sections_json`` carries typed, pre-formatted
    blocks rendered by the web reader, and ``missing_inputs_json`` lists every pending or
    unavailable input that was not invented.
    """

    __tablename__ = "reports"

    report_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    report_type: Mapped[str] = mapped_column(String(12), nullable=False)  # MORNING(8AM) | PRELIM | FINAL(Full Day) | WEEKLY
    report_date: Mapped[date] = mapped_column(Date, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_latest: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)  # MORNING | PRELIMINARY | FINAL_VERIFIED | FINAL_PARTIAL | WEEKLY
    slot_label: Mapped[str] = mapped_column(String(48), nullable=False)
    title: Mapped[str] = mapped_column(String(220), nullable=False)
    subtitle: Mapped[str | None] = mapped_column(Text)
    reference_session: Mapped[date | None] = mapped_column(Date)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    sections_json: Mapped[list] = mapped_column(JSON, nullable=False)
    missing_inputs_json: Mapped[list] = mapped_column(JSON, nullable=False)
    cover_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    global_snapshot_json: Mapped[dict | None] = mapped_column(JSON)
    news_json: Mapped[dict | None] = mapped_column(JSON)
    word_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    reading_minutes: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    formula_version: Mapped[str] = mapped_column(String(24), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        UniqueConstraint("report_type", "report_date", "revision", name="uq_reports_type_date_rev"),
        Index("ix_reports_type_date", "report_type", "report_date"),
        Index("ix_reports_latest_date", "is_latest", "report_date"),
    )


class ReportDelivery(Base):
    """One delivery attempt of a report edition over one channel (Wave C1).

    Written by ``alphadesk deliver-report`` (and never by generation itself, so
    re-running delivery is explicit). ``status`` is SENT | SKIPPED | FAILED;
    SKIPPED means the channel was not configured — not an error.
    """

    __tablename__ = "report_deliveries"

    delivery_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    report_id: Mapped[int] = mapped_column(ForeignKey("reports.report_id"), nullable=False)
    channel: Mapped[str] = mapped_column(String(16), nullable=False)  # telegram | email
    status: Mapped[str] = mapped_column(String(16), nullable=False)  # SENT | SKIPPED | FAILED
    recipient: Mapped[str | None] = mapped_column(String(220))  # chat id / email, never secrets
    detail: Mapped[str | None] = mapped_column(Text)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        Index("ix_report_deliveries_report", "report_id", "channel", "sent_at"),
    )


# --- Group 9: Phase 6 Market Data Intelligence (cold Parquet + DuckDB studies) ---


class ResearchStudy(Base):
    """Pre-computed Phase 6 study output (study_v1.0) persisted from the local DuckDB runner.

    ``study_type`` is ``MULTIBAGGER`` | ``COMEBACK`` | ``DATA_POINTS`` | ``THEME_BASKET``.
    ``rows_json`` carries the full rows/cards and ``summary_json`` the aggregate KPIs.  The
    local ZSTD Parquet archive is the source of truth; these rows make summaries readable from
    Vercel/Postgres without shipping the archive.
    """

    __tablename__ = "research_studies"

    study_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    study_type: Mapped[str] = mapped_column(String(24), nullable=False)
    study_key: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    as_of_date: Mapped[date] = mapped_column(Date, nullable=False)
    methodology_version: Mapped[str] = mapped_column(String(24), nullable=False)
    summary_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    rows_json: Mapped[list] = mapped_column(JSON, nullable=False)
    caveats_text: Mapped[str] = mapped_column(Text, nullable=False)
    content_hash: Mapped[str | None] = mapped_column(String(64))
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        Index("ix_research_type_date", "study_type", "as_of_date"),
    )


class ThemeBasket(Base):
    """User-curated or preset thematic stock basket for Phase 6 growth-leader grids."""

    __tablename__ = "theme_baskets"

    theme_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    slug: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    symbols_json: Mapped[list] = mapped_column(JSON, nullable=False)
    is_preset: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


# --- Group 10: Phase 7 Personal workspace (single-user, no auth tables) ---


class Watchlist(Base):
    """One personal watchlist (a symbol is either watched or not) with an optional note."""

    __tablename__ = "watchlists"

    watchlist_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False, unique=True)
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (Index("ix_watchlists_created_at", "created_at"),)


class Alert(Base):
    """Personal price/event alert (Wave C2, single-user).

    Evaluated by ``alphadesk check-alerts`` against the latest stored EOD
    session (never live ticks). ``alert_type`` is one of price_above,
    price_below, pct_move, dma_cross, results_date; ``threshold`` is the
    price (₹), absolute % move, DMA period (20/50/200) or days-before-results
    respectively. ``channel`` is telegram | email | both. Cooldown prevents
    re-firing: an alert that fired today (IST) never fires again the same
    day, and ``cooldown_days`` extends that window.
    """

    __tablename__ = "alerts"

    alert_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    stock_id: Mapped[int | None] = mapped_column(ForeignKey("stocks.stock_id"))
    alert_type: Mapped[str] = mapped_column(String(24), nullable=False)
    threshold: Mapped[float | None] = mapped_column(Float)
    channel: Mapped[str] = mapped_column(String(16), default="telegram", nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    cooldown_days: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    last_triggered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_triggered_session: Mapped[date | None] = mapped_column(Date)
    last_message: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        Index("ix_alerts_symbol", "symbol"),
        Index("ix_alerts_active", "active"),
    )


class JournalEntry(Base):
    """Manual personal trading-journal entry (no broker connection; P&L is calculated on read)."""

    __tablename__ = "journal_entries"

    entry_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    direction: Mapped[str] = mapped_column(String(8), nullable=False)  # LONG | SHORT
    entry_date: Mapped[date] = mapped_column(Date, nullable=False)
    entry_price: Mapped[float] = mapped_column(Float, nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    exit_date: Mapped[date | None] = mapped_column(Date)
    exit_price: Mapped[float | None] = mapped_column(Float)
    stop_price: Mapped[float | None] = mapped_column(Float)
    target_price: Mapped[float | None] = mapped_column(Float)
    setup: Mapped[str | None] = mapped_column(String(80))
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        Index("ix_journal_entries_symbol", "symbol"),
        Index("ix_journal_entries_entry_date", "entry_date"),
    )


# --- Group 11: Phase 7 optional items built 2026-12-28 (saved presets + intraday breadth) ---


class ScreenerPreset(Base):
    """Named custom-screener filter set (single owner, no auth). ``filters_json`` mirrors the
    web builder's 10 optional AND filters; ``name`` is unique case-insensitively in the app layer.
    """

    __tablename__ = "screener_presets"

    preset_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    filters_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (Index("ix_screener_presets_updated_at", "updated_at"),)


class IntradayBreadthSnapshot(Base):
    """One aggregate NSE mainboard intraday breadth sample (intraday_v1.0).

    Built from broker full market quotes (Upstox) polled every 5 minutes from 09:15 to 15:30 IST.
    Only aggregate counters are stored — never per-stock ticks — so the whole dataset stays a few
    MB per year on the 1 GB Neon free tier. ``snapshot_at`` is the IST 5-minute slot (UTC in DB).
    """

    __tablename__ = "intraday_breadth_snapshots"

    snapshot_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    trade_date: Mapped[date] = mapped_column(Date, nullable=False)
    snapshot_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    quote_ts: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    universe: Mapped[str] = mapped_column(String(24), default="NSE_MAIN", nullable=False)
    total_stocks: Mapped[int] = mapped_column(Integer, nullable=False)
    covered_stocks: Mapped[int] = mapped_column(Integer, nullable=False)
    ranged_stocks: Mapped[int] = mapped_column(Integer, nullable=False)
    no_range_stocks: Mapped[int] = mapped_column(Integer, nullable=False)
    advances: Mapped[int] = mapped_column(Integer, nullable=False)
    declines: Mapped[int] = mapped_column(Integer, nullable=False)
    unchanged: Mapped[int] = mapped_column(Integer, nullable=False)
    near_high: Mapped[int] = mapped_column(Integer, nullable=False)
    near_low: Mapped[int] = mapped_column(Integer, nullable=False)
    mid_range: Mapped[int] = mapped_column(Integer, nullable=False)
    pct_near_high: Mapped[float | None] = mapped_column(Float)
    pct_near_low: Mapped[float | None] = mapped_column(Float)
    pct_advancing: Mapped[float | None] = mapped_column(Float)
    avg_range_pos: Mapped[float | None] = mapped_column(Float)
    avg_change_pct: Mapped[float | None] = mapped_column(Float)
    formula_version: Mapped[str] = mapped_column(String(24), nullable=False)

    __table_args__ = (
        UniqueConstraint("trade_date", "snapshot_at", "universe", name="uq_intraday_breadth_slot"),
        Index("ix_intraday_breadth_date_time", "trade_date", "snapshot_at"),
    )
