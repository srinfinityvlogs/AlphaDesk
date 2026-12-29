"""Wave C2 tests: alerts evaluation, cooldown/dedupe, digest delivery."""

from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest
from sqlalchemy.orm import Session

from alphadesk.config import IST, get_settings
from alphadesk.db import build_engine, init_schema
from alphadesk.models import Alert, CorporateEvent, DailyPrice, Stock, StockIndicatorDaily
from alphadesk.ops.alerts import (
    AlertSnapshot,
    evaluate_alert,
    in_cooldown,
    run_check_alerts,
)

NOW = datetime(2026, 12, 30, 16, 0, tzinfo=IST)
TODAY = date(2026, 12, 30)
SESSION = date(2026, 12, 29)


def _alert(**kw) -> Alert:
    base = dict(
        alert_id=1, symbol="RELIANCE", alert_type="price_above", threshold=100.0,
        channel="telegram", active=True, cooldown_days=1,
        created_at=NOW, updated_at=NOW,
    )
    base.update(kw)
    return Alert(**base)


def _snap(**kw) -> AlertSnapshot:
    base = dict(
        symbol="RELIANCE", session=SESSION, close=104.0, adj_close=104.0,
        ret_1d=4.0, sma={20: 101.0, 50: 99.0, 200: 90.0},
        prev_adj_close=100.0, prev_sma={20: 100.5, 50: 98.5, 200: 89.5},
    )
    base.update(kw)
    return AlertSnapshot(**base)


def test_price_alerts():
    assert evaluate_alert(_alert(), _snap(), today=TODAY)
    assert evaluate_alert(_alert(threshold=110.0), _snap(), today=TODAY) is None
    assert evaluate_alert(
        _alert(alert_type="price_below", threshold=105.0), _snap(), today=TODAY)
    assert evaluate_alert(
        _alert(alert_type="price_below", threshold=100.0), _snap(), today=TODAY) is None
    assert evaluate_alert(_alert(), _snap(close=None), today=TODAY) is None


def test_pct_move_absolute():
    assert evaluate_alert(_alert(alert_type="pct_move", threshold=3.0), _snap(), today=TODAY)
    assert evaluate_alert(
        _alert(alert_type="pct_move", threshold=3.0), _snap(ret_1d=-3.5), today=TODAY)
    assert evaluate_alert(
        _alert(alert_type="pct_move", threshold=5.0), _snap(), today=TODAY) is None


def test_dma_cross_both_directions():
    # prev adj 100 < prev 20DMA 100.5; cur 104 >= 101 -> cross up
    msg = evaluate_alert(_alert(alert_type="dma_cross", threshold=20), _snap(), today=TODAY)
    assert msg and "above" in msg
    down = _snap(adj_close=98.0, prev_adj_close=102.0)
    msg = evaluate_alert(_alert(alert_type="dma_cross", threshold=20), down, today=TODAY)
    assert msg and "below" in msg
    # no cross when above both days; bad period ignored
    assert evaluate_alert(
        _alert(alert_type="dma_cross", threshold=50), _snap(), today=TODAY) is None
    assert evaluate_alert(
        _alert(alert_type="dma_cross", threshold=30), _snap(), today=TODAY) is None


def test_results_date_window():
    snap = _snap(next_results_date=date(2026, 12, 31))
    assert evaluate_alert(
        _alert(alert_type="results_date", threshold=1), snap, today=TODAY)
    assert evaluate_alert(
        _alert(alert_type="results_date", threshold=0), snap, today=TODAY) is None
    assert evaluate_alert(
        _alert(alert_type="results_date", threshold=7),
        _snap(next_results_date=date(2027, 1, 20)), today=TODAY) is None
    assert evaluate_alert(
        _alert(alert_type="results_date", threshold=7), _snap(), today=TODAY) is None


def test_cooldown_same_day_session_and_window():
    fired_today = _alert(last_triggered_at=NOW - timedelta(hours=2))
    assert in_cooldown(fired_today, now=NOW, session=SESSION)
    fired_session = _alert(last_triggered_at=NOW - timedelta(days=3),
                           last_triggered_session=SESSION)
    assert in_cooldown(fired_session, now=NOW, session=SESSION)
    # results alerts dedupe by day/cooldown only, not session
    results = _alert(alert_type="results_date",
                     last_triggered_at=NOW - timedelta(days=3),
                     last_triggered_session=SESSION)
    assert not in_cooldown(results, now=NOW, session=SESSION)
    weekly = _alert(cooldown_days=7, last_triggered_at=NOW - timedelta(days=3))
    assert in_cooldown(weekly, now=NOW, session=date(2026, 12, 30))
    assert not in_cooldown(_alert(), now=NOW, session=SESSION)


@pytest.fixture()
def env(tmp_path):
    url = f"sqlite:///{tmp_path / 'alerts.db'}"
    engine = build_engine(url)
    init_schema(engine)
    with Session(engine) as s:
        s.add(Stock(stock_id=1, symbol="RELIANCE", company_name="Reliance",
                    series="EQ", is_active=True, is_etf_or_reit=False, updated_at=NOW))
        s.commit()
        for d, close, ret in [(date(2026, 12, 28), 100.0, 1.0), (SESSION, 104.0, 4.0)]:
            s.add(DailyPrice(stock_id=1, trade_date=d, series="EQ", open=close,
                             high=close, low=close, close=close, volume=1000,
                             traded_value_cr=1.0, adj_factor=1.0))
            s.add(StockIndicatorDaily(
                stock_id=1, trade_date=d, adj_close=close, ret_1d=ret,
                sma_20=100.5 if d.day == 28 else 101.0, sma_50=99.0, sma_200=90.0,
                formula_version="ind_v1.1"))
        s.add(CorporateEvent(stock_id=1, event_date=date(2026, 12, 31),
                             event_type="EARNINGS", title="Results", updated_at=NOW))
        s.add_all([
            _alert(alert_id=None, threshold=100.0),
            _alert(alert_id=None, alert_type="pct_move", threshold=3.0, channel="both"),
            _alert(alert_id=None, alert_type="price_below", threshold=50.0),
            _alert(alert_id=None, alert_type="results_date", threshold=1, channel="email"),
            _alert(alert_id=None, threshold=100.0, active=False),
        ])
        s.commit()
    return engine, get_settings(db_override=url)


def test_run_check_alerts_sends_and_dedupes(env):
    engine, settings = env
    sent_tg, sent_mail = [], []
    res = run_check_alerts(
        engine, settings, now=NOW,
        telegram_sender=lambda text: sent_tg.append(text) or {"sent": True},
        email_sender=lambda subj, body: sent_mail.append((subj, body)) or {"sent": True},
        log=lambda *_: None,
    )
    assert res["checked"] == 4 and res["triggered"] == 3
    assert len(sent_tg) == 1 and "RELIANCE" in sent_tg[0]
    assert len(sent_mail) == 1 and "results expected tomorrow" in sent_mail[0][1]
    # second run same day: everything in cooldown, nothing re-sent
    res2 = run_check_alerts(
        engine, settings, now=NOW + timedelta(hours=1),
        telegram_sender=lambda text: sent_tg.append(text) or {"sent": True},
        email_sender=lambda subj, body: sent_mail.append((subj, body)) or {"sent": True},
        log=lambda *_: None,
    )
    assert res2["triggered"] == 0 and len(sent_tg) == 1 and len(sent_mail) == 1


def test_dry_run_and_failed_send_not_stamped(env):
    engine, settings = env
    res = run_check_alerts(engine, settings, now=NOW, dry_run=True, log=lambda *_: None)
    assert res["triggered"] == 3
    with Session(engine) as s:
        assert all(a.last_triggered_at is None for a in s.query(Alert).all())
    res = run_check_alerts(
        engine, settings, now=NOW,
        telegram_sender=lambda text: {"sent": False, "skipped": True, "reason": "unset"},
        email_sender=lambda subj, body: {"sent": False, "skipped": True, "reason": "unset"},
        log=lambda *_: None,
    )
    assert res["triggered"] == 3
    with Session(engine) as s:
        assert all(a.last_triggered_at is None for a in s.query(Alert).all())
