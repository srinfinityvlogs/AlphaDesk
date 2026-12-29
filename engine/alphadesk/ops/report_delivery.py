"""Report delivery: Telegram + SMTP email with a delivery log (Wave C1).

``deliver_report`` sends the latest revision of one edition (8am | prelim |
full-day | weekly) over the requested channels. Every attempt is logged in
``report_deliveries`` (SENT | SKIPPED | FAILED). Unconfigured channels are
SKIPPED, never errors; a channel failure never blocks the other channel and
never raises — the result dict reports per-channel outcomes.

Email attaches the PDF rendering (report_pdf.render_report_pdf) and links
the web reader when APP_BASE_URL / ALPHADESK_WEB_URL is set.
"""

from __future__ import annotations

import logging
import os
import smtplib
import ssl
from datetime import date, datetime
from email.message import EmailMessage
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from alphadesk.calendar_seed import now_ist
from alphadesk.collectors.report_feeds import send_telegram_message
from alphadesk.config import Settings
from alphadesk.models import Report, ReportDelivery
from alphadesk.report_core import EDITION_LABELS, resolve_report_type
from alphadesk.report_engine import _telegram_summary
from alphadesk.report_pdf import render_report_pdf, report_pdf_filename

logger = logging.getLogger(__name__)
IST = ZoneInfo("Asia/Kolkata")
CHANNELS = ("telegram", "email")


def _report_dict(row: Report) -> dict[str, Any]:
    return {
        "report_id": row.report_id,
        "report_type": row.report_type,
        "report_date": row.report_date.isoformat(),
        "revision": row.revision,
        "status": row.status,
        "slot_label": row.slot_label,
        "title": row.title,
        "subtitle": row.subtitle,
        "reference_session": row.reference_session.isoformat() if row.reference_session else None,
        "sections": row.sections_json or [],
        "missing_inputs": row.missing_inputs_json or [],
        "cover": row.cover_json or {},
    }


def find_report(engine: Any, edition: str, report_date: date | None = None) -> Report | None:
    """Latest revision of an edition (optionally for one report_date)."""
    rtype = resolve_report_type(edition)
    if rtype is None:
        raise ValueError(f"Unknown edition {edition!r} (use 8am | prelim | full-day | weekly)")
    stmt = select(Report).where(Report.report_type == rtype, Report.is_latest.is_(True))
    if report_date is not None:
        stmt = stmt.where(Report.report_date == report_date)
    stmt = stmt.order_by(Report.report_date.desc(), Report.revision.desc()).limit(1)
    with Session(engine) as session:
        row = session.execute(stmt).scalars().first()
        if row is not None:
            session.expunge(row)
        return row


def _web_link(settings: Settings, report_id: int) -> str | None:
    base = (getattr(settings, "alphadesk_web_url", "") or os.getenv("APP_BASE_URL", "")).strip().rstrip("/")
    return f"{base}/reports/{report_id}" if base else None


def send_report_email(
    settings: Settings,
    report: dict[str, Any],
    *,
    smtp_factory: Any = None,
) -> dict[str, Any]:
    """Send one report by SMTP with PDF attached. Never raises."""
    cfg = settings.reports
    if not cfg.email_enabled:
        return {
            "sent": False,
            "skipped": True,
            "reason": "SMTP not configured (set SMTP_HOST, REPORT_EMAIL_FROM, REPORT_EMAIL_TO)",
        }
    try:
        edition = EDITION_LABELS.get(report["report_type"], report["report_type"])
        msg = EmailMessage()
        msg["Subject"] = f"AlphaDesk {edition} Report — {report['report_date']}"
        msg["From"] = cfg.email_from
        msg["To"] = cfg.email_to
        link = _web_link(settings, int(report["report_id"]))
        body_lines = [
            report["title"],
            report.get("subtitle") or "",
            "",
            _telegram_summary(
                report_type=report["report_type"],
                title=report["title"],
                status=report["status"],
                cover=report.get("cover") or {},
                missing=report.get("missing_inputs") or [],
                report_id=int(report["report_id"]),
                revision=int(report.get("revision") or 1),
            ),
            "",
            f"Read online: {link}" if link else "PDF attached.",
            "Personal research only — not investment advice.",
        ]
        msg.set_content("\n".join(body_lines))
        pdf_bytes = render_report_pdf(report)
        msg.add_attachment(
            pdf_bytes, maintype="application", subtype="pdf",
            filename=report_pdf_filename(report),
        )
        factory = smtp_factory or smtplib.SMTP
        with factory(cfg.smtp_host, cfg.smtp_port, timeout=30) as server:
            if cfg.smtp_use_tls:
                server.starttls(context=ssl.create_default_context())
            if cfg.smtp_username:
                server.login(cfg.smtp_username, cfg.smtp_password)
            server.send_message(msg)
        return {"sent": True, "recipient": cfg.email_to, "pdf_bytes": len(pdf_bytes)}
    except Exception as exc:  # noqa: BLE001 - delivery must fail soft
        return {"sent": False, "error": f"{type(exc).__name__}: {str(exc)[:300]}"}


def _log_delivery(
    engine: Any, *, report_id: int, channel: str, outcome: dict[str, Any],
    recipient: str | None, now: datetime,
) -> None:
    if outcome.get("sent"):
        status, detail = "SENT", None
    elif outcome.get("skipped"):
        status, detail = "SKIPPED", str(outcome.get("reason") or "")[:500]
    else:
        status, detail = "FAILED", str(outcome.get("error") or "delivery failed")[:500]
    with engine.begin() as conn:
        conn.execute(
            ReportDelivery.__table__.insert().values(
                report_id=report_id, channel=channel, status=status,
                recipient=recipient, detail=detail, sent_at=now, created_at=now,
            )
        )


def deliver_report(
    engine: Any,
    settings: Settings,
    edition: str,
    *,
    channel: str = "both",
    report_date: date | None = None,
    dry_run: bool = False,
    now: datetime | None = None,
    telegram_sender: Any = None,
    smtp_factory: Any = None,
) -> dict[str, Any]:
    """Deliver the latest revision of ``edition``; log every attempt."""
    if channel not in ("telegram", "email", "both"):
        raise ValueError("channel must be telegram | email | both")
    row = find_report(engine, edition, report_date)
    if row is None:
        return {
            "status": "NOT_FOUND",
            "edition": edition,
            "error": f"No stored {edition} report" + (f" for {report_date}" if report_date else ""),
        }
    report = _report_dict(row)
    now = now or now_ist()
    wanted = CHANNELS if channel == "both" else (channel,)
    results: dict[str, Any] = {}

    for ch in wanted:
        if dry_run:
            results[ch] = {"sent": False, "skipped": True, "reason": "dry-run"}
            continue
        if ch == "telegram":
            if not settings.reports.telegram_enabled and telegram_sender is None:
                outcome = {
                    "sent": False, "skipped": True,
                    "reason": "TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not configured",
                }
            else:
                text = _telegram_summary(
                    report_type=report["report_type"], title=report["title"],
                    status=report["status"], cover=report["cover"],
                    missing=report["missing_inputs"], report_id=report["report_id"],
                    revision=report["revision"],
                )
                link = _web_link(settings, report["report_id"])
                if link and link not in text:
                    text += f"\nRead: {link}"
                sender = telegram_sender or send_telegram_message
                try:
                    outcome = sender(text)
                except Exception as exc:  # noqa: BLE001
                    outcome = {"sent": False, "error": f"{type(exc).__name__}: {str(exc)[:300]}"}
            recipient = os.getenv("TELEGRAM_CHAT_ID", "").strip() or None
        else:
            outcome = send_report_email(settings, report, smtp_factory=smtp_factory)
            recipient = settings.reports.email_to or None
        results[ch] = outcome
        try:
            _log_delivery(engine, report_id=report["report_id"], channel=ch,
                          outcome=outcome, recipient=recipient, now=now)
        except Exception as exc:  # noqa: BLE001 - log failure must not mask delivery
            logger.warning("report delivery log failed: %s", exc)
            results[ch] = {**outcome, "log_error": str(exc)[:200]}

    sent_any = any(r.get("sent") for r in results.values())
    failed_any = any(not r.get("sent") and not r.get("skipped") for r in results.values())
    return {
        "status": "SENT" if sent_any else ("FAILED" if failed_any else "SKIPPED"),
        "edition": edition,
        "report_id": report["report_id"],
        "report_type": report["report_type"],
        "report_date": report["report_date"],
        "revision": report["revision"],
        "title": report["title"],
        "channels": results,
        "dry_run": dry_run,
    }
