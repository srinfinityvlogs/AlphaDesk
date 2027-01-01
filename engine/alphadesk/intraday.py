"""Phase 7 optional item: broker-API Intraday Breadth job (intraday_v1.0).

Polls **Upstox Market Quote v3** for the full NSE mainboard cash universe (EQ + BE + BZ,
excluding ETFs/REITs) in batches of 500 instrument keys, computes aggregate breadth for the
current 5-minute slot and stores **one aggregate row per slot** (``intraday_breadth_snapshots``).
No per-stock intraday ticks are ever stored, keeping the dataset to a few MB per year.

Behaviour contract
------------------
* Sundays/holidays (``market_calendar.is_trading_day`` false) and times outside 09:15–15:30 IST
  are clean no-ops: no sample, no ingestion-run row, no freshness change.
* A slot is the IST 5-minute boundary (``09:15`` … ``15:30``). Re-running the same slot is an
  idempotent upsert of that one aggregate row. ``--force`` after the close stores the final
  quote snapshot into the ``15:30`` slot of the same trading day.
* No token configured → dataset freshness becomes ``Unavailable`` with an explicit note and no
  ingestion-run row is written (so an unconfigured optional feature cannot page the owner).
* Quote failures / zero coverage → ``FAILED`` run + freshness ``Update Failed``; coverage below
  ``min_covered_pct`` → ``PARTIAL`` run (sample rejected, nothing stored) + ``Update Failed``.
* Too few stocks with a non-zero day range (early minutes) → ``SKIPPED_WARMUP`` with no writes.
"""

from __future__ import annotations

import logging
import os
import time
from dataclasses import dataclass
from datetime import date, datetime, time as dt_time, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.engine import Connection, Engine

from alphadesk.calendar_seed import NSE_HOLIDAYS, now_ist
from alphadesk.collectors.upstox_intraday import (
    TOKEN_ENV,
    UpstoxQuoteError,
    compute_intraday_breadth,
    fetch_upstox_quotes,
)
from alphadesk.config import IST, IntradayConfig, Settings
from alphadesk.db import upsert_rows
from alphadesk.models import (
    IngestionRun,
    IntradayBreadthSnapshot,
    MarketCalendar,
    Stock,
)
from alphadesk.pipeline import _get_source_id, _update_freshness, seed_reference_tables

logger = logging.getLogger(__name__)

FORMULA_VERSION = "intraday_v1.0"
FRESHNESS_KEY = "intraday_breadth"
FRESHNESS_DISPLAY = "Intraday Breadth (intraday_v1.0)"
FRESHNESS_CADENCE = "Trading days every 5 min, 09:15–15:30 IST (scheduled on instabox)"
SOURCE_CODE = "UPSTOX_MARKET_QUOTES"
ENGINE_SOURCE_CODE = "ALPHADESK_INTRADAY_ENGINE"
UNIVERSE = "NSE_MAIN"
JOB_NAME = "sync_intraday_breadth"
RANGE_DEFINITION = "range_pos = (LTP - day_low) / (day_high - day_low), clamped 0..1"
UNIVERSE_LABEL = "NSE mainboard cash (EQ + BE + BZ, excl. ETFs/REITs)"


@dataclass(frozen=True)
class _Sources:
    quotes_id: int | None
    engine_id: int | None


def _parse_hhmm(raw: str) -> dt_time:
    parts = raw.strip().split(":")
    return dt_time(int(parts[0]), int(parts[1]))


def _floor_slot(now: datetime, interval_minutes: int) -> datetime:
    interval = max(1, int(interval_minutes))
    minute = (now.minute // interval) * interval
    return now.replace(minute=minute, second=0, microsecond=0)


def _is_trading_day(conn: Connection, d: date) -> bool:
    row = conn.execute(
        select(MarketCalendar.is_trading_day).where(MarketCalendar.cal_date == d)
    ).scalar_one_or_none()
    if row is not None:
        return bool(row)
    if d in NSE_HOLIDAYS:
        return NSE_HOLIDAYS[d][0] in ("MUHURAT", "SPECIAL")
    return d.weekday() < 5


def _ensure_sources(conn: Connection) -> _Sources:
    quotes_id = _get_source_id(conn, SOURCE_CODE)
    engine_id = _get_source_id(conn, ENGINE_SOURCE_CODE)
    if quotes_id is None or engine_id is None:
        seed_reference_tables(conn)
        quotes_id = _get_source_id(conn, SOURCE_CODE)
        engine_id = _get_source_id(conn, ENGINE_SOURCE_CODE)
    return _Sources(quotes_id=quotes_id, engine_id=engine_id)


def _record_run(
    conn: Connection,
    source_id: int | None,
    target_date: date,
    started_at: datetime,
    t0: float,
    status: str,
    *,
    rows_in: int = 0,
    rows_upserted: int = 0,
    rows_rejected: int = 0,
    error_message: str | None = None,
) -> None:
    if error_message is not None and len(error_message) > 4000:
        error_message = error_message[:4000] + " … [truncated]"
    conn.execute(
        IngestionRun.__table__.insert().values(
            source_id=source_id,
            job_name=JOB_NAME,
            target_date=target_date,
            started_at=started_at,
            finished_at=now_ist(),
            status=status,
            rows_in=rows_in,
            rows_upserted=rows_upserted,
            rows_rejected=rows_rejected,
            duration_ms=int((time.monotonic() - t0) * 1000),
            error_message=error_message,
        )
    )


def _range_note(cfg: IntradayConfig) -> str:
    return (
        f"One aggregate row per {cfg.sample_interval_minutes}-minute slot from "
        f"{cfg.session_open_ist} to {cfg.session_close_ist} IST. {RANGE_DEFINITION}; "
        f"near high >= {cfg.near_high_min_range_pos:.2f}, near low <= {cfg.near_low_max_range_pos:.2f} "
        "over stocks with a non-zero day range. Aggregate counters only — no per-stock ticks."
    )


def _load_universe(conn: Connection, cfg: IntradayConfig) -> list[str]:
    """Instrument keys (``NSE_EQ|<ISIN>``) for the active NSE mainboard cash universe."""
    rows = conn.execute(
        select(Stock.isin).where(
            Stock.is_active.is_(True),
            Stock.is_etf_or_reit.is_(False),
            Stock.series.in_(tuple(cfg.mainboard_series)),
            Stock.isin.is_not(None),
            Stock.isin != "",
        )
    ).all()
    keys: list[str] = []
    seen: set[str] = set()
    for (isin,) in rows:
        code = str(isin or "").strip().upper()
        if not code or code in seen:
            continue
        seen.add(code)
        keys.append(f"NSE_EQ|{code}")
    return keys


def _failure_details(cfg: IntradayConfig, message: str, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    details: dict[str, Any] = {
        "note": message,
        "error": message,
        "formula_version": cfg.formula_version,
        "universe": UNIVERSE,
        "universe_label": UNIVERSE_LABEL,
        "range_definition": RANGE_DEFINITION,
        "token_configured": True,
    }
    if extra:
        details.update(extra)
    return details


def _record_failure(
    engine: Engine,
    cfg: IntradayConfig,
    *,
    status: str,
    message: str,
    target_date: date,
    wall_start: datetime,
    t0: float,
    rows_in: int,
    extra: dict[str, Any] | None = None,
    freshness_status: str = "Update Failed",
) -> None:
    with engine.begin() as conn:
        sources = _ensure_sources(conn)
        _record_run(
            conn,
            sources.quotes_id,
            target_date,
            wall_start,
            t0,
            status,
            rows_in=rows_in,
            rows_upserted=0,
            error_message=message,
        )
        _update_freshness(
            conn,
            FRESHNESS_KEY,
            FRESHNESS_DISPLAY,
            sources.engine_id,
            freshness_status,
            FRESHNESS_CADENCE,
            warning_count=1,
            details=_failure_details(cfg, message, extra),
        )


def _mark_unavailable(engine: Engine, cfg: IntradayConfig, message: str, *, token_configured: bool) -> None:
    with engine.begin() as conn:
        sources = _ensure_sources(conn)
        _update_freshness(
            conn,
            FRESHNESS_KEY,
            FRESHNESS_DISPLAY,
            sources.engine_id,
            "Unavailable",
            FRESHNESS_CADENCE,
            warning_count=1,
            details={
                "note": message,
                "formula_version": cfg.formula_version,
                "universe": UNIVERSE,
                "universe_label": UNIVERSE_LABEL,
                "range_definition": RANGE_DEFINITION,
                "token_configured": token_configured,
            },
        )


def _base_result(
    status: str,
    message: str,
    *,
    trade_date: date,
    slot_ist: datetime,
    total: int,
    fetched: dict[str, Any],
    breadth: dict[str, Any],
    covered: int,
    coverage_pct: float | None,
    cfg: IntradayConfig,
) -> dict[str, Any]:
    quote_ts = breadth.get("quote_ts")
    return {
        "status": status,
        "message": message,
        "trade_date": trade_date.isoformat(),
        "sample_at": slot_ist.isoformat(),
        "sample_time_ist": slot_ist.strftime("%H:%M"),
        "universe": UNIVERSE,
        "universe_total": total,
        "requested": fetched.get("requested", 0),
        "returned": fetched.get("returned", 0),
        "missing": fetched.get("missing", 0),
        "batches": fetched.get("batches", 0),
        "covered_stocks": covered,
        "coverage_pct": coverage_pct,
        "ranged_stocks": breadth["ranged_stocks"],
        "no_range_stocks": breadth["no_range_stocks"],
        "advances": breadth["advances"],
        "declines": breadth["declines"],
        "unchanged": breadth["unchanged"],
        "near_high": breadth["near_high"],
        "near_low": breadth["near_low"],
        "mid_range": breadth["mid_range"],
        "pct_near_high": breadth["pct_near_high"],
        "pct_near_low": breadth["pct_near_low"],
        "pct_advancing": breadth["pct_advancing"],
        "avg_range_pos": breadth["avg_range_pos"],
        "avg_change_pct": breadth["avg_change_pct"],
        "quote_ts": quote_ts.isoformat() if isinstance(quote_ts, datetime) else None,
        "formula_version": cfg.formula_version,
        "rows_upserted": 0,
    }


def _skip_reason(covered: int, coverage_pct: float | None, ranged: int, cfg: IntradayConfig) -> str | None:
    if covered <= 0:
        return "no usable quotes"
    if coverage_pct is not None and coverage_pct < cfg.min_covered_pct:
        return f"coverage {coverage_pct:.1f}% below minimum {cfg.min_covered_pct:.0f}%"
    if ranged < cfg.min_ranged_stocks:
        return f"only {ranged} stock(s) with a non-zero day range (need {cfg.min_ranged_stocks})"
    return None


def run_intraday_breadth(
    engine: Engine,
    settings: Settings,
    *,
    now: datetime | None = None,
    dry_run: bool = False,
    force: bool = False,
) -> dict[str, Any]:
    """Collect one intraday breadth sample and store it (see module docstring contract)."""
    cfg = settings.intraday
    now_dt = (now if now is not None else now_ist()).astimezone(IST)
    wall_start = now_ist()
    t0 = time.monotonic()
    trade_date = now_dt.date()
    open_t = _parse_hhmm(cfg.session_open_ist)
    close_t = _parse_hhmm(cfg.session_close_ist)
    interval = max(1, int(cfg.sample_interval_minutes))
    close_guard = datetime.combine(trade_date, close_t, tzinfo=IST) + timedelta(minutes=interval)

    slot_ist = _floor_slot(now_dt, interval)
    if slot_ist.time() > close_t:
        slot_ist = datetime.combine(trade_date, close_t, tzinfo=IST)
    now_t = now_dt.time()

    if not dry_run:
        with engine.connect() as conn:
            trading = _is_trading_day(conn, trade_date)
        if not trading:
            return {
                "status": "SKIPPED_HOLIDAY",
                "message": f"{trade_date.isoformat()} is not an NSE trading day — no intraday sample collected.",
            }
        if now_t < open_t:
            return {
                "status": "SKIPPED_OUTSIDE_SESSION",
                "message": (
                    f"Before the {cfg.session_open_ist} IST open (now {now_dt:%H:%M} IST) — "
                    "no intraday sample collected."
                ),
            }
        if now_dt >= close_guard and not force:
            return {
                "status": "SKIPPED_OUTSIDE_SESSION",
                "message": (
                    f"Session closed at {cfg.session_close_ist} IST (now {now_dt:%H:%M} IST) — "
                    "no intraday sample collected. Use --force to store the final snapshot in the "
                    f"{cfg.session_close_ist} slot."
                ),
            }

    token = (os.getenv(TOKEN_ENV) or "").strip()
    with engine.connect() as conn:
        instrument_keys = _load_universe(conn, cfg)
    total = len(instrument_keys)

    if not token:
        message = f"{TOKEN_ENV} is not configured — broker-API intraday breadth is unavailable."
        if not dry_run:
            _mark_unavailable(engine, cfg, message, token_configured=False)
        return {"status": "MISSING_SOURCE", "message": message, "token_configured": False}
    if total == 0:
        message = "Equity master has no active NSE mainboard stocks with an ISIN — run `alphadesk seed-master` first."
        if not dry_run:
            _mark_unavailable(engine, cfg, message, token_configured=True)
        return {"status": "MISSING_SOURCE", "message": message, "token_configured": True}

    try:
        fetched = fetch_upstox_quotes(cfg, instrument_keys, token=token)
    except Exception as exc:  # noqa: BLE001 - recorded as FAILED and surfaced honestly
        message = str(exc) if isinstance(exc, UpstoxQuoteError) else f"{type(exc).__name__}: {exc}"
        message = f"Upstox quote fetch failed: {message}"[:500]
        if not dry_run:
            _record_failure(
                engine,
                cfg,
                status="FAILED",
                message=message,
                target_date=trade_date,
                wall_start=wall_start,
                t0=t0,
                rows_in=0,
                extra={"sample_at": slot_ist.isoformat()},
            )
        return {"status": "FAILED", "message": message, "sample_at": slot_ist.isoformat()}

    breadth = compute_intraday_breadth(
        fetched["quotes"],
        near_high_min=cfg.near_high_min_range_pos,
        near_low_max=cfg.near_low_max_range_pos,
    )
    covered = int(breadth["covered_stocks"])
    coverage_pct = round(covered / total * 100.0, 2) if total else None
    result = _base_result(
        "OK",
        "",
        trade_date=trade_date,
        slot_ist=slot_ist,
        total=total,
        fetched=fetched,
        breadth=breadth,
        covered=covered,
        coverage_pct=coverage_pct,
        cfg=cfg,
    )

    if dry_run:
        reason = _skip_reason(covered, coverage_pct, int(breadth["ranged_stocks"]), cfg)
        result["status"] = "DRY_RUN"
        result["would_store"] = reason is None
        result["message"] = (
            f"Dry run for the {slot_ist:%H:%M} IST slot: "
            + (
                f"would store {covered}/{total} covered ({coverage_pct:.1f}%), "
                f"{breadth['ranged_stocks']} ranged, near high {breadth['pct_near_high']}% / "
                f"near low {breadth['pct_near_low']}% — nothing written."
                if reason is None
                else f"would NOT store a sample ({reason}) — nothing written."
            )
        )
        return result

    if covered == 0:
        message = f"Upstox returned no usable quotes (0 of {total}) — sample rejected for {slot_ist:%H:%M} IST."
        _record_failure(
            engine,
            cfg,
            status="FAILED",
            message=message,
            target_date=trade_date,
            wall_start=wall_start,
            t0=t0,
            rows_in=int(fetched["returned"]),
            extra={"sample_at": slot_ist.isoformat(), "universe_total": total},
        )
        result.update(status="FAILED", message=message)
        return result

    if coverage_pct is not None and coverage_pct < cfg.min_covered_pct:
        message = (
            f"Coverage {covered}/{total} ({coverage_pct:.1f}%) is below the minimum "
            f"{cfg.min_covered_pct:.0f}% — sample rejected for {slot_ist:%H:%M} IST."
        )
        _record_failure(
            engine,
            cfg,
            status="PARTIAL",
            message=message,
            target_date=trade_date,
            wall_start=wall_start,
            t0=t0,
            rows_in=int(fetched["returned"]),
            extra={
                "sample_at": slot_ist.isoformat(),
                "covered": covered,
                "universe_total": total,
                "coverage_pct": coverage_pct,
                "min_covered_pct": cfg.min_covered_pct,
            },
        )
        result.update(status="PARTIAL", message=message)
        return result

    if int(breadth["ranged_stocks"]) < cfg.min_ranged_stocks:
        message = (
            f"Only {breadth['ranged_stocks']} stock(s) have a non-zero day range "
            f"(minimum {cfg.min_ranged_stocks}) at {slot_ist:%H:%M} IST — warm-up, no sample stored yet."
        )
        result.update(status="SKIPPED_WARMUP", message=message)
        return result

    quote_ts = breadth.get("quote_ts")
    quote_ts_iso = quote_ts.isoformat() if isinstance(quote_ts, datetime) else None
    slot_utc = slot_ist.astimezone(timezone.utc)
    row: dict[str, Any] = {
        "trade_date": trade_date,
        "snapshot_at": slot_utc,
        "quote_ts": quote_ts if isinstance(quote_ts, datetime) else None,
        "universe": UNIVERSE,
        "total_stocks": total,
        "covered_stocks": covered,
        "ranged_stocks": int(breadth["ranged_stocks"]),
        "no_range_stocks": int(breadth["no_range_stocks"]),
        "advances": int(breadth["advances"]),
        "declines": int(breadth["declines"]),
        "unchanged": int(breadth["unchanged"]),
        "near_high": int(breadth["near_high"]),
        "near_low": int(breadth["near_low"]),
        "mid_range": int(breadth["mid_range"]),
        "pct_near_high": breadth["pct_near_high"],
        "pct_near_low": breadth["pct_near_low"],
        "pct_advancing": breadth["pct_advancing"],
        "avg_range_pos": breadth["avg_range_pos"],
        "avg_change_pct": breadth["avg_change_pct"],
        "formula_version": FORMULA_VERSION,
    }
    details: dict[str, Any] = {
        "note": _range_note(cfg),
        "formula_version": cfg.formula_version,
        "universe": UNIVERSE,
        "universe_label": UNIVERSE_LABEL,
        "universe_size": total,
        "trade_date": trade_date.isoformat(),
        "sample_at": slot_ist.isoformat(),
        "sample_time_ist": slot_ist.strftime("%H:%M"),
        "quote_ts": quote_ts_iso,
        "covered": covered,
        "coverage_pct": coverage_pct,
        "ranged": int(breadth["ranged_stocks"]),
        "near_high": int(breadth["near_high"]),
        "near_low": int(breadth["near_low"]),
        "advances": int(breadth["advances"]),
        "declines": int(breadth["declines"]),
        "unchanged": int(breadth["unchanged"]),
        "near_high_min_range_pos": cfg.near_high_min_range_pos,
        "near_low_max_range_pos": cfg.near_low_max_range_pos,
        "avg_range_pos": breadth["avg_range_pos"],
        "avg_change_pct": breadth["avg_change_pct"],
        "min_covered_pct": cfg.min_covered_pct,
        "min_ranged_stocks": cfg.min_ranged_stocks,
        "sample_interval_minutes": interval,
        "range_definition": RANGE_DEFINITION,
        "source": "Upstox Market Quote v3",
        "source_code": SOURCE_CODE,
        "token_configured": True,
    }
    with engine.begin() as conn:
        sources = _ensure_sources(conn)
        upserted = upsert_rows(
            conn,
            IntradayBreadthSnapshot.__table__,
            [row],
            conflict_cols=["trade_date", "snapshot_at", "universe"],
        )
        total_rows = int(
            conn.execute(select(func.count()).select_from(IntradayBreadthSnapshot)).scalar_one()
        )
        _record_run(
            conn,
            sources.quotes_id,
            trade_date,
            wall_start,
            t0,
            "SUCCESS",
            rows_in=int(fetched["returned"]),
            rows_upserted=upserted,
        )
        _update_freshness(
            conn,
            FRESHNESS_KEY,
            FRESHNESS_DISPLAY,
            sources.engine_id,
            "Current",
            FRESHNESS_CADENCE,
            latest_data_date=trade_date,
            row_count=total_rows,
            warning_count=0,
            details=details,
            succeeded=True,
        )

    result.update(
        status="SUCCESS",
        rows_upserted=int(upserted),
        rows_total=total_rows,
        message=(
            f"Stored {slot_ist:%H:%M} IST sample for {trade_date.isoformat()} · "
            f"covered {covered}/{total} ({coverage_pct:.1f}%) · ranged {breadth['ranged_stocks']} · "
            f"near high {breadth['pct_near_high']}% / near low {breadth['pct_near_low']}% · "
            f"adv {breadth['advances']} / dec {breadth['declines']} / unch {breadth['unchanged']}"
        ),
    )
    return result
