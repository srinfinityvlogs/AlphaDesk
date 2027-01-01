"""Phase 7 data-health evaluation, quality anomaly alerts and Telegram digests (ops_v1.0).

``evaluate_health`` reads the stored pipeline state (never external feeds) and produces a
deterministic list of issues:

* datasets whose freshness status is not healthy (``Unavailable`` / ``Pending Update`` /
  ``Delayed`` / ``Update Failed``)
* the latest expected NSE session vs the newest stored EOD prices / breadth / indicators
* FII/DII cash flows for the expected session
* failed / partial / missing-source ingestion runs inside the lookback window
* newly detected unverified price-jump anomalies (active mainboard scrips)
* hot Postgres database size vs the 1 GB Neon free-tier ceiling
* age of the latest local backup recorded in ``dataset_freshness`` (``ops_backups``)

``run_health_alert`` persists a digest state row (``ops_health``), logs an ingestion run under
``ALPHADESK_OPS`` and pushes a Telegram message only when the issue fingerprint is new/changed
(or when a previously alerted problem recovers, or ``force=True``).
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import time
from datetime import date, datetime, time as dt_time, timedelta
from typing import Any, Callable

from sqlalchemy import func, inspect, select
from sqlalchemy.engine import Engine

from alphadesk.calendar_seed import now_ist
from alphadesk.collectors.report_feeds import send_telegram_message
from alphadesk.config import IST, OpsConfig, Settings
from alphadesk.models import (
    CorporateAction,
    DailyPrice,
    DataSource,
    DatasetFreshness,
    IngestionRun,
    InstitutionalFlowDaily,
    JournalEntry,
    MarketBreadthDaily,
    MarketCalendar,
    Stock,
    StockIndicatorDaily,
    Watchlist,
)
from alphadesk.pipeline import _log_run_end, _log_run_start, _update_freshness

logger = logging.getLogger(__name__)

LogFn = Callable[[str], None] | None
OPS_SOURCE_CODE = "ALPHADESK_OPS"
OPS_VERSION = "ops_v1.0"
HEALTH_KEY = "ops_health"
BACKUP_KEY = "ops_backups"
MAINBOARD_SERIES = ("EQ", "BE", "BZ")
NEON_FREE_LIMIT_MB = 1024.0

_SEVERITY_RANK = {"ok": 0, "warn": 1, "critical": 2}


def _log(log: LogFn, msg: str) -> None:
    logger.info(msg)
    if log is not None:
        log(msg)


def _to_ist(ts: datetime | None) -> datetime:
    if ts is None:
        return now_ist()
    if ts.tzinfo is None:
        return ts.replace(tzinfo=IST)
    return ts.astimezone(IST)


def _parse_hhmm(raw: str, fallback: dt_time = dt_time(19, 0)) -> dt_time:
    try:
        hh, mm = str(raw).strip().split(":", 1)
        return dt_time(int(hh), int(mm))
    except Exception:  # noqa: BLE001 - config value falls back safely
        return fallback


def _fmt_date(d: date | str | None) -> str:
    if d is None:
        return "—"
    if isinstance(d, str):
        try:
            d = date.fromisoformat(d[:10])
        except ValueError:
            return d
    return d.strftime("%d %b %Y")


def _latest_expected_session(conn: Any, now: datetime, ops: OpsConfig) -> date | None:
    """Most recent trading day whose EOD data should already be available."""
    cutoff = _parse_hhmm(ops.eod_expected_after_ist)
    effective = now.date() if now.time() >= cutoff else now.date() - timedelta(days=1)
    try:
        if not inspect(conn).has_table("market_calendar"):
            return None
    except Exception:  # noqa: BLE001
        return None
    return conn.execute(
        select(MarketCalendar.cal_date)
        .where(MarketCalendar.is_trading_day.is_(True), MarketCalendar.cal_date <= effective)
        .order_by(MarketCalendar.cal_date.desc())
        .limit(1)
    ).scalar_one_or_none()


def _missing_sessions(conn: Any, latest: date | None, expected: date) -> list[date]:
    if latest is not None and latest >= expected:
        return []
    q = select(MarketCalendar.cal_date).where(
        MarketCalendar.is_trading_day.is_(True), MarketCalendar.cal_date <= expected
    )
    if latest is not None:
        q = q.where(MarketCalendar.cal_date > latest)
    rows = conn.execute(q.order_by(MarketCalendar.cal_date.asc())).scalars().all()
    if rows:
        return list(rows)
    return [expected] if latest is None or latest < expected else []


def _has_table(conn: Any, name: str) -> bool:
    try:
        return inspect(conn).has_table(name)
    except Exception:  # noqa: BLE001
        return False


def _days_since(raw: str | None, now: datetime) -> float | None:
    if not raw:
        return None
    try:
        dt = _to_ist(datetime.fromisoformat(str(raw)))
    except ValueError:
        return None
    return max(0.0, (now - dt).total_seconds() / 86400.0)


def evaluate_health(engine: Engine, settings: Settings, *, now: datetime | None = None) -> dict[str, Any]:
    """Read stored pipeline state and return a structured health report (no writes)."""
    ts = _to_ist(now)
    ops = settings.ops
    issues: list[dict[str, str]] = []

    def add(code: str, severity: str, title: str, detail: str) -> None:
        issues.append({"code": code, "severity": severity, "title": title, "detail": detail})

    with engine.connect() as conn:
        fresh_rows = conn.execute(select(DatasetFreshness).order_by(DatasetFreshness.dataset_key)).all()
        fresh = {r.dataset_key: r for r in fresh_rows}

        # ---- 1. Freshness matrix statuses (ops_* keys are evaluated separately) ---------------
        for key in sorted(fresh):
            if key.startswith("ops_"):
                continue
            row = fresh[key]
            status = (row.status or "").strip()
            if status == "Update Failed":
                add(
                    f"freshness:{key}",
                    "critical",
                    f"{key} — Update Failed",
                    f"{row.display_name}: the last scheduled update failed; values are from the last successful run.",
                )
            elif status in ("Pending Update", "Delayed", "Unavailable"):
                add(
                    f"freshness:{key}",
                    "warn",
                    f"{key} — {status}",
                    f"{row.display_name}: freshness status is {status} (latest data {_fmt_date(row.latest_data_date)}).",
                )

        # ---- 2. Expected trading session vs stored data --------------------------------------
        expected = _latest_expected_session(conn, ts, ops)
        latest_eod = conn.execute(select(func.max(DailyPrice.trade_date))).scalar_one_or_none()
        latest_breadth = conn.execute(select(func.max(MarketBreadthDaily.trade_date))).scalar_one_or_none()
        latest_ind = conn.execute(select(func.max(StockIndicatorDaily.trade_date))).scalar_one_or_none()
        latest_flows = conn.execute(select(func.max(InstitutionalFlowDaily.trade_date))).scalar_one_or_none()

        if expected is not None:
            missing = _missing_sessions(conn, latest_eod, expected)
            if missing:
                shown = ", ".join(_fmt_date(d) for d in missing[:4])
                more = f" (+{len(missing) - 4} more)" if len(missing) > 4 else ""
                add(
                    "eod_missing",
                    "critical",
                    "NSE EOD prices missing",
                    f"Expected session {_fmt_date(expected)} but latest stored daily price is "
                    f"{_fmt_date(latest_eod)}. Missing: {shown}{more}. Run `alphadesk daily`.",
                )
            if latest_eod is not None and (latest_ind is None or latest_ind < latest_eod):
                add(
                    "indicators_stale",
                    "warn",
                    "Indicators behind prices",
                    f"Latest indicator session is {_fmt_date(latest_ind)} but prices run to {_fmt_date(latest_eod)}. "
                    "Run `alphadesk recompute`.",
                )
            if latest_eod is not None and (latest_breadth is None or latest_breadth < latest_eod):
                add(
                    "breadth_stale",
                    "warn",
                    "Breadth behind prices",
                    f"Latest breadth session is {_fmt_date(latest_breadth)} but prices run to {_fmt_date(latest_eod)}. "
                    "Run `alphadesk recompute`.",
                )
            if latest_flows is None or latest_flows < expected:
                add(
                    "flows_pending",
                    "warn",
                    "FII/DII cash flows behind",
                    f"Expected session {_fmt_date(expected)} but latest stored cash-flow session is "
                    f"{_fmt_date(latest_flows)}. Run `alphadesk sync-flows`.",
                )

        # ---- 3. Failed / partial ingestion runs inside the lookback window -------------------
        lookback_start = ts - timedelta(hours=max(1, int(ops.failed_run_lookback_hours)))
        run_rows = conn.execute(
            select(
                IngestionRun.job_name,
                IngestionRun.status,
                IngestionRun.target_date,
                IngestionRun.started_at,
                IngestionRun.error_message,
                DataSource.code.label("src_code"),
            )
            .select_from(IngestionRun)
            .outerjoin(DataSource, DataSource.source_id == IngestionRun.source_id)
            .order_by(IngestionRun.started_at.desc(), IngestionRun.run_id.desc())
            .limit(200)
        ).all()
        recent_bad: list[Any] = []
        for run in run_rows:
            started = _to_ist(run.started_at) if run.started_at else None
            if started is None or started < lookback_start:
                continue
            if run.status in ("FAILED", "PARTIAL", "MISSING_SOURCE"):
                recent_bad.append(run)
        failed_runs = [r for r in recent_bad if r.status == "FAILED"]
        other_bad = [r for r in recent_bad if r.status != "FAILED"]
        if failed_runs:
            bits = []
            for run in failed_runs[:4]:
                msg = (run.error_message or "").replace("\n", " ").strip()
                snippet = f" — {msg[:160]}" if msg else ""
                target = f" ({run.target_date})" if run.target_date else ""
                bits.append(f"{run.job_name}{target}{snippet}")
            add(
                "runs_failed",
                "critical",
                f"{len(failed_runs)} failed ingestion run{'s' if len(failed_runs) != 1 else ''} in the last {ops.failed_run_lookback_hours}h",
                "; ".join(bits),
            )
        if other_bad:
            bits = []
            for run in other_bad[:4]:
                target = f" ({run.target_date})" if run.target_date else ""
                bits.append(f"{run.job_name} [{run.status}]{target}")
            add(
                "runs_partial",
                "warn",
                f"{len(other_bad)} partial / missing-source run{'s' if len(other_bad) != 1 else ''} in the last {ops.failed_run_lookback_hours}h",
                "; ".join(bits),
            )

        # ---- 4. Unverified price-jump anomalies (quality) ------------------------------------
        anomalies_total = 0
        anomalies_new = 0
        try:
            base_anom = (
                select(func.count())
                .select_from(CorporateAction)
                .join(Stock, Stock.stock_id == CorporateAction.stock_id)
                .where(
                    CorporateAction.verified.is_(False),
                    Stock.is_active.is_(True),
                    Stock.is_etf_or_reit.is_(False),
                    Stock.series.in_(MAINBOARD_SERIES),
                )
            )
            anomalies_total = int(conn.execute(base_anom).scalar_one() or 0)
            anomalies_new = int(
                conn.execute(base_anom.where(CorporateAction.ex_date >= ts.date() - timedelta(days=7))).scalar_one()
                or 0
            )
        except Exception:  # noqa: BLE001 - optional quality check
            anomalies_total = 0
            anomalies_new = 0
        if anomalies_new > 0:
            add(
                "anomaly_new",
                "warn",
                f"{anomalies_new} new unverified price-jump anomal{'y' if anomalies_new == 1 else 'ies'} in the last 7 days",
                f"{anomalies_new} active mainboard scrip(s) moved sharply without a verified corporate action "
                f"({anomalies_total} unverified in total). Review in Data Health before trusting adjusted returns.",
            )

        # ---- 5. Hot database size vs Neon free tier ------------------------------------------
        db_bytes: int | None = None
        if engine.dialect.name == "postgresql":
            try:
                from sqlalchemy import text

                val = conn.execute(text("SELECT pg_database_size(current_database())")).scalar_one_or_none()
                db_bytes = int(val) if val is not None else None
            except Exception:  # noqa: BLE001
                db_bytes = None
        db_mb = round(db_bytes / 1048576.0, 1) if db_bytes is not None else None
        db_pct = round((db_mb / NEON_FREE_LIMIT_MB) * 100.0, 1) if db_mb is not None else None
        if db_pct is not None:
            if db_pct >= float(ops.db_critical_pct):
                add(
                    "db_size_critical",
                    "critical",
                    f"Database is {db_pct}% of the Neon free tier",
                    f"{db_mb} MB of {int(NEON_FREE_LIMIT_MB)} MB used (critical threshold {ops.db_critical_pct}%). "
                    "Prune superseded report revisions or archive old rows before the next ingest.",
                )
            elif db_pct >= float(ops.db_alert_pct):
                add(
                    "db_size_warn",
                    "warn",
                    f"Database is {db_pct}% of the Neon free tier",
                    f"{db_mb} MB of {int(NEON_FREE_LIMIT_MB)} MB used (alert threshold {ops.db_alert_pct}%).",
                )

        # ---- 6. Local backup age (recorded by `alphadesk backup` in ops_backups) -------------
        backup_row = fresh.get(BACKUP_KEY)
        backup_details = (backup_row.details_json or {}) if backup_row is not None else {}
        latest_backup_at = backup_details.get("latest_backup_at") if isinstance(backup_details, dict) else None
        backup_age_days = _days_since(latest_backup_at, ts)
        backup_file = backup_details.get("file") if isinstance(backup_details, dict) else None
        if backup_age_days is None:
            add(
                "backup_missing",
                "warn",
                "No local backup recorded yet",
                "Run `alphadesk backup` (on the Mac or instabox box) to write a gzipped JSONL archive to data/backups/.",
            )
        elif backup_age_days > float(ops.backup_max_age_days):
            add(
                "backup_stale",
                "warn",
                f"Latest local backup is {backup_age_days:.1f} days old",
                f"Latest archive ({backup_file or 'unknown'}) is older than the {ops.backup_max_age_days}-day threshold. "
                "Run `alphadesk backup` on the Mac or instabox box (or wait for the Saturday weekly task).",
            )

        # ---- 7. Personal workspace counts (informational) ------------------------------------
        watchlist_count = 0
        journal_count = 0
        if _has_table(conn, "watchlists"):
            watchlist_count = int(conn.execute(select(func.count()).select_from(Watchlist)).scalar_one() or 0)
        if _has_table(conn, "journal_entries"):
            journal_count = int(conn.execute(select(func.count()).select_from(JournalEntry)).scalar_one() or 0)

    issues.sort(key=lambda i: (-_SEVERITY_RANK.get(i["severity"], 0), i["code"]))
    worst = max((_SEVERITY_RANK.get(i["severity"], 0) for i in issues), default=0)
    severity = "critical" if worst >= 2 else "warn" if worst == 1 else "ok"
    status_label = {"ok": "OK", "warn": "WARNING", "critical": "CRITICAL"}[severity]

    fingerprint = hashlib.sha256(
        json.dumps(sorted(f"{i['code']}|{i['severity']}|{i['detail']}" for i in issues), sort_keys=True).encode(
            "utf-8"
        )
    ).hexdigest()

    dataset_rows = [r for k, r in fresh.items() if not k.startswith("ops_")]
    datasets_current = sum(1 for r in dataset_rows if (r.status or "").strip() == "Current")
    telegram_configured = _telegram_configured(settings)

    metrics: dict[str, Any] = {
        "datasets_tracked": len(dataset_rows),
        "datasets_current": datasets_current,
        "expected_session": expected.isoformat() if expected else None,
        "latest_eod_session": latest_eod.isoformat() if latest_eod else None,
        "latest_indicators_session": latest_ind.isoformat() if latest_ind else None,
        "latest_breadth_session": latest_breadth.isoformat() if latest_breadth else None,
        "latest_flows_session": latest_flows.isoformat() if latest_flows else None,
        "failed_runs_lookback": len(failed_runs),
        "partial_runs_lookback": len(other_bad),
        "unverified_anomalies_total": anomalies_total,
        "unverified_anomalies_new_7d": anomalies_new,
        "db_size_mb": db_mb,
        "db_size_pct": db_pct,
        "backup_age_days": round(backup_age_days, 1) if backup_age_days is not None else None,
        "backup_file": backup_file,
        "watchlist_symbols": watchlist_count,
        "journal_entries": journal_count,
    }

    return {
        "formula_version": OPS_VERSION,
        "checked_at": ts.isoformat(),
        "severity": severity,
        "status_label": status_label,
        "issues": issues,
        "fingerprint": fingerprint,
        "metrics": metrics,
        "telegram_configured": telegram_configured,
    }


def _telegram_configured(settings: Settings) -> bool:
    if settings.reports.telegram_enabled:
        return True
    return bool(os.getenv("TELEGRAM_BOT_TOKEN", "").strip() and os.getenv("TELEGRAM_CHAT_ID", "").strip())


def _status_from_severity(severity: str) -> str:
    return {"ok": "Current", "warn": "Delayed", "critical": "Update Failed"}.get(severity, "Delayed")


def format_telegram_digest(report: dict[str, Any], *, max_chars: int = 3500) -> str:
    """Compose a compact plain-text Telegram digest from an evaluated health report."""
    ts = _to_ist(datetime.fromisoformat(report["checked_at"]))
    m = report["metrics"]
    icon = {"ok": "✓", "warn": "⚠", "critical": "‼"}[report["severity"]]
    lines: list[str] = [
        f"AlphaDesk · Data Health — {icon} {report['status_label']} ({len(report['issues'])} issue"
        f"{'' if len(report['issues']) == 1 else 's'})",
        f"Checked {ts.strftime('%d %b %Y, %H:%M')} IST · EOD session {_fmt_date(m.get('latest_eod_session'))} · "
        f"expected {_fmt_date(m.get('expected_session'))}",
        f"Datasets current {m['datasets_current']}/{m['datasets_tracked']} · runs bad "
        f"{m['failed_runs_lookback'] + m['partial_runs_lookback']} (last 24h) · DB "
        f"{(str(m['db_size_mb']) + ' MB (' + str(m['db_size_pct']) + '%)') if m.get('db_size_mb') is not None else 'n/a'} · "
        f"backup {str(m['backup_age_days']) + 'd old' if m.get('backup_age_days') is not None else 'none'}",
    ]
    if report["issues"]:
        lines.append("")
        for issue in report["issues"]:
            tag = "CRITICAL" if issue["severity"] == "critical" else "WARN"
            lines.append(f"• [{tag}] {issue['title']}: {issue['detail']}")
    else:
        lines.append("")
        lines.append("No freshness, run, EOD, flow, anomaly, database-size or backup issues.")
    base = os.getenv("APP_BASE_URL", "").strip().rstrip("/")
    if base:
        lines.append("")
        lines.append(f"Data Health: {base}/data-health")
    lines.append("AlphaDesk ops_v1.0 · personal use only")

    text = "\n".join(lines)
    if len(text) > max_chars:
        suffix = "\n… (digest trimmed; open Data Health for the full list)"
        text = text[: max(0, max_chars - len(suffix))].rsplit("\n", 1)[0] + suffix
    return text[:max_chars]


def _refresh_backup_freshness(conn: Any, ops: OpsConfig, now: datetime) -> None:
    """Keep the ops_backups freshness status honest as the archive ages between backups."""
    row = (
        conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == BACKUP_KEY))
        .mappings()
        .one_or_none()
    )
    if row is None:
        return
    details = row["details_json"] or {}
    age = _days_since(details.get("latest_backup_at") if isinstance(details, dict) else None, now)
    status = "Current" if (age is not None and age <= float(ops.backup_max_age_days)) else "Delayed"
    if status == row["status"]:
        return
    _update_freshness(
        conn,
        BACKUP_KEY,
        row["display_name"],
        row["source_id"],
        status,
        row["expected_cadence"],
        latest_data_date=row["latest_data_date"],
        row_count=row["row_count"],
        warning_count=row["warning_count"],
        details=details,
        succeeded=False,
    )


def run_health_alert(
    engine: Engine,
    settings: Settings,
    *,
    send_telegram: bool = True,
    force: bool = False,
    dry_run: bool = False,
    now: datetime | None = None,
    log: LogFn = None,
) -> dict[str, Any]:
    """Evaluate health, dedupe against the last alert and optionally push to Telegram."""
    t0 = time.monotonic()
    ts = _to_ist(now)
    report = evaluate_health(engine, settings, now=ts)
    ops = settings.ops

    with engine.connect() as conn:
        prev_row = (
            conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == HEALTH_KEY))
            .mappings()
            .one_or_none()
        )
        prev = (prev_row["details_json"] or {}) if prev_row is not None else {}
        if not isinstance(prev, dict):
            prev = {}

    prev_fp = prev.get("last_alert_fingerprint")
    prev_status = prev.get("last_alert_status")
    issues = report["issues"]

    if force:
        should_alert, reason = True, "forced"
    elif issues:
        if prev_fp != report["fingerprint"]:
            should_alert, reason = True, "new or changed issues"
        else:
            should_alert, reason = False, "unchanged since last alert (deduped)"
    elif prev_fp is not None and prev_status not in (None, "OK"):
        should_alert, reason = True, "recovery"
    elif prev_fp is None:
        should_alert, reason = False, "healthy; no alert needed"
    else:
        should_alert, reason = False, "still healthy"

    digest = format_telegram_digest(report, max_chars=ops.telegram_max_chars)
    telegram_configured = _telegram_configured(settings)
    alert: dict[str, Any] = {
        "should_send": should_alert,
        "sent": False,
        "reason": reason,
        "telegram_configured": telegram_configured,
        "dry_run": dry_run,
    }

    if dry_run:
        alert["would_send"] = bool(should_alert)
        alert["text"] = digest
        return {**report, "alert": alert}

    telegram: dict[str, Any]
    if should_alert and send_telegram:
        if telegram_configured:
            try:
                telegram = send_telegram_message(digest)
            except Exception as exc:  # noqa: BLE001 - delivery failure is reported, never raised
                telegram = {"sent": False, "error": f"{type(exc).__name__}: {str(exc)[:200]}"}
        else:
            telegram = {
                "sent": False,
                "skipped": True,
                "reason": "Telegram is not configured (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID)",
            }
    elif should_alert:
        telegram = {"sent": False, "skipped": True, "reason": "Telegram disabled for this run (--no-telegram)"}
    else:
        telegram = {"sent": False, "skipped": True, "reason": reason}

    sent_ok = bool(telegram.get("sent"))
    alert["sent"] = sent_ok
    alert["telegram"] = telegram
    delivery_attempted = bool(should_alert and send_telegram and telegram_configured)
    delivery_failed = bool(delivery_attempted and not sent_ok)

    state = dict(prev)
    state.update(
        {
            "formula_version": OPS_VERSION,
            "severity": report["severity"],
            "status_label": report["status_label"],
            "checked_at": report["checked_at"],
            "fingerprint": report["fingerprint"],
            "issue_count": len(issues),
            "issues": issues[:25],
            "metrics": report["metrics"],
            "telegram_configured": telegram_configured,
        }
    )
    if sent_ok:
        state["last_alert_fingerprint"] = report["fingerprint"]
        state["last_alert_at"] = ts.isoformat()
        state["last_alert_status"] = report["status_label"]
        state["last_alert_error"] = None
    elif delivery_failed:
        state["last_alert_error"] = str(telegram.get("error") or telegram.get("reason") or "delivery failed")[:300]
    state["note"] = (
        "Freshness status mirrors the latest ops_v1.0 digest severity (Current = OK, Delayed = warnings, "
        "Update Failed = critical issues). Full issue list, Telegram delivery state and metrics are in this row."
    )

    with engine.begin() as conn:
        src_id = conn.execute(select(DataSource.source_id).where(DataSource.code == OPS_SOURCE_CODE)).scalar_one_or_none()
        run_id = _log_run_start(conn, src_id, "health_alert", ts.date())
        err = f"Telegram delivery failed: {telegram.get('error') or telegram.get('reason')}" if delivery_failed else None
        _log_run_end(
            conn,
            run_id,
            t0,
            "FAILED" if delivery_failed else "SUCCESS",
            rows_in=len(issues),
            rows_upserted=1,
            error_message=err,
        )
        _update_freshness(
            conn,
            HEALTH_KEY,
            "Ops · Health Digest (ops_v1.0)",
            src_id,
            _status_from_severity(report["severity"]),
            "After the evening sync (Mon–Fri 19:45 IST on instabox; alert-health)",
            latest_data_date=ts.date(),
            row_count=1,
            warning_count=len(issues),
            details=state,
            succeeded=True,
        )
        _refresh_backup_freshness(conn, ops, ts)

    alert["run_id"] = run_id
    _log(
        log,
        f"health: {report['status_label']} · {len(issues)} issue(s) · alert {reason}"
        + (f" · telegram sent={sent_ok}" if should_alert else ""),
    )
    return {**report, "alert": alert}


def test_telegram(settings: Settings, *, message: str | None = None, now: datetime | None = None) -> dict[str, Any]:
    """Send a one-off Telegram connectivity test. Returns the sender result (never raises)."""
    ts = _to_ist(now)
    text = (message or "").strip() or (
        f"AlphaDesk · Telegram test — {ts.strftime('%d %b %Y, %H:%M')} IST\n"
        "Health alerts are wired to this chat. Run `alphadesk alert-health` after the evening sync.\n"
        "Personal use only."
    )
    if not _telegram_configured(settings):
        return {
            "sent": False,
            "skipped": True,
            "reason": "TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not configured in .env",
        }
    try:
        return send_telegram_message(text)
    except Exception as exc:  # noqa: BLE001
        return {"sent": False, "error": f"{type(exc).__name__}: {str(exc)[:200]}"}
