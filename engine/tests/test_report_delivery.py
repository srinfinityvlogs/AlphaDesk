"""Wave C1 tests: edition aliases, weekly wrap, PDF rendering, delivery log."""

from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from alphadesk.config import ReportConfig, get_settings
from alphadesk.db import build_engine, init_schema
from alphadesk.models import Report, ReportDelivery
from alphadesk.ops.report_delivery import deliver_report, send_report_email
from alphadesk.pipeline import seed_reference_tables
from alphadesk.report_core import resolve_report_type
from alphadesk.report_engine import generate_report
from alphadesk.report_pdf import render_report_pdf, report_pdf_filename

IST = ZoneInfo("Asia/Kolkata")
FRIDAY = date(2026, 12, 24)  # Thursday in fixture calendar terms; a trading day
SATURDAY = date(2026, 12, 26)


def _report_dict() -> dict[str, Any]:
    return {
        "report_id": 7,
        "report_type": "FINAL",
        "report_date": "2026-12-24",
        "revision": 2,
        "status": "FINAL_VERIFIED",
        "slot_label": "20:00 IST Full Day",
        "title": "Full Day Report — Thursday, 24 December 2026",
        "subtitle": "20:00 IST edition",
        "reference_session": "2026-12-24",
        "cover": {"nifty_close": 25280.4, "nifty_pct": -0.96},
        "missing_inputs": [{"label": "FII flows", "status": "Pending Update"}],
        "sections": [
            {
                "id": "cover", "number": 1, "title": "Cover", "kicker": "Full Day",
                "summary": "The day in one page.",
                "blocks": [
                    {"type": "kpis", "items": [{"label": "Nifty 50", "value": "25,280.40", "delta": "-0.96%"}]},
                    {"type": "paragraph", "text": "FII cash net ₹-1,855.2 Cr — provisional."},
                    {"type": "table", "title": "Indices",
                     "columns": [{"key": "index", "label": "Index"}, {"key": "close", "label": "Close"}],
                     "rows": [{"index": "Nifty 50", "close": "25,280.40"}]},
                    {"type": "bullets", "title": "Notes", "items": ["Breadth weak."]},
                    {"type": "sparkline", "title": "Nifty 50", "points": [], "change_pct": -0.96},
                    {"type": "links", "title": "Headlines",
                     "items": [{"title": "Markets fall", "url": "https://example.com/a", "source": "Mint"}]},
                ],
                "sources": ["NSE index_daily"],
            }
        ],
    }


def test_edition_aliases() -> None:
    assert resolve_report_type("8am") == "MORNING"
    assert resolve_report_type("morning") == "MORNING"
    assert resolve_report_type("full-day") == "FINAL"
    assert resolve_report_type("FINAL") == "FINAL"
    assert resolve_report_type("weekly") == "WEEKLY"
    assert resolve_report_type("prelim") == "PRELIM"
    assert resolve_report_type("nope") is None
    assert resolve_report_type(None) is None


def test_pdf_rendering_bytes_and_filename() -> None:
    pdf = render_report_pdf(_report_dict())
    assert pdf.startswith(b"%PDF-")
    assert len(pdf) > 800
    assert report_pdf_filename(_report_dict()) == "alphadesk-final-2026-12-24-rev2.pdf"


@pytest.fixture()
def db():
    engine = build_engine("sqlite:///:memory:")
    init_schema(engine, force=True)
    with engine.begin() as conn:
        seed_reference_tables(conn)
    return engine


def _insert_report(engine: Any) -> int:
    now = datetime(2026, 12, 24, 20, 0, tzinfo=IST)
    rep = _report_dict()
    with engine.begin() as conn:
        res = conn.execute(
            Report.__table__.insert().values(
                report_type=rep["report_type"], report_date=date(2026, 12, 24), revision=2,
                is_latest=True, status=rep["status"], slot_label=rep["slot_label"],
                title=rep["title"], subtitle=rep["subtitle"],
                reference_session=date(2026, 12, 24), generated_at=now,
                sections_json=rep["sections"], missing_inputs_json=rep["missing_inputs"],
                cover_json=rep["cover"], word_count=100, reading_minutes=1,
                content_hash="x" * 64, formula_version="report_v1.0", created_at=now,
            )
        )
        return int(res.inserted_primary_key[0])


def _settings(**report_kw: Any):
    base = get_settings(db_override="sqlite:///:memory:")
    return replace(base, reports=replace(ReportConfig(), **report_kw))


def test_delivery_logs_sent_and_skipped(db) -> None:
    _insert_report(db)
    sent: list[str] = []
    res = deliver_report(
        db, _settings(), "full-day", channel="both",
        telegram_sender=lambda text: sent.append(text) or {"sent": True},
    )
    assert res["status"] == "SENT"
    assert res["channels"]["telegram"]["sent"] is True
    assert res["channels"]["email"]["skipped"] is True  # SMTP unconfigured
    assert sent and "Full Day Report" in sent[0]
    with db.connect() as conn:
        rows = conn.execute(
            select(ReportDelivery.channel, ReportDelivery.status).order_by(ReportDelivery.channel)
        ).all()
    assert rows == [("email", "SKIPPED"), ("telegram", "SENT")]


def test_delivery_failure_is_soft_and_logged(db) -> None:
    _insert_report(db)

    def boom(_text: str) -> dict[str, Any]:
        raise RuntimeError("telegram down")

    res = deliver_report(db, _settings(), "full-day", channel="telegram", telegram_sender=boom)
    assert res["status"] == "FAILED"
    with db.connect() as conn:
        row = conn.execute(select(ReportDelivery.status, ReportDelivery.detail)).first()
    assert row[0] == "FAILED" and "telegram down" in row[1]


def test_delivery_not_found_and_dry_run(db) -> None:
    assert deliver_report(db, _settings(), "weekly")["status"] == "NOT_FOUND"
    _insert_report(db)
    res = deliver_report(db, _settings(), "full-day", dry_run=True)
    assert res["status"] == "SKIPPED" and res["dry_run"] is True
    with db.connect() as conn:
        assert conn.execute(select(ReportDelivery)).first() is None


class _FakeSMTP:
    instances: list["_FakeSMTP"] = []

    def __init__(self, host: str, port: int, timeout: int = 30) -> None:
        self.host, self.port = host, port
        self.messages: list[Any] = []
        _FakeSMTP.instances.append(self)

    def __enter__(self) -> "_FakeSMTP":
        return self

    def __exit__(self, *exc: Any) -> None:
        return None

    def starttls(self, context: Any = None) -> None:
        pass

    def login(self, user: str, password: str) -> None:
        self.user = user

    def send_message(self, msg: Any) -> None:
        self.messages.append(msg)


def test_email_delivery_attaches_pdf() -> None:
    _FakeSMTP.instances.clear()
    settings = _settings(
        smtp_host="smtp.example.com", smtp_port=587, smtp_username="u@example.com",
        smtp_password="secret", email_from="u@example.com", email_to="me@example.com",
    )
    out = send_report_email(settings, _report_dict(), smtp_factory=_FakeSMTP)
    assert out["sent"] is True and out["pdf_bytes"] > 800
    msg = _FakeSMTP.instances[0].messages[0]
    assert "Full Day" in msg["Subject"]
    attachments = list(msg.iter_attachments())
    assert len(attachments) == 1
    assert attachments[0].get_filename() == "alphadesk-final-2026-12-24-rev2.pdf"
    assert attachments[0].get_payload(decode=True).startswith(b"%PDF-")


def test_email_unconfigured_is_skipped() -> None:
    out = send_report_email(_settings(), _report_dict())
    assert out["skipped"] is True


def test_weekly_generation_normalises_saturday_to_last_session(db) -> None:
    settings = _settings()
    res = generate_report(
        db, settings, "weekly", SATURDAY,
        now=datetime(2026, 12, 26, 9, 0, tzinfo=IST),
        fetch_global=False, fetch_rss=False, fetch_prelim=False, send_telegram=False,
    )
    assert res["status"] == "CREATED"
    assert res["report_type"] == "WEEKLY"
    assert res["report_date"] == FRIDAY.isoformat()  # last trading session <= Saturday
    assert res["edition_status"] == "WEEKLY"
    assert "Weekly Wrap" in res["title"]
    with db.connect() as conn:
        row = conn.execute(select(Report.sections_json)).scalar_one()
    titles = [s["title"] for s in row]
    assert titles[0] == "Cover"
    assert any("Sector rotation" in t for t in titles)
    # Regeneration is a no-op (same content hash).
    again = generate_report(
        db, settings, "weekly", SATURDAY,
        now=datetime(2026, 12, 26, 10, 0, tzinfo=IST),
        fetch_global=False, fetch_rss=False, fetch_prelim=False, send_telegram=False,
    )
    assert again["status"] == "NO_CHANGE"
