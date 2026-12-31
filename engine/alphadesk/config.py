"""Centralized configuration for AlphaDesk engine."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

IST = ZoneInfo("Asia/Kolkata")

# Resolve repo root: engine/alphadesk/config.py -> repo root is 3 levels up
ENGINE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = ENGINE_DIR.parent

# Load root .env if present (never overrides explicit environment variables)
load_dotenv(REPO_ROOT / ".env", override=False)


def normalize_database_url(raw_url: str) -> str:
    """Normalize Postgres/Neon URLs to use psycopg v3 driver with SSL."""
    url = raw_url.strip()
    if not url:
        return url
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://") and "+psycopg" not in url:
        url = "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


@dataclass(frozen=True)
class BreadthConfig:
    """Configurable thresholds for Market Breadth & Regime Checklist (v1.0)."""

    weak_50dma_threshold: float = 40.0
    strong_50dma_threshold: float = 60.0
    big_move_pct: float = 4.5
    thrust_5d_pct: float = 20.0
    thrust_10d_pct: float = 20.0
    liquid_turnover_cr: float = 5.0
    jump_anomaly_pct: float = 35.0
    # Eligible main-board series for equal-weight breadth
    mainboard_series: tuple[str, ...] = ("EQ", "BE", "BZ")
    # How many trailing sessions of stock_indicators_daily to retain in hot DB (Neon 1 GB budget)
    indicator_hot_sessions: int = 130
    # How many years of daily_prices to retain in hot DB
    price_hot_days: int = 1100
    formula_version: str = "breadth_v1.0"
    indicator_version: str = "ind_v1.1"
    # Swing setups / presets run on liquid mainboard names (₹ cr 20-day median turnover floor)
    liquid_turnover_cr: float = 5.0


@dataclass(frozen=True)
class SectorConfig:
    """Configurable windows for Sector Intelligence & RRG approximation (sector_v1.0)."""

    formula_version: str = "sector_v1.0"
    # RRG benchmarks (all must exist in indices + index_daily)
    benchmarks: tuple[str, ...] = (
        "NIFTY_50",
        "NIFTY_500",
        "NIFTY_MIDCAP_150",
        "NIFTY_SMALLCAP_250",
        "NIFTY_TOTAL_MARKET",
    )
    overview_benchmark: str = "NIFTY_TOTAL_MARKET"
    # RRG windows: (slow SMA observations, EMA smoothing observations)
    daily_slow_sma: int = 50
    daily_ema: int = 15
    weekly_slow_sma: int = 10
    weekly_ema: int = 3
    ret_4w_sessions: int = 20
    rank_change_sessions: int = 15
    # Sectors with fewer mapped members are shown but flagged thin
    thin_members_threshold: int = 5


@dataclass(frozen=True)
class FundamentalsConfig:
    """Configurable rules for quarterly results, YoY, post-result move & sector aggregates (fund_v1.0)."""

    formula_version: str = "fund_v1.0"
    # AlphaDesk verdict threshold: strong profit growth with sales growth
    post_result_cutoff_minutes: int = 15 * 60 + 30  # 15:30 IST
    # Yahoo Finance fallback coverage defaults (partial third-party data; personal use)
    yahoo_default_limit: int = 500
    yahoo_min_at20_cr: float = 5.0
    yahoo_pause_s: float = 0.3
    # Sector blended score needs at least this many reported companies to be ranked
    sector_min_reported: int = 2
    # Winsorisation bounds for YoY growth in sector rankings (%)
    yoy_clip_pct: float = 200.0


@dataclass(frozen=True)
class FlowConfig:
    """Configurable rules for Institutional Flows (flow_v1.0)."""

    formula_version: str = "flow_v1.0"
    # Earliest NSDL fortnight that uses the current 23-sector taxonomy (file Apr302022).
    fpi_since: date = date(2022, 4, 30)
    # Empirical backtest: net equity flow at or above +/- this many ₹ cr is a signal.
    backtest_threshold_cr: float = 1000.0
    # Trailing fortnights used for the "6M cumulative net" metric (6 months ≈ 12 fortnights).
    cum_window_fortnights: int = 12
    # NSDL static pages are served from the /web/ root.
    nsdl_web_root: str = "https://www.fpi.nsdl.co.in/web"
    nsdl_selection_path: str = "/Reports/FPI_Fortnightly_Selection.aspx"
    nsdl_static_dir: str = "/StaticReports/Fortnightly_Sector_wise_FII_Investment_Data"
    # NSE FII/DII provisional cash endpoint (latest session only; needs a cookie warm-up).
    nse_fii_dii_bootstrap_url: str = "https://www.nseindia.com/reports/fii-dii"
    nse_fii_dii_api_url: str = "https://www.nseindia.com/api/fiidiiTradeReact"
    # Optional Upstox Market Information API (NSE cash only; needs a personal Analytics Token).
    upstox_base_url: str = "https://api.upstox.com/v2/market"
    # NSE bulk/block deals: historical CSV download (csv=true returns the full
    # range; the JSON variant caps at ~70 rows) + latest-day archive CSVs.
    nse_deals_bootstrap_url: str = "https://www.nseindia.com/report-detail/display-bulk-and-block-deals"
    nse_deals_api_url: str = "https://www.nseindia.com/api/historicalOR/bulk-block-short-deals"
    nse_bulk_archive_url: str = "https://nsearchives.nseindia.com/content/equities/bulk.csv"
    nse_block_archive_url: str = "https://nsearchives.nseindia.com/content/equities/block.csv"
    # Screener.in quarterly shareholding pattern (aggregated from exchange filings).
    screener_base_url: str = "https://www.screener.in/company"
    shareholding_default_limit: int = 750
    shareholding_min_at20_cr: float = 5.0
    shareholding_pause_s: float = 1.0


@dataclass(frozen=True)
class ReportConfig:
    """Configurable rules for the Phase 5 automated report engine (report_v1.0)."""

    formula_version: str = "report_v1.0"
    # Scheduled editions in IST (weekdays, holiday-gated by market_calendar).
    morning_slot_ist: str = "08:30"
    prelim_slot_ist: str = "16:15"
    final_slot_ist: str = "20:00"
    # Max age (days) of a reused global snapshot when a fresh fetch fails.
    global_fallback_max_age_days: int = 4
    # Per-feed RSS item cap stored in a report snapshot.
    rss_items_per_feed: int = 8
    # Default report reader base URL used for Telegram links.
    telegram_enabled: bool = field(
        default_factory=lambda: bool(os.getenv("TELEGRAM_BOT_TOKEN", "").strip())
        and bool(os.getenv("TELEGRAM_CHAT_ID", "").strip())
    )
    # Weekly wrap slot (Saturday morning IST; covers the week just ended).
    weekly_slot_ist: str = "09:00 Sat"
    # Optional SMTP email delivery (Wave C1). All of host/from/to must be set;
    # username/password only when the provider requires auth (e.g. Gmail app
    # password). Fail-soft: unconfigured email is SKIPPED, never an error.
    smtp_host: str = field(default_factory=lambda: os.getenv("SMTP_HOST", "").strip())
    smtp_port: int = field(default_factory=lambda: int(os.getenv("SMTP_PORT", "587") or "587"))
    smtp_username: str = field(default_factory=lambda: os.getenv("SMTP_USERNAME", "").strip())
    smtp_password: str = field(default_factory=lambda: os.getenv("SMTP_PASSWORD", ""))
    smtp_use_tls: bool = field(
        default_factory=lambda: os.getenv("SMTP_USE_TLS", "1").strip().lower() not in ("0", "false", "no")
    )
    email_from: str = field(default_factory=lambda: os.getenv("REPORT_EMAIL_FROM", "").strip())
    email_to: str = field(default_factory=lambda: os.getenv("REPORT_EMAIL_TO", "").strip())

    @property
    def email_enabled(self) -> bool:
        return bool(self.smtp_host and self.email_from and self.email_to)


@dataclass(frozen=True)
class ResearchConfig:
    """Configurable rules for Phase 6 Market Data Intelligence (study_v1.0)."""

    formula_version: str = "study_v1.0"
    history_years: int = 20
    # Rolling window used by the Multibaggers study (5 calendar years ≈ 1,260 sessions).
    five_year_sessions: int = 1260
    # Minimum sessions required after a candidate base before it can qualify.
    min_future_sessions: int = 250
    # Rolling 5Y qualifying thresholds for Multibaggers.
    multibagger_threshold: float = 5.0
    multibagger_ten_threshold: float = 10.0
    # Dip / rise thresholds for Comebacks.
    comeback_drawdown_pct: float = 90.0
    comeback_rise_multiple: float = 5.0
    # Default number of recent trading sessions for which Data Points are generated.
    data_point_days: int = 10
    # yfinance batch size for the one-time cold archive backfill.
    yahoo_batch_size: int = 60


@dataclass(frozen=True)
class OpsConfig:
    """Configurable rules for Phase 7 personal operations (ops_v1.0)."""

    formula_version: str = "ops_v1.0"
    # Alert when the hot Postgres database crosses this share of the 1 GB Neon free tier.
    db_alert_pct: float = 80.0
    db_critical_pct: float = 90.0
    # Failed / partial runs newer than this many hours are called out in a health digest.
    failed_run_lookback_hours: int = 24
    # A trading day's NSE EOD data is expected after this IST time (daily cron runs 19:30).
    eod_expected_after_ist: str = "19:00"
    # A local backup older than this many days is called out in a health digest.
    backup_max_age_days: int = 8
    # Number of local backup archives to keep in data/backups/.
    backup_keep: int = 7
    # Telegram messages are capped by the Bot API; long digests are trimmed safely.
    telegram_max_chars: int = 3500


@dataclass(frozen=True)
class IntradayConfig:
    """Configurable rules for broker-API Intraday Breadth (intraday_v1.0)."""

    formula_version: str = "intraday_v1.0"
    # Upstox full market quotes (personal Analytics Token; max 500 instrument keys per request).
    quote_url: str = "https://api.upstox.com/v3/market-quote/quotes"
    quote_batch_size: int = 500
    quote_timeout_s: float = 25.0
    sample_interval_minutes: int = 5
    # Last sample slot is 15:30; runs up to 15:34:59 still map to the 15:30 slot.
    session_open_ist: str = "09:15"
    session_close_ist: str = "15:30"
    # Range position = (LTP - day low) / (day high - day low), 0..1.
    near_high_min_range_pos: float = 0.80  # top 20% of the day's range
    near_low_max_range_pos: float = 0.20  # bottom 20% of the day's range
    # Guard rails: a sample is rejected when quote coverage is too low, or not stored yet when
    # too few stocks have an established intraday range (early opening minutes).
    min_covered_pct: float = 80.0
    min_ranged_stocks: int = 100
    mainboard_series: tuple[str, ...] = ("EQ", "BE", "BZ")


_LLM_PROVIDER_URLS = {
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
    "groq": "https://api.groq.com/openai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "openai": "https://api.openai.com/v1",
}
_LLM_PROVIDER_KEYS = {
    "gemini": "GEMINI_API_KEY",
    "groq": "GROQ_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
    "openai": "OPENAI_API_KEY",
}


def _llm_provider() -> str:
    return os.getenv("LLM_PROVIDER", "").strip().lower()


def _default_llm_api_key() -> str:
    explicit = os.getenv("LLM_API_KEY", "").strip()
    if explicit:
        return explicit
    provider = _llm_provider()
    if provider:
        key_var = _LLM_PROVIDER_KEYS.get(provider)
        return os.getenv(key_var, "").strip() if key_var else ""
    for var in _LLM_PROVIDER_KEYS.values():
        value = os.getenv(var, "").strip()
        if value:
            return value
    return ""


def _default_llm_base_url() -> str:
    """Default OpenAI-compatible base URL for the selected/available key."""
    explicit = os.getenv("LLM_BASE_URL", "").strip()
    if explicit:
        return explicit.rstrip("/")
    provider = _llm_provider()
    if provider:
        return _LLM_PROVIDER_URLS.get(provider, "")
    if os.getenv("LLM_API_KEY", "").strip() or os.getenv("OPENAI_API_KEY", "").strip():
        return _LLM_PROVIDER_URLS["openai"]
    for name in ("gemini", "groq", "openrouter"):
        if os.getenv(_LLM_PROVIDER_KEYS[name], "").strip():
            return _LLM_PROVIDER_URLS[name]
    return ""


@dataclass(frozen=True)
class LlmConfig:
    """Optional LLM summariser for con-call transcripts (OpenAI-compatible API).

    Free-tier friendly: Gemini, Groq and OpenRouter all expose an
    OpenAI-compatible ``/chat/completions`` endpoint. Set ``LLM_PROVIDER``
    (``gemini`` / ``groq`` / ``openrouter`` / ``openai``) to pick one when
    several provider keys are present; without it the first configured key in
    the order ``LLM_API_KEY`` → Gemini → Groq → OpenRouter → OpenAI is used.
    Unconfigured (no key or no model) leaves ``sync-concalls`` on
    deterministic extractive summaries.
    """

    api_key: str = field(default_factory=_default_llm_api_key)
    model: str = field(default_factory=lambda: os.getenv("LLM_MODEL", "").strip())
    base_url: str = field(default_factory=_default_llm_base_url)
    max_input_chars: int = field(
        default_factory=lambda: int(os.getenv("LLM_MAX_INPUT_CHARS", "18000") or "18000")
    )
    timeout_s: int = field(
        default_factory=lambda: int(os.getenv("LLM_TIMEOUT_SECONDS", "90") or "90")
    )

    @property
    def enabled(self) -> bool:
        return bool(self.api_key and self.model and self.base_url)


@dataclass(frozen=True)
class Settings:
    app_name: str = field(default_factory=lambda: os.getenv("APP_NAME", "AlphaDesk"))
    database_url: str = field(
        default_factory=lambda: normalize_database_url(os.getenv("DATABASE_URL", ""))
    )
    data_dir: Path = field(
        default_factory=lambda: (REPO_ROOT / os.getenv("DATA_DIR", "data")).resolve()
    )
    initial_backfill_months: int = field(
        default_factory=lambda: int(os.getenv("INITIAL_BACKFILL_MONTHS", "18"))
    )
    index_history_years: int = field(
        default_factory=lambda: int(os.getenv("INDEX_HISTORY_YEARS", "6"))
    )
    # Optional instant web-cache refresh after ingest (see ops/revalidate.py).
    # Both must be set to enable: the deployed web app's base URL and the shared
    # bearer secret also configured as REVALIDATE_SECRET in Vercel. ALPHADESK_WEB_URL
    # falls back to APP_BASE_URL (already used for Telegram links) when unset.
    alphadesk_web_url: str = field(
        default_factory=lambda: (
            os.getenv("ALPHADESK_WEB_URL", "").strip() or os.getenv("APP_BASE_URL", "").strip()
        ).rstrip("/")
    )
    revalidate_secret: str = field(
        default_factory=lambda: os.getenv("REVALIDATE_SECRET", "").strip()
    )
    http_timeout_s: int = 30
    http_max_retries: int = 3
    polite_delay_s: float = 0.35
    breadth: BreadthConfig = field(default_factory=BreadthConfig)
    sector: SectorConfig = field(default_factory=SectorConfig)
    fundamentals: FundamentalsConfig = field(default_factory=FundamentalsConfig)
    flows: FlowConfig = field(default_factory=FlowConfig)
    reports: ReportConfig = field(default_factory=ReportConfig)
    research: "ResearchConfig" = field(default_factory=lambda: ResearchConfig())
    ops: OpsConfig = field(default_factory=OpsConfig)
    intraday: IntradayConfig = field(default_factory=IntradayConfig)
    llm: LlmConfig = field(default_factory=LlmConfig)

    @property
    def raw_dir(self) -> Path:
        return self.data_dir / "raw"

    @property
    def parquet_dir(self) -> Path:
        return self.data_dir / "parquet"

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith("postgresql")

    def require_database_url(self) -> str:
        if not self.database_url:
            raise RuntimeError(
                "DATABASE_URL is not set. Add your free Neon Postgres connection string "
                "to `.env` at the project root (see `.env.example`), or pass `--db sqlite:///...` "
                "for isolated local testing."
            )
        return self.database_url


def get_settings(db_override: str | None = None) -> Settings:
    base = Settings()
    if db_override:
        return Settings(
            app_name=base.app_name,
            database_url=normalize_database_url(db_override),
            data_dir=base.data_dir,
            initial_backfill_months=base.initial_backfill_months,
            index_history_years=base.index_history_years,
            alphadesk_web_url=base.alphadesk_web_url,
            revalidate_secret=base.revalidate_secret,
            breadth=base.breadth,
            sector=base.sector,
            fundamentals=base.fundamentals,
            flows=base.flows,
            reports=base.reports,
            research=base.research,
            ops=base.ops,
            intraday=base.intraday,
            llm=base.llm,
        )
    return base
