"""Phase 7 tests: personal tables, ops health evaluation, Telegram alert dedupe, backups & restore."""

from __future__ import annotations

import gzip
import hashlib
import json
from dataclasses import replace
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import func, inspect, select
from sqlalchemy.orm import Session

import alphadesk.ops.health as health_mod
from alphadesk.config import IST, ReportConfig, get_settings
from alphadesk.db import build_engine, init_schema
from alphadesk.models import (
    CorporateAction,
    DailyPrice,
    DataSource,
    DatasetFreshness,
    IngestionRun,
    InstitutionalFlowDaily,
    JournalEntry,
    MarketBreadthDaily,
    Report,
    Stock,
    StockIndicatorDaily,
    ThemeBasket,
    Watchlist,
)
from alphadesk.ops.backup import BACKUP_FORMAT, backup_database, restore_backup
from alphadesk.ops.health import (
    evaluate_health,
    format_telegram_digest,
    run_health_alert,
    test_telegram as send_test_telegram,
)
from alphadesk.pipeline import seed_reference_tables

TZ = IST
NOW = datetime(2026, 12, 28, 20, 15, tzinfo=TZ)  # Monday, a normal NSE trading day
SESSION = date(2026, 12, 28)


@pytest.fixture()
def base_env(tmp_path: Path):
    db_path = tmp_path / "ops.db"
    url = f"sqlite:///{db_path}"
    engine = build_engine(url)
    init_schema(engine)
    with engine.begin() as conn:
        seed_reference_tables(conn)
    base = get_settings(db_override=url)
    settings = replace(base, data_dir=tmp_path)
    return engine, settings, tmp_path


def _no_telegram(settings):
    return replace(settings, reports=ReportConfig(telegram_enabled=False))


def _with_telegram(settings):
    return replace(settings, reports=ReportConfig(telegram_enabled=True))


def _add_healthy_state(engine, session: date = SESSION, *, ts: datetime = NOW) -> None:
    with engine.begin() as conn:
        conn.execute(
            Stock.__table__.insert().values(
                stock_id=1,
                symbol="RELIANCE",
                company_name="Reliance Industries Ltd",
                series="EQ",
                listing_date=date(2000, 1, 1),
                is_active=True,
                is_etf_or_reit=False,
                updated_at=ts,
            )
        )
        conn.execute(
            DailyPrice.__table__.insert().values(
                stock_id=1,
                trade_date=session,
                series="EQ",
                open=100.0,
                high=105.0,
                low=99.0,
                close=104.0,
                prev_close=100.0,
                volume=1_000_000,
                traded_value_cr=10.4,
                adj_factor=1.0,
            )
        )
        conn.execute(
            StockIndicatorDaily.__table__.insert().values(
                stock_id=1,
                trade_date=session,
                adj_close=104.0,
                formula_version="ind_v1.1",
            )
        )
        conn.execute(
            MarketBreadthDaily.__table__.insert().values(
                trade_date=session,
                universe="NSE_MAIN",
                advances=1200,
                declines=900,
                unchanged=50,
                total_stocks=2150,
                breadth_label="Mixed",
                formula_version="breadth_v1.0",
            )
        )
        conn.execute(
            InstitutionalFlowDaily.__table__.insert().values(
                trade_date=session,
                category="FII",
                segment="CASH_PROVISIONAL",
                buy_cr=8000.0,
                sell_cr=8200.0,
                net_cr=-200.0,
                is_provisional=True,
                updated_at=ts,
            )
        )
        conn.execute(
            IngestionRun.__table__.insert().values(
                job_name="daily_ingest",
                target_date=session,
                started_at=ts - timedelta(hours=1),
                finished_at=ts - timedelta(minutes=50),
                status="SUCCESS",
                rows_in=100,
                rows_upserted=100,
                rows_rejected=0,
                duration_ms=12000,
            )
        )
        conn.execute(
            DatasetFreshness.__table__.insert().values(
                dataset_key="daily_prices",
                display_name="Daily Prices",
                status="Current",
                latest_data_date=session,
                last_success_at=ts - timedelta(minutes=50),
                expected_cadence="Daily after close",
                row_count=1,
                warning_count=0,
                details_json={},
            )
        )
        conn.execute(
            DatasetFreshness.__table__.insert().values(
                dataset_key="ops_backups",
                display_name="Ops · Local Backups (ops_v1.0)",
                status="Current",
                latest_data_date=date(2026, 12, 27),
                last_success_at=datetime(2026, 12, 27, 20, 0, tzinfo=TZ),
                expected_cadence="Weekly",
                row_count=10,
                warning_count=0,
                details_json={"latest_backup_at": "2026-12-27T20:00:00+05:30", "file": "alphadesk-backup-test.jsonl.gz"},
            )
        )


def _add_failed_run(engine, *, ts: datetime = NOW, job: str = "daily_ingest") -> None:
    with engine.begin() as conn:
        conn.execute(
            IngestionRun.__table__.insert().values(
                job_name=job,
                target_date=SESSION,
                started_at=ts - timedelta(hours=2),
                finished_at=ts - timedelta(hours=2) + timedelta(seconds=5),
                status="FAILED",
                rows_in=0,
                rows_upserted=0,
                rows_rejected=0,
                duration_ms=5000,
                error_message="NSE 503 Service Unavailable while fetching bhavcopy",
            )
        )


def _upsert_freshness(engine, key: str, status: str, *, latest: date = SESSION, details: dict | None = None) -> None:
    with engine.begin() as conn:
        existing = (
            conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == key)).mappings().one_or_none()
        )
        if existing is None:
            conn.execute(
                DatasetFreshness.__table__.insert().values(
                    dataset_key=key,
                    display_name=key,
                    status=status,
                    latest_data_date=latest,
                    last_success_at=NOW,
                    expected_cadence="daily",
                    row_count=1,
                    warning_count=0,
                    details_json=details or {},
                )
            )
        else:
            conn.execute(
                DatasetFreshness.__table__.update()
                .where(DatasetFreshness.dataset_key == key)
                .values(status=status, latest_data_date=latest, details_json=details or existing["details_json"])
            )


# ---------------------------------------------------------------------------
# Schema
# ---------------------------------------------------------------------------


def test_phase7_tables_models_and_ops_source(tmp_path: Path) -> None:
    engine = build_engine(f"sqlite:///{tmp_path / 'schema.db'}")
    init_schema(engine)
    names = set(inspect(engine).get_table_names())
    assert {"watchlists", "journal_entries"} <= names

    with engine.begin() as conn:
        seed_reference_tables(conn)
        codes = {r[0] for r in conn.execute(select(DataSource.code)).all()}
    assert "ALPHADESK_OPS" in codes
    assert {"UPSTOX_MARKET_QUOTES", "ALPHADESK_INTRADAY_ENGINE"} <= codes
    assert len(codes) == 27  # + NSE_ANNOUNCEMENTS, NSE_BULK_BLOCK_DEALS, SCREENER_SHAREHOLDING (Wave B)

    ts = NOW
    with Session(engine) as session:
        session.add(Watchlist(symbol="TCS", note="Watch weekly close ✓", created_at=ts))
        session.add(
            JournalEntry(
                symbol="TCS",
                direction="LONG",
                entry_date=date(2026, 12, 1),
                entry_price=4100.5,
                quantity=10,
                exit_date=date(2026, 12, 10),
                exit_price=4250.0,
                stop_price=4000.0,
                target_price=4500.0,
                setup="Breakout",
                notes="Test entry",
                created_at=ts,
                updated_at=ts,
            )
        )
        session.commit()
    with Session(engine) as session:
        wl = session.execute(select(Watchlist)).scalar_one()
        je = session.execute(select(JournalEntry)).scalar_one()
        assert wl.symbol == "TCS" and wl.note == "Watch weekly close ✓"
        assert je.direction == "LONG" and je.entry_price == pytest.approx(4100.5)
        assert je.exit_date == date(2026, 12, 10) and je.quantity == 10


# ---------------------------------------------------------------------------
# Health evaluation
# ---------------------------------------------------------------------------


def test_evaluate_health_clean_state_is_ok(base_env) -> None:
    engine, settings, _ = base_env
    _add_healthy_state(engine)
    report = evaluate_health(engine, settings, now=NOW)
    assert report["severity"] == "ok", report["issues"]
    assert report["status_label"] == "OK"
    assert report["issues"] == []
    assert report["metrics"]["expected_session"] == "2026-12-28"
    assert report["metrics"]["latest_eod_session"] == "2026-12-28"
    assert report["metrics"]["datasets_tracked"] == 1
    assert report["metrics"]["datasets_current"] == 1
    assert report["metrics"]["backup_age_days"] == pytest.approx(1.0, abs=0.2)


def test_evaluate_health_flags_failures_freshness_and_anomalies(base_env, monkeypatch) -> None:
    engine, settings, _ = base_env
    monkeypatch.delenv("APP_BASE_URL", raising=False)  # local .env may define it
    _add_healthy_state(engine)
    _add_failed_run(engine)
    _upsert_freshness(engine, "reports", "Pending Update", latest=date(2026, 12, 27))
    with engine.begin() as conn:
        conn.execute(
            CorporateAction.__table__.insert().values(
                stock_id=1,
                ex_date=date(2026, 12, 27),
                action_type="ANOMALY_REVIEW",
                adj_multiplier=1.0,
                observed_jump_pct=12.5,
                notes="Unverified jump",
                verified=False,
            )
        )
    report = evaluate_health(engine, settings, now=NOW)
    codes = {i["code"]: i["severity"] for i in report["issues"]}
    assert report["severity"] == "critical"
    assert codes["runs_failed"] == "critical"
    assert codes["freshness:reports"] == "warn"
    assert codes["anomaly_new"] == "warn"
    assert report["metrics"]["failed_runs_lookback"] == 1
    assert report["metrics"]["unverified_anomalies_new_7d"] == 1
    assert report["metrics"]["unverified_anomalies_total"] == 1

    digest = format_telegram_digest(report)
    assert "CRITICAL" in digest
    assert "run" in digest and "NSE 503" in digest
    assert "reports — Pending Update" in digest
    assert "http" not in digest  # APP_BASE_URL not set in tests

    # Old unverified anomalies (>7 days) are counted but do not raise the "new" warning.
    report2 = evaluate_health(engine, _no_telegram(settings), now=NOW + timedelta(days=10))
    codes2 = {i["code"] for i in report2["issues"]}
    assert "anomaly_new" not in codes2
    assert report2["metrics"]["unverified_anomalies_total"] == 1


def test_evaluate_health_missing_eod_and_stale_derivatives(base_env) -> None:
    engine, settings, _ = base_env
    _add_healthy_state(engine)
    next_evening = datetime(2026, 12, 29, 20, 15, tzinfo=TZ)
    report = evaluate_health(engine, settings, now=next_evening)
    codes = {i["code"]: i["severity"] for i in report["issues"]}
    assert report["metrics"]["expected_session"] == "2026-12-29"
    assert report["metrics"]["latest_eod_session"] == "2026-12-28"
    assert codes["eod_missing"] == "critical"
    assert codes["flows_pending"] == "warn"
    # Prices and indicators both stop at 28 Dec, so derived datasets are not "behind prices".
    assert "indicators_stale" not in codes and "breadth_stale" not in codes

    # Once 29 Dec prices arrive without indicators / breadth, those become stale.
    with engine.begin() as conn:
        conn.execute(
            DailyPrice.__table__.insert().values(
                stock_id=1,
                trade_date=date(2026, 12, 29),
                series="EQ",
                open=104.0,
                high=106.0,
                low=103.0,
                close=105.5,
                prev_close=104.0,
                volume=900_000,
                traded_value_cr=9.5,
                adj_factor=1.0,
            )
        )
    report2 = evaluate_health(engine, settings, now=next_evening)
    codes2 = {i["code"] for i in report2["issues"]}
    assert {"indicators_stale", "breadth_stale", "flows_pending"} <= codes2
    assert "eod_missing" not in codes2

    # Before the 19:00 IST cutoff on a trading day, the previous session is still the expectation.
    intraday = datetime(2026, 12, 30, 11, 0, tzinfo=TZ)
    report3 = evaluate_health(engine, settings, now=intraday)
    assert report3["metrics"]["expected_session"] == "2026-12-29"


def test_evaluate_health_backup_age_and_missing(base_env) -> None:
    engine, settings, _ = base_env
    _add_healthy_state(engine)
    _upsert_freshness(
        engine,
        "ops_backups",
        "Delayed",
        latest=date(2026, 12, 1),
        details={"latest_backup_at": "2026-12-01T09:00:00+05:30", "file": "old.jsonl.gz"},
    )
    report = evaluate_health(engine, settings, now=NOW)
    codes = {i["code"]: i["severity"] for i in report["issues"]}
    assert codes == {"backup_stale": "warn"}
    assert report["severity"] == "warn"
    assert "backup" in format_telegram_digest(report)

    with engine.begin() as conn:
        conn.execute(DatasetFreshness.__table__.delete().where(DatasetFreshness.dataset_key == "ops_backups"))
    report2 = evaluate_health(engine, settings, now=NOW)
    assert [i["code"] for i in report2["issues"]] == ["backup_missing"]


def test_digest_is_trimmed_to_max_chars(base_env) -> None:
    engine, settings, _ = base_env
    _add_healthy_state(engine)
    with engine.begin() as conn:
        for i in range(40):
            conn.execute(
                DatasetFreshness.__table__.insert().values(
                    dataset_key=f"broken_{i:02d}",
                    display_name=f"Broken dataset {i}",
                    status="Update Failed",
                    latest_data_date=SESSION,
                    last_success_at=NOW,
                    expected_cadence="daily",
                    row_count=0,
                    warning_count=1,
                    details_json={},
                )
            )
    report = evaluate_health(engine, settings, now=NOW)
    text = format_telegram_digest(report, max_chars=300)
    assert len(text) <= 300
    assert "trimmed" in text


# ---------------------------------------------------------------------------
# Telegram health alerts: dedupe, failure retry, recovery, dry-run
# ---------------------------------------------------------------------------


def test_health_alert_dedupes_force_recovers_and_logs(base_env, monkeypatch: pytest.MonkeyPatch) -> None:
    engine, settings, _ = base_env
    _add_healthy_state(engine)
    _add_failed_run(engine)
    settings = _with_telegram(settings)
    sent: list[str] = []
    monkeypatch.setattr(
        health_mod,
        "send_telegram_message",
        lambda text, **kw: sent.append(text) or {"sent": True, "status_code": 200},
    )

    first = run_health_alert(engine, settings, now=NOW)
    assert first["severity"] == "critical"
    assert first["alert"]["should_send"] is True and first["alert"]["sent"] is True
    assert len(sent) == 1 and "CRITICAL" in sent[0]
    with engine.connect() as conn:
        row = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "ops_health")).mappings().one()
        runs = conn.execute(select(IngestionRun).where(IngestionRun.job_name == "health_alert")).mappings().all()
        ops_src = conn.execute(select(DataSource.source_id).where(DataSource.code == "ALPHADESK_OPS")).scalar_one()
        assert row["status"] == "Update Failed"
        assert row["warning_count"] == len(first["issues"])
        assert row["details_json"]["last_alert_fingerprint"] == first["fingerprint"]
        assert row["details_json"]["last_alert_status"] == "CRITICAL"
        assert row["details_json"]["metrics"]["failed_runs_lookback"] == 1
        assert len(runs) == 1 and runs[0]["status"] == "SUCCESS" and runs[0]["source_id"] == ops_src
        assert row["source_id"] == ops_src

    # Unchanged issues → deduped, no Telegram, but state/run still refreshed.
    second = run_health_alert(engine, settings, now=NOW + timedelta(minutes=10))
    assert second["alert"]["should_send"] is False and second["alert"]["sent"] is False
    assert "deduped" in second["alert"]["reason"]
    assert len(sent) == 1

    forced = run_health_alert(engine, settings, now=NOW + timedelta(minutes=15), force=True)
    assert forced["alert"]["sent"] is True and len(sent) == 2

    # Removing the failed run recovers → one recovery message, then silence again.
    with engine.begin() as conn:
        conn.execute(IngestionRun.__table__.delete().where(IngestionRun.status == "FAILED"))
    recovered = run_health_alert(engine, settings, now=NOW + timedelta(minutes=20))
    assert recovered["severity"] == "ok"
    assert recovered["alert"]["reason"] == "recovery" and recovered["alert"]["sent"] is True
    assert len(sent) == 3 and "OK" in sent[-1]
    with engine.connect() as conn:
        row = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "ops_health")).mappings().one()
        assert row["status"] == "Current" and row["details_json"]["last_alert_status"] == "OK"

    quiet = run_health_alert(engine, settings, now=NOW + timedelta(minutes=25))
    assert quiet["alert"]["should_send"] is False and quiet["alert"]["reason"] == "still healthy"
    assert len(sent) == 3


def test_health_alert_delivery_failure_retries_next_run(base_env, monkeypatch: pytest.MonkeyPatch) -> None:
    engine, settings, _ = base_env
    _add_healthy_state(engine)
    _add_failed_run(engine)
    settings = _with_telegram(settings)

    monkeypatch.setattr(
        health_mod,
        "send_telegram_message",
        lambda text, **kw: {"sent": False, "error": "ReadTimeout: telegram timed out"},
    )
    failed = run_health_alert(engine, settings, now=NOW)
    assert failed["alert"]["should_send"] is True and failed["alert"]["sent"] is False
    with engine.connect() as conn:
        row = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "ops_health")).mappings().one()
        run = conn.execute(select(IngestionRun).where(IngestionRun.job_name == "health_alert")).mappings().one()
        assert run["status"] == "FAILED" and "Telegram delivery failed" in (run["error_message"] or "")
        assert "telegram timed out" in row["details_json"]["last_alert_error"]
        assert "last_alert_fingerprint" not in row["details_json"]

    # Sender works again → fingerprint was never marked alerted, so it retries and succeeds.
    sent: list[str] = []
    monkeypatch.setattr(
        health_mod,
        "send_telegram_message",
        lambda text, **kw: sent.append(text) or {"sent": True},
    )
    retried = run_health_alert(engine, settings, now=NOW + timedelta(minutes=5))
    assert retried["alert"]["sent"] is True and len(sent) == 1
    with engine.connect() as conn:
        row = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "ops_health")).mappings().one()
        assert row["details_json"]["last_alert_fingerprint"] == retried["fingerprint"]
        assert row["details_json"]["last_alert_error"] is None


def test_health_alert_dry_run_and_unconfigured_telegram(base_env, monkeypatch: pytest.MonkeyPatch) -> None:
    engine, settings, _ = base_env
    _add_healthy_state(engine)
    _add_failed_run(engine)

    def _boom(*args, **kwargs):
        raise AssertionError("sender must not be called in dry-run")

    monkeypatch.setattr(health_mod, "send_telegram_message", _boom)
    dry = run_health_alert(engine, _with_telegram(settings), now=NOW, dry_run=True)
    assert dry["alert"]["would_send"] is True and dry["alert"]["sent"] is False
    assert "CRITICAL" in dry["alert"]["text"]
    with engine.connect() as conn:
        assert conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "ops_health")).first() is None
        runs = conn.execute(select(func.count()).select_from(IngestionRun).where(IngestionRun.job_name == "health_alert")).scalar_one()
        assert runs == 0

    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    monkeypatch.delenv("TELEGRAM_CHAT_ID", raising=False)
    unconfigured = run_health_alert(engine, _no_telegram(settings), now=NOW)
    assert unconfigured["alert"]["should_send"] is True and unconfigured["alert"]["sent"] is False
    tg = unconfigured["alert"]["telegram"]
    assert tg["skipped"] is True and "not configured" in tg["reason"]
    with engine.connect() as conn:
        row = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "ops_health")).mappings().one()
        assert "last_alert_fingerprint" not in row["details_json"]
        run = conn.execute(select(IngestionRun).where(IngestionRun.job_name == "health_alert")).mappings().one()
        assert run["status"] == "SUCCESS"
    # Still due when Telegram is configured later (same issue fingerprint).
    again = run_health_alert(engine, _no_telegram(settings), now=NOW + timedelta(minutes=5))
    assert again["alert"]["should_send"] is True


def test_test_telegram_honest_when_unconfigured_and_sends_with_sender(base_env, monkeypatch: pytest.MonkeyPatch) -> None:
    _, settings, _ = base_env
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    monkeypatch.delenv("TELEGRAM_CHAT_ID", raising=False)
    skipped = send_test_telegram(_no_telegram(settings), now=NOW)
    assert skipped["sent"] is False and skipped["skipped"] is True

    captured: list[str] = []
    monkeypatch.setattr(
        health_mod,
        "send_telegram_message",
        lambda text, **kw: captured.append(text) or {"sent": True},
    )
    ok = send_test_telegram(_with_telegram(settings), now=NOW)
    assert ok["sent"] is True
    assert "Telegram test" in captured[0] and "28 Dec 2026" in captured[0]
    custom = send_test_telegram(_with_telegram(settings), message="hello from test", now=NOW)
    assert custom["sent"] is True and captured[-1] == "hello from test"


# ---------------------------------------------------------------------------
# Backup & restore
# ---------------------------------------------------------------------------


def _seed_backup_rows(engine) -> None:
    with engine.begin() as conn:
        conn.execute(
            Stock.__table__.insert().values(
                stock_id=1,
                symbol="RELIANCE",
                company_name="Reliance Industries Ltd",
                series="EQ",
                is_active=True,
                is_etf_or_reit=False,
                updated_at=NOW,
            )
        )
        conn.execute(
            DailyPrice.__table__.insert().values(
                stock_id=1,
                trade_date=date(2026, 12, 24),
                series="EQ",
                open=2500.0,
                high=2530.0,
                low=2490.0,
                close=2512.75,
                prev_close=2495.0,
                volume=4_500_000,
                traded_value_cr=1130.7,
                adj_factor=1.0,
            )
        )
        conn.execute(
            Watchlist.__table__.insert().values(
                watchlist_id=1, symbol="RELIANCE", note="Breakout watch ✓", created_at=NOW
            )
        )
        conn.execute(
            JournalEntry.__table__.insert().values(
                entry_id=1,
                symbol="RELIANCE",
                direction="LONG",
                entry_date=date(2026, 12, 1),
                entry_price=2450.5,
                quantity=25,
                exit_date=date(2026, 12, 10),
                exit_price=2510.25,
                stop_price=2380.0,
                target_price=2600.0,
                setup="Pullback 20 EMA",
                notes="Quarter-size; exited into strength.",
                created_at=NOW,
                updated_at=NOW,
            )
        )
        conn.execute(
            ThemeBasket.__table__.insert().values(
                theme_id=1,
                slug="test-basket",
                name="Test Basket",
                description="JSON list roundtrip",
                symbols_json=["RELIANCE", "TCS", "INFY"],
                is_preset=False,
                created_at=NOW,
                updated_at=NOW,
            )
        )


def test_backup_and_restore_roundtrip(base_env, tmp_path: Path) -> None:
    engine, settings, _ = base_env
    _seed_backup_rows(engine)

    res = backup_database(engine, settings, keep=3)
    archive = Path(res["path"])
    assert archive.exists() and archive.parent == tmp_path / "backups"
    assert res["file"].startswith("alphadesk-backup-") and res["file"].endswith(".jsonl.gz")
    assert res["size_bytes"] == archive.stat().st_size and res["size_bytes"] > 0
    assert res["sha256"] == hashlib.sha256(archive.read_bytes()).hexdigest()
    assert res["total_rows"] == sum(res["row_counts"].values())
    assert res["row_counts"]["watchlists"] == 1 and res["row_counts"]["daily_prices"] == 1
    assert res["removed"] == [] and res["kept"] == [res["file"]]

    with gzip.open(archive, "rt", encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    header = json.loads(lines[0])["_header"]
    footer = json.loads(lines[-1])["_footer"]
    assert header["format"] == BACKUP_FORMAT and header["app"] == "AlphaDesk"
    assert any(t["name"] == "watchlists" for t in header["tables"])
    assert footer["total_rows"] == res["total_rows"]
    assert json.loads(lines[1])["t"] == header["tables"][0]["name"]

    with engine.connect() as conn:
        fresh = conn.execute(select(DatasetFreshness).where(DatasetFreshness.dataset_key == "ops_backups")).mappings().one()
        runs = conn.execute(select(IngestionRun).where(IngestionRun.job_name == "backup")).mappings().all()
        src = conn.execute(select(DataSource.source_id).where(DataSource.code == "ALPHADESK_OPS")).scalar_one()
        assert fresh["status"] == "Current" and fresh["row_count"] == res["total_rows"]
        assert fresh["details_json"]["file"] == res["file"]
        assert fresh["details_json"]["sha256"] == res["sha256"]
        assert fresh["details_json"]["row_counts"]["watchlists"] == 1
        assert fresh["source_id"] == src
        assert len(runs) == 1 and runs[0]["status"] == "SUCCESS" and runs[0]["rows_in"] == res["total_rows"]

    # Mutate after the backup: extra watchlist row + changed note.
    with engine.begin() as conn:
        conn.execute(Watchlist.__table__.insert().values(watchlist_id=2, symbol="TCS", note="Added later", created_at=NOW))
        conn.execute(Watchlist.__table__.update().where(Watchlist.symbol == "RELIANCE").values(note="Changed later"))

    restored = restore_backup(engine, archive, replace=True)
    assert restored["rows_read"] == res["total_rows"] and restored["tables"] == len(res["row_counts"])
    assert restored["replaced"] is True
    with Session(engine) as session:
        watch = session.execute(select(Watchlist).order_by(Watchlist.watchlist_id)).scalars().all()
        assert [(w.symbol, w.note) for w in watch] == [("RELIANCE", "Breakout watch ✓")]
        je = session.execute(select(JournalEntry)).scalar_one()
        assert je.symbol == "RELIANCE" and je.direction == "LONG" and je.quantity == 25
        assert je.entry_date == date(2026, 12, 1) and je.exit_date == date(2026, 12, 10)
        assert je.entry_price == pytest.approx(2450.5) and je.exit_price == pytest.approx(2510.25)
        assert je.stop_price == pytest.approx(2380.0) and je.target_price == pytest.approx(2600.0)
        assert je.setup == "Pullback 20 EMA" and je.notes == "Quarter-size; exited into strength."
        assert je.created_at is not None and je.created_at.date() == NOW.date()
        dp = session.execute(select(DailyPrice)).scalar_one()
        assert dp.trade_date == date(2026, 12, 24) and dp.close == pytest.approx(2512.75)
        assert dp.volume == 4_500_000
        tb = session.execute(select(ThemeBasket)).scalar_one()
        assert tb.symbols_json == ["RELIANCE", "TCS", "INFY"] and tb.description == "JSON list roundtrip"
        # Auto-increment continues cleanly after an explicit-id restore.
        session.add(Watchlist(symbol="INFY", note="post-restore", created_at=NOW))
        session.commit()
        ids = session.execute(select(Watchlist.watchlist_id).order_by(Watchlist.watchlist_id)).scalars().all()
        assert ids == [1, 2]

    # Additive restore into a brand-new database (replace=False) reproduces every table.
    engine2 = build_engine(f"sqlite:///{tmp_path / 'fresh.db'}")
    init_schema(engine2)
    restored2 = restore_backup(engine2, archive, replace=False)
    assert restored2["rows_read"] == res["total_rows"]
    with engine2.connect() as conn:
        for table, cnt in res["row_counts"].items():
            got = conn.execute(select(func.count()).select_from(Report.__table__.metadata.tables[table])).scalar_one()
            assert got == cnt, f"{table}: {got} != {cnt}"
        # The archive is the pre-backup snapshot, so the ops_backups state row is not in it,
        # but the personal tables and JSON columns round-trip intact.
        watch2 = conn.execute(select(Watchlist.symbol, Watchlist.note)).all()
        assert watch2 == [("RELIANCE", "Breakout watch ✓")]
        tb2 = conn.execute(select(ThemeBasket.symbols_json)).scalar_one()
        assert tb2 == ["RELIANCE", "TCS", "INFY"]


def test_backup_retention_partial_tables_and_corrupt_restore(base_env, tmp_path: Path) -> None:
    engine, settings, _ = base_env
    _seed_backup_rows(engine)

    out = tmp_path / "bk2"
    first = backup_database(engine, settings, out_dir=out, keep=2, tables=["watchlists", "journal_entries"])
    assert set(first["row_counts"]) == {"watchlists", "journal_entries"}
    assert first["row_counts"]["watchlists"] == 1 and first["total_rows"] == 2
    second = backup_database(engine, settings, out_dir=out, keep=2, tables=["watchlists"])
    third = backup_database(engine, settings, out_dir=out, keep=2, tables=["watchlists"])
    assert len({first["file"], second["file"], third["file"]}) == 3
    assert third["removed"] == [first["file"]]
    assert third["kept"] == [second["file"], third["file"]]
    assert len(list(out.glob("alphadesk-backup-*.jsonl.gz"))) == 2

    with pytest.raises(ValueError, match="Unknown or missing table"):
        backup_database(engine, settings, out_dir=out, tables=["not_a_table"])

    # A truncated archive (missing footer) must fail as a whole and roll back the replace.
    good = backup_database(engine, settings, out_dir=out, keep=0)
    with gzip.open(good["path"], "rt", encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    corrupt = tmp_path / "corrupt.jsonl.gz"
    with gzip.open(corrupt, "wt", encoding="utf-8") as fh:
        fh.write("\n".join(lines[:-1]) + "\n")  # drop footer

    with engine.begin() as conn:
        conn.execute(Watchlist.__table__.insert().values(watchlist_id=99, symbol="TCS", note="survives rollback", created_at=NOW))
    with pytest.raises(ValueError, match="incomplete"):
        restore_backup(engine, corrupt, replace=True)
    with engine.connect() as conn:
        rows = conn.execute(select(Watchlist.symbol, Watchlist.note)).all()
        assert ("TCS", "survives rollback") in rows
        assert conn.execute(select(func.count()).select_from(Watchlist)).scalar_one() == 2

    with pytest.raises(FileNotFoundError):
        restore_backup(engine, tmp_path / "missing.jsonl.gz")
