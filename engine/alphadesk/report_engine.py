"""Phase 5 report engine (report_v1.0): scheduling gate, assembly, revisions, freshness, Telegram.

Public entrypoint: :func:`generate_report`.

Behaviour contract
------------------
* Reports are generated for weekdays that are NSE trading days in ``market_calendar``; a
  weekend/holiday date is a clean ``SKIPPED_HOLIDAY`` no-op (no report row, no freshness write).
* MORNING (08:30 IST) covers the upcoming trading day and uses the prior trading session as its
  reference session. PRELIM (16:15 IST) and FINAL (20:00 IST) cover today's session.
* Every row in ``reports`` is an immutable snapshot. Regenerating the same
  ``(report_type, report_date)`` with identical content (timestamps excluded) is a no-op;
  changed content inserts ``revision + 1`` and flips ``is_latest``.
* Missing inputs are never estimated: they are listed in ``missing_inputs_json`` and reflected in
  the edition status (``FINAL_PARTIAL`` when any input required for a final report is missing).
* External feeds (Yahoo global snapshot, Yahoo preliminary quotes, RSS headlines, Telegram) are
  optional and degrade honestly. A failed global fetch can reuse the latest stored snapshot for
  up to ``ReportConfig.global_fallback_max_age_days`` days, clearly marked as fallback.
"""

from __future__ import annotations

import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, update
from sqlalchemy.engine import Connection

from alphadesk.calcs.reports import content_hash, count_words, fmt_cr, fmt_num, fmt_pct
from alphadesk.calendar_seed import now_ist
from alphadesk.collectors.report_feeds import (
    fetch_global_snapshot,
    fetch_prelim_index_quotes,
    fetch_rss_items,
    send_telegram_message,
)
from alphadesk.config import Settings
from alphadesk.models import Report
from alphadesk.pipeline import (
    _get_source_id,
    _log_run_end,
    _log_run_start,
    _update_freshness,
)
from alphadesk.report_builders import build_morning_content, build_postmarket_content, build_weekly_content
from alphadesk.report_core import (
    REPORT_FORMULA_VERSION,
    REPORT_TYPES,
    SLOT_LABELS,
    STATUS_LABELS,
    ReportContext,
    collect_report_data,
    deep_copy_json,
    fmt_date_long,
    fmt_date_med,
    get_calendar_row,
    latest_trading_day_on_or_before,
    prev_trading_day,
    resolve_report_type,
)

logger = logging.getLogger(__name__)

IST = ZoneInfo("Asia/Kolkata")
REPORT_SOURCE_CODE = "ALPHADESK_REPORT_ENGINE"
FRESHNESS_KEY = "reports"
FRESHNESS_DISPLAY = "Automated Reports (report_v1.0)"
FRESHNESS_CADENCE = "Weekdays 08:30 (8AM), 16:15 (Prelim) & 20:00 (Full Day) IST + Weekly wrap Sat"
VOLATILE_KEYS = ("fetched_at", "generated_at")


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------


def _strip_volatile(obj: Any) -> Any:
    """Recursively drop fetch/generation timestamps so identical content hashes identically."""
    if isinstance(obj, dict):
        return {k: _strip_volatile(v) for k, v in obj.items() if k not in VOLATILE_KEYS}
    if isinstance(obj, list):
        return [_strip_volatile(v) for v in obj]
    return obj


def _as_ist(now: datetime | None) -> datetime:
    if now is None:
        return now_ist()
    if now.tzinfo is None:
        return now.replace(tzinfo=IST)
    return now.astimezone(IST)


def _edition_status(report_type: str, missing: list[dict[str, Any]]) -> str:
    if report_type == "MORNING":
        return "MORNING"
    if report_type == "WEEKLY":
        return "WEEKLY"
    if report_type == "PRELIM":
        return "PRELIMINARY"
    return "FINAL_PARTIAL" if any(m.get("required_for_final") for m in missing) else "FINAL_VERIFIED"


def _titles(report_type: str, report_date: date, expected_session: date, status: str) -> tuple[str, str]:
    long_date = fmt_date_long(report_date)
    if report_type == "MORNING":
        return (
            f"8AM Report — {long_date}",
            f"08:30 IST pre-market edition · reference session {fmt_date_med(expected_session)}",
        )
    if report_type == "WEEKLY":
        return (
            f"Weekly Wrap — week ended {long_date}",
            "Weekly edition · index moves, breadth, sector rotation, flows and the week ahead",
        )
    if report_type == "PRELIM":
        return (
            f"Post-Market Preliminary — {long_date}",
            "16:15 IST edition · official EOD inputs may still be pending",
        )
    if status == "FINAL_VERIFIED":
        return (f"Full Day Report — {long_date}", "20:00 IST edition · verified against stored NSE EOD data")
    return (f"Full Day Report — {long_date}", "20:00 IST edition · some official inputs pending")


def _hash_payload(
    *,
    report_type: str,
    report_date: date,
    status: str,
    title: str,
    subtitle: str,
    reference_session: date | None,
    sections: list[dict[str, Any]],
    missing: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "formula_version": REPORT_FORMULA_VERSION,
        "report_type": report_type,
        "report_date": report_date.isoformat(),
        "status": status,
        "title": title,
        "subtitle": subtitle,
        "reference_session": reference_session.isoformat() if reference_session else None,
        "sections": _strip_volatile(sections),
        "missing_inputs": missing,
    }


# ---------------------------------------------------------------------------
# Global snapshot fallback
# ---------------------------------------------------------------------------


def _latest_stored_snapshot(conn: Connection, now: datetime, max_age_days: int) -> dict[str, Any] | None:
    rows = (
        conn.execute(
            select(
                Report.report_id,
                Report.report_type,
                Report.report_date,
                Report.revision,
                Report.global_snapshot_json,
                Report.generated_at,
            )
            .where(Report.global_snapshot_json.isnot(None))
            .order_by(Report.generated_at.desc())
            .limit(12)
        )
        .mappings()
        .all()
    )
    for row in rows:
        snap = row["global_snapshot_json"] or {}
        if snap.get("status") not in ("ok", "partial"):
            continue
        if not (snap.get("indices") or snap.get("commodities_fx")):
            continue
        fetched_raw = snap.get("fetched_at")
        if not fetched_raw:
            continue
        try:
            fetched = _as_ist(datetime.fromisoformat(str(fetched_raw)))
        except ValueError:
            continue
        if now - fetched > timedelta(days=max_age_days):
            continue
        return {
            "snapshot": snap,
            "reused_from": {
                "report_id": row["report_id"],
                "report_type": row["report_type"],
                "report_date": row["report_date"].isoformat(),
                "revision": row["revision"],
            },
        }
    return None


def _resolve_global_snapshot(
    *,
    now: datetime,
    fetch_global: bool,
    fallback: dict[str, Any] | None,
    fetcher: Any = None,
) -> dict[str, Any]:
    fetcher = fetcher or fetch_global_snapshot
    live: dict[str, Any] | None = None
    if fetch_global:
        try:
            live = fetcher(now)
        except Exception as exc:  # noqa: BLE001 - fetcher should not raise, but stay defensive
            live = {
                "fetched_at": now.isoformat(),
                "source": "Yahoo Finance (yfinance)",
                "status": "failed",
                "indices": [],
                "commodities_fx": [],
                "failed": [],
                "error": f"{type(exc).__name__}: {str(exc)[:200]}",
            }
        if live and live.get("status") in ("ok", "partial") and (live.get("indices") or live.get("commodities_fx")):
            return live
    if fallback is not None:
        reused = deep_copy_json(fallback["snapshot"])
        reused["status"] = "fallback"
        reused["reused_from"] = fallback["reused_from"]
        reused["live_error"] = (
            (live or {}).get("error")
            or (None if fetch_global else "Live global fetch was disabled for this run (--no-global).")
            or "Live global fetch returned no usable rows."
        )
        return reused
    if live is not None:
        return live
    return {
        "fetched_at": now.isoformat(),
        "source": "Yahoo Finance (yfinance)",
        "status": "failed",
        "indices": [],
        "commodities_fx": [],
        "failed": [],
        "error": "Global snapshot was not fetched for this run and no stored snapshot is available.",
    }


def _prelim_quotes_enabled(conn: Connection, report_date: date) -> bool:
    """Only fetch Yahoo preliminary quotes when the official Nifty 50 EOD for T is absent."""
    from alphadesk.models import IndexDaily, IndexMaster

    row = conn.execute(
        select(IndexDaily.trade_date)
        .join(IndexMaster, IndexMaster.index_id == IndexDaily.index_id)
        .where(IndexMaster.symbol == "NIFTY_50", IndexDaily.trade_date == report_date)
    ).first()
    return row is None


# ---------------------------------------------------------------------------
# Telegram summary
# ---------------------------------------------------------------------------


def _signed_pct(value: float | None) -> str:
    return fmt_pct(value, 2, signed=True) if value is not None else "—"


def _telegram_summary(
    *,
    report_type: str,
    title: str,
    status: str,
    cover: dict[str, Any],
    missing: list[dict[str, Any]],
    report_id: int,
    revision: int,
) -> str:
    pending = [m for m in missing if m.get("status") == "Pending Update"]
    unavailable = [m for m in missing if m.get("status") == "Unavailable"]
    lines = [f"AlphaDesk · {title}", STATUS_LABELS.get(status, status) + (f" · rev {revision}" if revision > 1 else "")]

    if report_type == "MORNING":
        nifty = cover.get("nifty_close")
        if nifty is not None:
            bits = [f"Nifty 50 {fmt_num(nifty)} ({_signed_pct(cover.get('nifty_pct'))})"]
            if cover.get("bank_nifty_close") is not None:
                bits.append(f"Bank Nifty {fmt_num(cover.get('bank_nifty_close'))} ({_signed_pct(cover.get('bank_nifty_pct'))})")
            if cover.get("vix") is not None:
                bits.append(f"VIX {fmt_num(cover.get('vix'))}")
            lines.append(" · ".join(bits))
        if cover.get("fii_net_cr") is not None or cover.get("dii_net_cr") is not None:
            fii = cover.get("fii_net_cr")
            dii = cover.get("dii_net_cr")
            lines.append(f"FII cash {fmt_cr(fii, 1)} · DII cash {fmt_cr(dii, 1)}")
        lines.append(f"Reference session: {cover.get('reference_session', '—')}")
    else:
        nifty = cover.get("nifty_close")
        if nifty is not None:
            tag = " (prelim)" if cover.get("nifty_is_prelim") else ""
            bits = [f"Nifty 50 {fmt_num(nifty)} ({_signed_pct(cover.get('nifty_pct'))}){tag}"]
            if cover.get("bank_nifty_close") is not None:
                bits.append(f"Bank Nifty {fmt_num(cover.get('bank_nifty_close'))} ({_signed_pct(cover.get('bank_nifty_pct'))})")
            if cover.get("vix") is not None:
                bits.append(f"VIX {fmt_num(cover.get('vix'))}")
            lines.append(" · ".join(bits))
        else:
            lines.append("Nifty 50 close: Pending Update")
        if cover.get("breadth_label"):
            lines.append(f"Breadth: {cover['breadth_label']} · Regime: {cover.get('regime_label') or '—'}")
        fii = cover.get("fii_net_cr")
        dii = cover.get("dii_net_cr")
        if fii is not None or dii is not None:
            lines.append(f"FII cash {fmt_cr(fii, 1)} · DII cash {fmt_cr(dii, 1)}")

    if pending or unavailable:
        lines.append(f"Inputs: {len(pending)} pending · {len(unavailable)} unavailable (listed in the report)")
    base = os.getenv("APP_BASE_URL", "").strip().rstrip("/")
    if base and report_id:
        lines.append(f"Read: {base}/reports/{report_id}")
    lines.append("Personal research only — not investment advice.")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Public entrypoint
# ---------------------------------------------------------------------------


def generate_report(
    engine: Any,
    settings: Settings,
    report_type: str,
    report_date: date | None = None,
    *,
    now: datetime | None = None,
    fetch_global: bool = True,
    fetch_rss: bool = True,
    fetch_prelim: bool = True,
    send_telegram: bool = True,
) -> dict[str, Any]:
    """Generate (or no-op) one report edition and return a structured result.

    The result always carries ``status`` (the generation outcome: ``CREATED``, ``NO_CHANGE``,
    ``SKIPPED_HOLIDAY`` or raises after logging ``FAILED``), ``report_type`` and ``report_date``.
    """
    rtype = resolve_report_type(report_type)
    if rtype is None:
        raise ValueError(
            f"report_type must be one of {', '.join(REPORT_TYPES)} or an edition alias "
            f"(8am | prelim | full-day | weekly) (got {report_type!r})"
        )

    now = _as_ist(now)
    rdate = report_date or now.date()
    cfg = settings.reports
    job_name = f"REPORT_{rtype}"
    t0 = time.monotonic()

    # ---- Gate: trading day? Start the run log only for trading days. -----------------------
    # WEEKLY is normally run on Saturday: normalise report_date back to the
    # last trading session of the week so the edition keys on that Friday.
    with engine.begin() as conn:
        if rtype == "WEEKLY":
            last_session = latest_trading_day_on_or_before(conn, rdate)
            if last_session is not None:
                rdate = last_session
        cal = get_calendar_row(conn, rdate)
        if cal is None:
            source_id = _get_source_id(conn, REPORT_SOURCE_CODE)
            run_id = _log_run_start(conn, source_id, job_name, rdate)
            _log_run_end(
                conn,
                run_id,
                t0,
                "FAILED",
                error_message=(
                    f"No market_calendar row for {rdate.isoformat()}. Seed the official NSE calendar "
                    "(alphadesk init-db) before generating reports for this date."
                ),
            )
            return {
                "status": "FAILED",
                "report_type": rtype,
                "report_date": rdate.isoformat(),
                "error": f"No market_calendar row for {rdate.isoformat()}",
            }
        if not cal["is_trading_day"]:
            source_id = _get_source_id(conn, REPORT_SOURCE_CODE)
            run_id = _log_run_start(conn, source_id, job_name, rdate)
            _log_run_end(conn, run_id, t0, "SKIPPED_HOLIDAY")
            return {
                "status": "SKIPPED_HOLIDAY",
                "report_type": rtype,
                "report_date": rdate.isoformat(),
                "session_type": cal.get("session_type"),
                "description": cal.get("description"),
            }

        source_id = _get_source_id(conn, REPORT_SOURCE_CODE)
        run_id = _log_run_start(conn, source_id, job_name, rdate)
        prev_session = prev_trading_day(conn, rdate)
        expected_session = (prev_session if rtype == "MORNING" else rdate) or rdate
        fallback = _latest_stored_snapshot(conn, now, cfg.global_fallback_max_age_days)
        need_prelim_quotes = rtype == "PRELIM" and fetch_prelim and _prelim_quotes_enabled(conn, rdate)

    try:
        # ---- External context (outside any DB transaction) --------------------------------
        # The three external fetches are independent, so run them concurrently. None of them
        # touches the DB connection (the fallback snapshot was already read above), so no
        # SQLAlchemy session/connection is shared across threads. Results are collected in
        # the original sequential order with the original error handling: the global resolver
        # and the RSS fetch degrade to structured failures, while a prelim-quote failure
        # still propagates (and takes precedence over an RSS failure, as before).
        with ThreadPoolExecutor(max_workers=3) as pool:
            global_future = pool.submit(
                _resolve_global_snapshot, now=now, fetch_global=fetch_global, fallback=fallback
            )
            prelim_future = (
                pool.submit(fetch_prelim_index_quotes, rdate.isoformat(), now) if need_prelim_quotes else None
            )
            rss_future = (
                pool.submit(fetch_rss_items, now, max_items_per_feed=cfg.rss_items_per_feed) if fetch_rss else None
            )
            global_snapshot = global_future.result()
            prelim_quotes: dict[str, Any] | None = prelim_future.result() if prelim_future is not None else None
            news: dict[str, Any]
            if rss_future is not None:
                try:
                    news = rss_future.result()
                except Exception as exc:  # noqa: BLE001 - fetcher should not raise; stay defensive
                    news = {
                        "fetched_at": now.isoformat(),
                        "source": "RSS feeds (headlines link out only)",
                        "items": [],
                        "feeds": [],
                        "failed": [{"id": "rss", "name": "All RSS feeds", "error": f"{type(exc).__name__}: {str(exc)[:200]}"}],
                    }
            else:
                news = {"items": [], "feeds": [], "failed": [], "fetched_at": None}

        # ---- Assemble + persist ------------------------------------------------------------
        with engine.begin() as conn:
            data = collect_report_data(
                conn,
                report_type=rtype,
                report_date=rdate,
                expected_session=expected_session,
                prev_session=prev_session,
                prelim_quotes=prelim_quotes,
                global_snapshot=global_snapshot,
                news=news,
            )
            ctx = ReportContext(report_type=rtype, report_date=rdate, generated_at=now, data=data)
            if rtype == "MORNING":
                build_morning_content(ctx)
            elif rtype == "WEEKLY":
                build_weekly_content(ctx)
            else:
                build_postmarket_content(ctx)
            ctx.finalize()

            status = _edition_status(rtype, ctx.missing)
            title, subtitle = _titles(rtype, rdate, expected_session, status)
            payload = _hash_payload(
                report_type=rtype,
                report_date=rdate,
                status=status,
                title=title,
                subtitle=subtitle,
                reference_session=expected_session,
                sections=ctx.sections,
                missing=ctx.missing,
            )
            digest = content_hash(payload)
            word_count = count_words(ctx.sections)
            reading_minutes = max(1, round(word_count / 220)) if word_count else 1

            prior = [
                dict(r)
                for r in conn.execute(
                    select(Report.report_id, Report.revision, Report.content_hash)
                    .where(Report.report_type == rtype, Report.report_date == rdate)
                    .order_by(Report.revision.desc())
                )
                .mappings()
                .all()
            ]
            latest = prior[0] if prior else None

            if latest is not None and latest["content_hash"] == digest:
                report_id = int(latest["report_id"])
                revision = int(latest["revision"])
                outcome = "NO_CHANGE"
                created = False
            else:
                revision = (int(latest["revision"]) + 1) if latest is not None else 1
                if prior:
                    conn.execute(
                        update(Report)
                        .where(Report.report_type == rtype, Report.report_date == rdate)
                        .values(is_latest=False)
                    )
                res = conn.execute(
                    Report.__table__.insert().values(
                        report_type=rtype,
                        report_date=rdate,
                        revision=revision,
                        is_latest=True,
                        status=status,
                        slot_label=SLOT_LABELS[rtype],
                        title=title,
                        subtitle=subtitle,
                        reference_session=expected_session,
                        generated_at=now,
                        sections_json=ctx.sections,
                        missing_inputs_json=ctx.missing,
                        cover_json=ctx.cover,
                        global_snapshot_json=global_snapshot,
                        news_json=news,
                        word_count=word_count,
                        reading_minutes=reading_minutes,
                        content_hash=digest,
                        formula_version=REPORT_FORMULA_VERSION,
                        created_at=now,
                    )
                )
                report_id = int(res.inserted_primary_key[0])
                outcome = "CREATED"
                created = True

            # ---- Freshness row -------------------------------------------------------------
            pending = [m for m in ctx.missing if m.get("status") == "Pending Update"]
            unavailable = [m for m in ctx.missing if m.get("status") == "Unavailable"]
            required_missing = [m for m in ctx.missing if m.get("required_for_final")]
            total_issues = int(conn.execute(select(func.count()).select_from(Report).where(Report.is_latest.is_(True))).scalar_one())
            fresh_status = "Current" if (not pending and not required_missing) else "Latest Available"
            details = {
                "latest_report_id": report_id,
                "latest_report_type": rtype,
                "latest_report_date": rdate.isoformat(),
                "edition_status": status,
                "edition_status_label": STATUS_LABELS[status],
                "revision": revision,
                "generation_outcome": outcome,
                "pending_inputs": len(pending),
                "unavailable_inputs": len(unavailable),
                "required_for_final_missing": len(required_missing),
                "sections": len(ctx.sections),
                "word_count": word_count,
                "missing_inputs": [
                    {"key": m["key"], "label": m["label"], "status": m["status"]} for m in ctx.missing[:24]
                ],
                "live_reports": total_issues,
            }
            _update_freshness(
                conn,
                FRESHNESS_KEY,
                FRESHNESS_DISPLAY,
                source_id,
                fresh_status,
                FRESHNESS_CADENCE,
                latest_data_date=rdate,
                row_count=total_issues,
                warning_count=len(pending) + len(required_missing),
                details=details,
                succeeded=True,
            )
            _log_run_end(
                conn,
                run_id,
                t0,
                "SUCCESS",
                rows_in=1,
                rows_upserted=1 if created else 0,
            )

        # ---- Optional Telegram push (only for a newly created revision) --------------------
        telegram: dict[str, Any] = {"sent": False, "skipped": True, "reason": "no new revision"}
        if created and send_telegram and cfg.telegram_enabled:
            text = _telegram_summary(
                report_type=rtype,
                title=title,
                status=status,
                cover=ctx.cover,
                missing=ctx.missing,
                report_id=report_id,
                revision=revision,
            )
            telegram = send_telegram_message(text)
            if not telegram.get("sent"):
                logger.warning("Telegram push failed: %s", telegram)

        return {
            "status": outcome,
            "report_id": report_id,
            "report_type": rtype,
            "report_date": rdate.isoformat(),
            "reference_session": expected_session.isoformat(),
            "revision": revision,
            "edition_status": status,
            "edition_status_label": STATUS_LABELS[status],
            "title": title,
            "sections": len(ctx.sections),
            "word_count": word_count,
            "missing_total": len(ctx.missing),
            "missing_pending": sum(1 for m in ctx.missing if m.get("status") == "Pending Update"),
            "missing_unavailable": sum(1 for m in ctx.missing if m.get("status") == "Unavailable"),
            "required_for_final_missing": sum(1 for m in ctx.missing if m.get("required_for_final")),
            "freshness_status": fresh_status,
            "content_hash": digest,
            "telegram": telegram,
        }
    except Exception as exc:
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=f"{type(exc).__name__}: {exc}")
        raise
