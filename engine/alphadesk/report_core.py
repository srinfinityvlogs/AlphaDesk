"""Shared types, DB loaders and helpers for the Phase 5 report engine (report_v1.0).

The report engine is split into three modules:
  - ``report_core``     : constants, typed loaders, formatting and section context helpers.
  - ``report_builders`` : deterministic section templates (morning + two-stage post-market).
  - ``report_engine``   : external feed orchestration, hashing, revisions, persistence,
                          freshness accounting and optional Telegram delivery.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.engine import Connection

from alphadesk.calcs.reports import compute_streak, fmt_num
from alphadesk.models import (
    CorporateEvent,
    DailyPrice,
    FinancialResult,
    FpiSectorFlow,
    IndexConstituent,
    IndexDaily,
    IndexMaster,
    InstitutionalFlowDaily,
    MarketBreadthDaily,
    MarketCalendar,
    Sector,
    SectorMetricsDaily,
    Stock,
)

REPORT_FORMULA_VERSION = "report_v1.0"
REPORT_TYPES = ("MORNING", "PRELIM", "FINAL", "WEEKLY")
REPORT_TYPE_LABELS = {
    "MORNING": "8AM Pre-Market",
    "PRELIM": "Preliminary",
    "FINAL": "Full Day",
    "WEEKLY": "Weekly Wrap",
}

# Product edition names (the8amreport-style) -> stored report_type.
# PRELIM stays an internal early post-close read; the public "Full Day"
# edition is FINAL (20:00 IST, verified EOD inputs).
EDITION_ALIASES = {
    "8am": "MORNING",
    "morning": "MORNING",
    "prelim": "PRELIM",
    "full-day": "FINAL",
    "fullday": "FINAL",
    "final": "FINAL",
    "weekly": "WEEKLY",
}
EDITION_LABELS = {"MORNING": "8AM", "PRELIM": "Preliminary", "FINAL": "Full Day", "WEEKLY": "Weekly"}


def resolve_report_type(value: str | None) -> str | None:
    """Map an edition alias / report_type (any case) to the stored report_type."""
    if not value:
        return None
    key = value.strip().lower()
    if key in EDITION_ALIASES:
        return EDITION_ALIASES[key]
    upper = key.upper()
    return upper if upper in REPORT_TYPES else None


SLOT_LABELS = {
    "MORNING": "08:30 IST Pre-Market",
    "PRELIM": "16:15 IST Preliminary",
    "FINAL": "20:00 IST Full Day",
    "WEEKLY": "Weekly Wrap",
}

STATUS_LABELS = {
    "MORNING": "8AM Pre-Market",
    "PRELIMINARY": "Preliminary",
    "FINAL_VERIFIED": "Full Day — Verified",
    "FINAL_PARTIAL": "Full Day — Inputs Pending",
    "WEEKLY": "Weekly Wrap",
}

CORE_INDEX_SYMBOLS = (
    "NIFTY_50",
    "NIFTY_BANK",
    "INDIA_VIX",
    "NIFTY_500",
    "NIFTY_MIDCAP_150",
    "NIFTY_SMALLCAP_250",
    "NIFTY_TOTAL_MARKET",
)

# The "14-sector strip" in the post-market report: 14 liquid Nifty sectoral indices.
SECTOR_STRIP: list[tuple[str, str]] = [
    ("NIFTY_BANK", "Nifty Bank"),
    ("NIFTY_PRIVATE_BANK", "Nifty Private Bank"),
    ("NIFTY_PSU_BANK", "Nifty PSU Bank"),
    ("NIFTY_FINANCIAL_SERVICES", "Nifty Financial Services"),
    ("NIFTY_IT", "Nifty IT"),
    ("NIFTY_AUTO", "Nifty Auto"),
    ("NIFTY_FMCG", "Nifty FMCG"),
    ("NIFTY_PHARMA", "Nifty Pharma"),
    ("NIFTY_HEALTHCARE_INDEX", "Nifty Healthcare"),
    ("NIFTY_METAL", "Nifty Metal"),
    ("NIFTY_REALTY", "Nifty Realty"),
    ("NIFTY_OIL_GAS", "Nifty Oil & Gas"),
    ("NIFTY_CONSUMER_DURABLES", "Nifty Consumer Durables"),
    ("NIFTY_MEDIA", "Nifty Media"),
]

MONTHS_LONG = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)
MONTHS_SHORT = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


# ---------------------------------------------------------------------------
# Date / display formatting (locale independent)
# ---------------------------------------------------------------------------


def fmt_date_long(d: date | None) -> str:
    if d is None:
        return "—"
    return f"{WEEKDAYS[d.weekday()]}, {d.day} {MONTHS_LONG[d.month - 1]} {d.year}"


def fmt_date_med(d: date | None) -> str:
    if d is None:
        return "—"
    return f"{d.day} {MONTHS_SHORT[d.month - 1]} {d.year}"


def fmt_date_short(d: date | None) -> str:
    if d is None:
        return "—"
    return f"{d.day} {MONTHS_SHORT[d.month - 1]}"


def fmt_dt_ist(dt: datetime | str | None) -> str:
    if dt is None:
        return "—"
    if isinstance(dt, str):
        try:
            dt = datetime.fromisoformat(dt)
        except ValueError:
            return dt
    return f"{dt.day} {MONTHS_SHORT[dt.month - 1]} {dt.year}, {dt.strftime('%H:%M')} IST"


def as_ist(dt: datetime) -> datetime:
    from zoneinfo import ZoneInfo

    ist = ZoneInfo("Asia/Kolkata")
    if dt.tzinfo is None:
        return dt.replace(tzinfo=ist)
    return dt.astimezone(ist)


def _as_dict(obj: Any) -> dict[str, Any]:
    return {c.key: getattr(obj, c.key) for c in obj.__mapper__.column_attrs}


# ---------------------------------------------------------------------------
# Loaded model objects
# ---------------------------------------------------------------------------


@dataclass
class IndexInfo:
    symbol: str
    name: str
    trade_date: date
    open: float | None
    high: float | None
    low: float | None
    close: float
    points_change: float | None
    pct_change: float | None
    pe_ratio: float | None
    pb_ratio: float | None
    div_yield: float | None
    prev_close: float | None
    # ascending by date, ending at trade_date
    history: list[tuple[date, float]] = field(default_factory=list)

    def dma(self, sessions: int) -> float | None:
        if len(self.history) < sessions:
            return None
        vals = [c for _d, c in self.history[-sessions:] if c is not None]
        if len(vals) < sessions:
            return None
        return sum(vals) / sessions

    def ret_sessions(self, sessions: int) -> float | None:
        if len(self.history) <= sessions:
            return None
        base = self.history[-1 - sessions][1]
        if not base:
            return None
        return (self.close / base - 1.0) * 100.0

    def range_52w(self) -> tuple[float | None, float | None]:
        window = [c for _d, c in self.history[-252:] if c is not None]
        if not window:
            return (None, None)
        return (max(window), min(window))


@dataclass
class ReportData:
    report_type: str
    report_date: date
    expected_session: date
    prev_session: date | None
    indices: dict[str, IndexInfo | None] = field(default_factory=dict)
    breadth: dict[str, Any] | None = None
    sectors: dict[str, Any] | None = None
    movers: dict[str, Any] | None = None
    flows: dict[str, Any] | None = None
    fpi: dict[str, Any] | None = None
    sector_strip: list[dict[str, Any]] = field(default_factory=list)
    sector_strip_date: date | None = None
    events_today: list[dict[str, Any]] = field(default_factory=list)
    events_upcoming: list[dict[str, Any]] = field(default_factory=list)
    holidays: list[dict[str, Any]] = field(default_factory=list)
    results_cov: dict[str, Any] = field(default_factory=dict)
    prelim_quotes: dict[str, Any] | None = None
    global_snapshot: dict[str, Any] | None = None
    news: dict[str, Any] = field(default_factory=dict)

    def index(self, symbol: str) -> IndexInfo | None:
        return self.indices.get(symbol)


@dataclass
class ReportContext:
    report_type: str
    report_date: date
    generated_at: datetime
    data: ReportData
    sections: list[dict[str, Any]] = field(default_factory=list)
    missing: list[dict[str, Any]] = field(default_factory=list)
    cover: dict[str, Any] = field(default_factory=dict)

    def add_section(self, sid: str, title: str, kicker: str | None = None) -> dict[str, Any]:
        sec: dict[str, Any] = {
            "id": sid,
            "number": len(self.sections) + 1,
            "title": title,
            "kicker": kicker,
            "summary": None,
            "blocks": [],
            "sources": [],
            "missing": [],
        }
        self.sections.append(sec)
        return sec

    def add_missing(
        self,
        dataset: str,
        key: str,
        label: str,
        status: str,
        detail: str,
        section_id: str,
        *,
        required_for_final: bool = False,
    ) -> None:
        existing = next((m for m in self.missing if m["key"] == key), None)
        if existing is not None:
            if section_id not in existing["sections"]:
                existing["sections"].append(section_id)
            existing["required_for_final"] = existing["required_for_final"] or required_for_final
            return
        self.missing.append(
            {
                "dataset": dataset,
                "key": key,
                "label": label,
                "status": status,
                "detail": detail,
                "sections": [section_id],
                "required_for_final": required_for_final,
            }
        )

    def finalize(self) -> None:
        for sec in self.sections:
            labels: list[str] = []
            for m in self.missing:
                if sec["id"] in m["sections"] and m["label"] not in labels:
                    labels.append(m["label"])
            sec["missing"] = labels

    def news_items(self, section: str) -> list[dict[str, Any]]:
        items = (self.data.news or {}).get("items") or []
        return [i for i in items if i.get("section") == section]

    def news_feeds(self, section: str) -> list[dict[str, Any]]:
        feeds = (self.data.news or {}).get("feeds") or []
        return [f for f in feeds if f.get("section") == section]

    def news_failed_names(self, section: str) -> list[str]:
        failed = (self.data.news or {}).get("failed") or []
        failed_ids = {f.get("id") for f in failed}
        return [f["name"] for f in self.news_feeds(section) if f.get("id") in failed_ids]


# ---------------------------------------------------------------------------
# Calendar helpers
# ---------------------------------------------------------------------------


def get_calendar_row(conn: Connection, d: date) -> dict[str, Any] | None:
    row = (
        conn.execute(
            select(
                MarketCalendar.cal_date,
                MarketCalendar.exchange,
                MarketCalendar.is_trading_day,
                MarketCalendar.session_type,
                MarketCalendar.description,
            ).where(MarketCalendar.cal_date == d)
        )
        .mappings()
        .first()
    )
    return dict(row) if row else None


def prev_trading_day(conn: Connection, d: date) -> date | None:
    return conn.execute(
        select(func.max(MarketCalendar.cal_date)).where(
            MarketCalendar.is_trading_day.is_(True), MarketCalendar.cal_date < d
        )
    ).scalar_one_or_none()


def latest_trading_day_on_or_before(conn: Connection, d: date) -> date | None:
    return conn.execute(
        select(func.max(MarketCalendar.cal_date)).where(
            MarketCalendar.is_trading_day.is_(True), MarketCalendar.cal_date <= d
        )
    ).scalar_one_or_none()


# ---------------------------------------------------------------------------
# DB loaders (all queries are portable across Postgres & SQLite)
# ---------------------------------------------------------------------------


def _index_info_from_rows(symbol: str, name: str, rows: list[Any]) -> IndexInfo | None:
    """Build an IndexInfo from daily rows ordered newest-first (empty -> None)."""
    if not rows:
        return None
    latest = rows[0]
    prev_close = float(rows[1]["close"]) if len(rows) > 1 and rows[1]["close"] is not None else None
    close = float(latest["close"])
    pct = latest["pct_change"] if latest["pct_change"] is not None else (
        (close / prev_close - 1.0) * 100.0 if prev_close else None
    )
    pts = latest["points_change"] if latest["points_change"] is not None else (
        close - prev_close if prev_close is not None else None
    )
    history = [(r["trade_date"], float(r["close"])) for r in reversed(rows) if r["close"] is not None]
    return IndexInfo(
        symbol=symbol,
        name=name,
        trade_date=latest["trade_date"],
        open=latest["open"],
        high=latest["high"],
        low=latest["low"],
        close=close,
        points_change=pts,
        pct_change=pct,
        pe_ratio=latest["pe_ratio"],
        pb_ratio=latest["pb_ratio"],
        div_yield=latest["div_yield"],
        prev_close=prev_close,
        history=history,
    )


_INDEX_DAILY_COLUMNS = (
    IndexDaily.trade_date,
    IndexDaily.open,
    IndexDaily.high,
    IndexDaily.low,
    IndexDaily.close,
    IndexDaily.points_change,
    IndexDaily.pct_change,
    IndexDaily.pe_ratio,
    IndexDaily.pb_ratio,
    IndexDaily.div_yield,
)


def load_index(conn: Connection, symbol: str, up_to: date, limit: int = 260) -> IndexInfo | None:
    meta = conn.execute(
        select(IndexMaster.index_id, IndexMaster.name).where(IndexMaster.symbol == symbol)
    ).one_or_none()
    if meta is None:
        return None
    rows = (
        conn.execute(
            select(*_INDEX_DAILY_COLUMNS)
            .where(IndexDaily.index_id == meta.index_id, IndexDaily.trade_date <= up_to, IndexDaily.close.isnot(None))
            .order_by(IndexDaily.trade_date.desc())
            .limit(limit)
        )
        .mappings()
        .all()
    )
    return _index_info_from_rows(symbol, meta.name, list(rows))


def load_indices(
    conn: Connection, symbols: Iterable[str], up_to: date, limit: int = 260
) -> dict[str, IndexInfo | None]:
    """Batched equivalent of calling :func:`load_index` once per symbol.

    One query for all symbols (``IN`` clause + ``row_number()`` window to keep the latest
    ``limit`` rows per index, portable across Postgres & SQLite) instead of two queries per
    symbol. The returned dict preserves the input symbol order; a symbol with no master row
    or no daily rows up to ``up_to`` maps to ``None``, exactly as ``load_index`` returns.
    """
    result: dict[str, IndexInfo | None] = {symbol: None for symbol in symbols}
    if not result:
        return result
    ranked = (
        select(
            IndexMaster.symbol,
            IndexMaster.name,
            *_INDEX_DAILY_COLUMNS,
            func.row_number()
            .over(partition_by=IndexDaily.index_id, order_by=IndexDaily.trade_date.desc())
            .label("rn"),
        )
        .join(IndexDaily, IndexDaily.index_id == IndexMaster.index_id)
        .where(
            IndexMaster.symbol.in_(list(result)),
            IndexDaily.trade_date <= up_to,
            IndexDaily.close.isnot(None),
        )
        .subquery()
    )
    rows = (
        conn.execute(
            select(ranked)
            .where(ranked.c.rn <= limit)
            .order_by(ranked.c.symbol, ranked.c.trade_date.desc())
        )
        .mappings()
        .all()
    )
    grouped: dict[str, tuple[str, list[Any]]] = {}
    for row in rows:
        name, symbol_rows = grouped.setdefault(row["symbol"], (row["name"], []))
        symbol_rows.append(row)
    for symbol, (name, symbol_rows) in grouped.items():
        result[symbol] = _index_info_from_rows(symbol, name, symbol_rows)
    return result


def load_breadth(conn: Connection, up_to: date) -> dict[str, Any] | None:
    row = (
        conn.execute(
            select(MarketBreadthDaily)
            .where(MarketBreadthDaily.universe == "NSE_MAIN", MarketBreadthDaily.trade_date <= up_to)
            .order_by(MarketBreadthDaily.trade_date.desc())
            .limit(1)
        )
        .mappings()
        .first()
    )
    return dict(row) if row else None


def load_sectors(conn: Connection, up_to: date, benchmark_symbol: str = "NIFTY_TOTAL_MARKET") -> dict[str, Any] | None:
    bench_id = conn.execute(
        select(IndexMaster.index_id).where(IndexMaster.symbol == benchmark_symbol)
    ).scalar_one_or_none()
    if bench_id is None:
        return None
    latest_date = conn.execute(
        select(func.max(SectorMetricsDaily.trade_date)).where(
            SectorMetricsDaily.benchmark_index_id == bench_id,
            SectorMetricsDaily.timeframe == "daily",
            SectorMetricsDaily.trade_date <= up_to,
        )
    ).scalar_one_or_none()
    if latest_date is None:
        return None
    rows = (
        conn.execute(
            select(
                Sector.name.label("sector_name"),
                SectorMetricsDaily.rs_ratio,
                SectorMetricsDaily.rs_momentum,
                SectorMetricsDaily.quadrant,
                SectorMetricsDaily.rank_pos,
                SectorMetricsDaily.rank_change_15d,
                SectorMetricsDaily.ret_1d,
                SectorMetricsDaily.ret_4w,
                SectorMetricsDaily.pct_above_50dma,
                SectorMetricsDaily.advances,
                SectorMetricsDaily.declines,
                SectorMetricsDaily.members,
            )
            .join(Sector, Sector.sector_id == SectorMetricsDaily.sector_id)
            .where(
                SectorMetricsDaily.benchmark_index_id == bench_id,
                SectorMetricsDaily.timeframe == "daily",
                SectorMetricsDaily.trade_date == latest_date,
            )
        )
        .mappings()
        .all()
    )
    out: list[dict[str, Any]] = []
    for row in rows:
        out.append(
            {
                "sector": row["sector_name"],
                "rs_ratio": row["rs_ratio"],
                "rs_momentum": row["rs_momentum"],
                "quadrant": row["quadrant"],
                "rank_pos": row["rank_pos"],
                "rank_change_15d": row["rank_change_15d"],
                "ret_1d": row["ret_1d"],
                "ret_4w": row["ret_4w"],
                "pct_above_50dma": row["pct_above_50dma"],
                "advances": row["advances"],
                "declines": row["declines"],
                "members": row["members"],
            }
        )
    out.sort(key=lambda r: (r["rank_pos"] is None, r["rank_pos"] or 0, -(r["rs_ratio"] or 0), r["sector"]))
    return {"trade_date": latest_date, "benchmark": benchmark_symbol, "rows": out}


def load_movers(conn: Connection, session_date: date, universe: str = "NIFTY_50") -> dict[str, Any] | None:
    idx_id = conn.execute(
        select(IndexMaster.index_id).where(IndexMaster.symbol == universe)
    ).scalar_one_or_none()
    if idx_id is None:
        return None
    rows = conn.execute(
        select(
            Stock.symbol,
            Stock.company_name,
            DailyPrice.close,
            DailyPrice.prev_close,
            DailyPrice.traded_value_cr,
        )
        .join(IndexConstituent, IndexConstituent.stock_id == Stock.stock_id)
        .join(DailyPrice, DailyPrice.stock_id == Stock.stock_id)
        .where(
            IndexConstituent.index_id == idx_id,
            IndexConstituent.effective_from <= session_date,
            (IndexConstituent.effective_to.is_(None)) | (IndexConstituent.effective_to >= session_date),
            DailyPrice.trade_date == session_date,
            DailyPrice.series.in_(("EQ", "BE", "BZ")),
            DailyPrice.close.isnot(None),
            DailyPrice.prev_close.isnot(None),
            DailyPrice.prev_close > 0,
        )
    ).all()
    if not rows:
        return None
    items: list[dict[str, Any]] = []
    for symbol, company, close, prev_close, turnover in rows:
        if close is None or not prev_close:
            continue
        items.append(
            {
                "symbol": symbol,
                "company": company,
                "close": float(close),
                "pct_change": (float(close) / float(prev_close) - 1.0) * 100.0,
                "turnover_cr": float(turnover) if turnover is not None else None,
            }
        )
    if not items:
        return None
    ranked = sorted(items, key=lambda r: (r["pct_change"], r["symbol"]), reverse=True)
    gainers = ranked[:5]
    losers = sorted(items, key=lambda r: (r["pct_change"], r["symbol"]))[:5]
    return {
        "trade_date": session_date,
        "universe": universe,
        "count": len(items),
        "gainers": gainers,
        "losers": losers,
        "up": sum(1 for r in items if r["pct_change"] > 0),
        "down": sum(1 for r in items if r["pct_change"] < 0),
    }


def load_cash_flows(conn: Connection, up_to: date) -> dict[str, Any] | None:
    rows = (
        conn.execute(
            select(
                InstitutionalFlowDaily.trade_date,
                InstitutionalFlowDaily.category,
                InstitutionalFlowDaily.segment,
                InstitutionalFlowDaily.buy_cr,
                InstitutionalFlowDaily.sell_cr,
                InstitutionalFlowDaily.net_cr,
                InstitutionalFlowDaily.is_provisional,
            )
            .where(
                InstitutionalFlowDaily.segment == "CASH_PROVISIONAL",
                InstitutionalFlowDaily.trade_date <= up_to,
            )
            .order_by(InstitutionalFlowDaily.trade_date.asc(), InstitutionalFlowDaily.category.asc())
        )
        .mappings()
        .all()
    )
    if not rows:
        return None
    by_cat: dict[str, list[dict[str, Any]]] = {"FII": [], "DII": []}
    for r in rows:
        if r["category"] in by_cat:
            by_cat[r["category"]].append(dict(r))
    latest_date = max(r["trade_date"] for r in rows)
    latest: dict[str, dict[str, Any]] = {}
    streaks: dict[str, tuple[int, int]] = {}
    for cat, seq in by_cat.items():
        seq.sort(key=lambda r: r["trade_date"])
        if seq:
            streaks[cat] = compute_streak([r["net_cr"] for r in seq])
            if seq[-1]["trade_date"] == latest_date:
                latest[cat] = seq[-1]
    days = len({r["trade_date"] for r in rows})
    return {"latest_date": latest_date, "rows": latest, "streaks": streaks, "days": days}


def load_fpi_latest(conn: Connection, up_to: date) -> dict[str, Any] | None:
    period_end = conn.execute(
        select(func.max(FpiSectorFlow.period_end)).where(FpiSectorFlow.period_end <= up_to)
    ).scalar_one_or_none()
    if period_end is None:
        return None
    rows = [
        dict(r)
        for r in conn.execute(
            select(
                FpiSectorFlow.period_end,
                FpiSectorFlow.period_start,
                FpiSectorFlow.sector_name,
                FpiSectorFlow.row_type,
                FpiSectorFlow.display_order,
                FpiSectorFlow.net_equity_cr,
                FpiSectorFlow.net_total_cr,
                FpiSectorFlow.equity_streak_len,
                FpiSectorFlow.equity_streak_dir,
                FpiSectorFlow.cum_6m_net_equity_cr,
            )
            .where(FpiSectorFlow.period_end == period_end)
            .order_by(FpiSectorFlow.display_order.asc())
        )
        .mappings()
        .all()
    ]
    if not rows:
        return None
    sector_rows = [r for r in rows if r["row_type"] == "SECTOR"]
    sector_rows.sort(key=lambda r: (r["net_equity_cr"] is None, -(r["net_equity_cr"] or 0.0), r["sector_name"]))
    return {
        "period_end": period_end,
        "period_start": rows[0]["period_start"],
        "sectors": sector_rows,
        "top_bought": [r for r in sector_rows if (r["net_equity_cr"] or 0) > 0][:5],
        "top_sold": [r for r in reversed(sector_rows) if (r["net_equity_cr"] or 0) < 0][:5],
        "total": next((r for r in rows if r["row_type"] == "TOTAL"), None),
        "others": next((r for r in rows if r["row_type"] == "OTHER"), None),
        "six_month_leaders": sorted(
            [r for r in sector_rows if r["cum_6m_net_equity_cr"] is not None],
            key=lambda r: r["cum_6m_net_equity_cr"] or 0.0,
            reverse=True,
        )[:3],
    }


def load_events(conn: Connection, start: date, end: date) -> list[dict[str, Any]]:
    rows = conn.execute(
        select(
            CorporateEvent.event_date,
            CorporateEvent.event_type,
            CorporateEvent.title,
            Stock.symbol,
            Stock.company_name,
        )
        .join(Stock, Stock.stock_id == CorporateEvent.stock_id)
        .where(CorporateEvent.event_date >= start, CorporateEvent.event_date <= end)
        .order_by(CorporateEvent.event_date.asc(), Stock.symbol.asc())
    ).all()
    return [
        {
            "event_date": r.event_date,
            "event_type": r.event_type,
            "title": r.title,
            "symbol": r.symbol,
            "company_name": r.company_name,
        }
        for r in rows
    ]


def load_holidays(conn: Connection, start: date, end: date) -> list[dict[str, Any]]:
    rows = (
        conn.execute(
            select(MarketCalendar.cal_date, MarketCalendar.session_type, MarketCalendar.description)
            .where(
                MarketCalendar.cal_date >= start,
                MarketCalendar.cal_date <= end,
                MarketCalendar.is_trading_day.is_(False),
                MarketCalendar.session_type != "WEEKEND",
            )
            .order_by(MarketCalendar.cal_date.asc())
        )
        .mappings()
        .all()
    )
    return [dict(r) for r in rows]


def load_results_coverage(conn: Connection) -> dict[str, Any]:
    total_active = int(
        conn.execute(select(func.count()).select_from(Stock).where(Stock.is_active.is_(True))).scalar_one()
    )
    latest = conn.execute(
        select(FinancialResult.period_end, FinancialResult.fy_label)
        .order_by(FinancialResult.period_end.desc())
        .limit(1)
    ).one_or_none()
    if latest is None:
        return {"period_end": None, "fy_label": None, "reported": 0, "total_active": total_active, "coverage_pct": None}
    reported = int(
        conn.execute(
            select(func.count(func.distinct(FinancialResult.stock_id))).where(
                FinancialResult.period_end == latest.period_end
            )
        ).scalar_one()
    )
    return {
        "period_end": latest.period_end,
        "fy_label": latest.fy_label,
        "reported": reported,
        "total_active": total_active,
        "coverage_pct": round(reported / total_active * 100.0, 2) if total_active else None,
    }


def load_sector_strip(conn: Connection, target_date: date) -> tuple[list[dict[str, Any]], date | None]:
    symbols = [s for s, _n in SECTOR_STRIP]
    rows = conn.execute(
        select(IndexMaster.symbol, IndexDaily.trade_date, IndexDaily.close, IndexDaily.pct_change)
        .join(IndexDaily, IndexDaily.index_id == IndexMaster.index_id)
        .where(IndexMaster.symbol.in_(symbols), IndexDaily.trade_date == target_date)
    ).all()
    by_symbol = {r.symbol: r for r in rows}
    out: list[dict[str, Any]] = []
    for symbol, name in SECTOR_STRIP:
        r = by_symbol.get(symbol)
        if r is None or r.close is None:
            out.append({"symbol": symbol, "name": name, "close": None, "pct_change": None, "trade_date": None})
            continue
        out.append(
            {
                "symbol": symbol,
                "name": name,
                "close": float(r.close),
                "pct_change": float(r.pct_change) if r.pct_change is not None else None,
                "trade_date": r.trade_date,
            }
        )
    return out, target_date


def collect_report_data(
    conn: Connection,
    *,
    report_type: str,
    report_date: date,
    expected_session: date,
    prev_session: date | None,
    prelim_quotes: dict[str, Any] | None = None,
    global_snapshot: dict[str, Any] | None = None,
    news: dict[str, Any] | None = None,
) -> ReportData:
    data = ReportData(
        report_type=report_type,
        report_date=report_date,
        expected_session=expected_session,
        prev_session=prev_session,
        prelim_quotes=prelim_quotes,
        global_snapshot=global_snapshot,
        news=news or {"items": [], "feeds": [], "failed": [], "fetched_at": None},
    )
    up_to = expected_session
    data.indices = load_indices(conn, CORE_INDEX_SYMBOLS, up_to)
    data.breadth = load_breadth(conn, up_to)
    data.sectors = load_sectors(conn, up_to)
    data.movers = load_movers(conn, expected_session)
    data.flows = load_cash_flows(conn, up_to)
    data.fpi = load_fpi_latest(conn, up_to)
    data.results_cov = load_results_coverage(conn)
    data.holidays = load_holidays(conn, report_date + timedelta(days=1), report_date + timedelta(days=30))

    if report_type == "MORNING":
        data.events_today = load_events(conn, report_date, report_date)
        data.events_upcoming = load_events(conn, report_date + timedelta(days=1), report_date + timedelta(days=14))
    else:
        data.events_today = load_events(conn, report_date, report_date)
        data.events_upcoming = load_events(conn, report_date + timedelta(days=1), report_date + timedelta(days=14))
        data.sector_strip, data.sector_strip_date = load_sector_strip(conn, report_date)
    return data


def deep_copy_json(payload: Any) -> Any:
    return json.loads(json.dumps(payload, default=str))


def classify_sign_label(value: float | None) -> str:
    if value is None:
        return "—"
    if value > 0:
        return "net bought"
    if value < 0:
        return "net sold"
    return "flat"


def fmt_index_line(info: IndexInfo | None) -> str:
    if info is None:
        return "Unavailable"
    return f"{fmt_num(info.close)} ({info.pct_change:+.2f}%)" if info.pct_change is not None else fmt_num(info.close)
