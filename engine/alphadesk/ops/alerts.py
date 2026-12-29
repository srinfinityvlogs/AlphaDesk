"""Personal alerts engine (Wave C2).

``alphadesk check-alerts`` evaluates active rows in ``alerts`` against the
latest stored EOD session and pushes one digest per channel (Telegram via the
existing sender, email via SMTP when configured). Evaluation is pure and
unit-tested; sending is fail-soft and never raises.

Alert types (threshold meaning in brackets):
- ``price_above`` / ``price_below`` [₹ raw close]
- ``pct_move`` [absolute 1-day % move, e.g. 5 = ±5%]
- ``dma_cross`` [DMA period 20/50/200; fires on a cross either way vs the
  previous session, using adjusted close vs the stored SMA]
- ``results_date`` [days ahead; fires when an EARNINGS corporate event falls
  within that many calendar days, today included]

Cooldown/dedupe: an alert never fires twice on the same IST day, and not
again until ``cooldown_days`` have passed since ``last_triggered_at``.
Price/pct/dma alerts also dedupe per EOD session via
``last_triggered_session`` so re-running after the same ingest is a no-op.

Email env (all optional; unset = email channel skipped with a log line):
SMTP_HOST, SMTP_PORT (587), SMTP_USER, SMTP_PASSWORD, SMTP_FROM,
ALERT_EMAIL_TO, SMTP_USE_TLS (1 = STARTTLS, default), SMTP_USE_SSL (0/1).
"""

from __future__ import annotations

import os
import smtplib
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from email.message import EmailMessage
from typing import Any, Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

from alphadesk.config import IST, Settings
from alphadesk.models import Alert, CorporateEvent, DailyPrice, Stock, StockIndicatorDaily

ALERT_TYPES = ("price_above", "price_below", "pct_move", "dma_cross", "results_date")
DMA_PERIODS = (20, 50, 200)


@dataclass
class AlertSnapshot:
    """Latest stored data for one symbol, as seen by the evaluator."""

    symbol: str
    session: date | None = None
    close: float | None = None          # raw close, latest session
    adj_close: float | None = None
    ret_1d: float | None = None         # percent units
    sma: dict[int, float | None] = field(default_factory=dict)
    prev_adj_close: float | None = None
    prev_sma: dict[int, float | None] = field(default_factory=dict)
    next_results_date: date | None = None


@dataclass
class TriggeredAlert:
    alert_id: int
    symbol: str
    alert_type: str
    channel: str
    message: str
    session: date | None


def _fmt_inr(v: float) -> str:
    return f"₹{v:,.2f}"


def evaluate_alert(
    alert: Alert, snap: AlertSnapshot, *, today: date
) -> str | None:
    """Return a human message if the alert fires, else None. Pure."""
    t = alert.alert_type
    th = alert.threshold
    if t == "price_above":
        if th is None or snap.close is None or snap.close < th:
            return None
        return f"{snap.symbol} closed at {_fmt_inr(snap.close)}, at/above your {_fmt_inr(th)} alert"
    if t == "price_below":
        if th is None or snap.close is None or snap.close > th:
            return None
        return f"{snap.symbol} closed at {_fmt_inr(snap.close)}, at/below your {_fmt_inr(th)} alert"
    if t == "pct_move":
        if th is None or snap.ret_1d is None or abs(snap.ret_1d) < abs(th):
            return None
        direction = "up" if snap.ret_1d > 0 else "down"
        return (
            f"{snap.symbol} moved {direction} {abs(snap.ret_1d):.2f}% in the latest session"
            f" (alert ≥{abs(th):g}%)"
            + (f", close {_fmt_inr(snap.close)}" if snap.close is not None else "")
        )
    if t == "dma_cross":
        period = int(th) if th is not None else 50
        if period not in DMA_PERIODS:
            return None
        cur, cur_sma = snap.adj_close, snap.sma.get(period)
        prev, prev_sma = snap.prev_adj_close, snap.prev_sma.get(period)
        if None in (cur, cur_sma, prev, prev_sma):
            return None
        was_above = prev >= prev_sma  # type: ignore[operator]
        is_above = cur >= cur_sma  # type: ignore[operator]
        if was_above == is_above:
            return None
        direction = "above" if is_above else "below"
        return (
            f"{snap.symbol} crossed {direction} its {period}-DMA"
            f" (adj close {cur:,.2f} vs {period}DMA {cur_sma:,.2f})"
        )
    if t == "results_date":
        days_ahead = int(th) if th is not None else 1
        if snap.next_results_date is None:
            return None
        delta = (snap.next_results_date - today).days
        if delta < 0 or delta > days_ahead:
            return None
        when = "today" if delta == 0 else "tomorrow" if delta == 1 else f"in {delta} days"
        return f"{snap.symbol} results expected {when} ({snap.next_results_date.isoformat()})"
    return None


def in_cooldown(alert: Alert, *, now: datetime, session: date | None) -> bool:
    """Same-day / cooldown / same-session dedupe."""
    if session is not None and alert.last_triggered_session == session \
            and alert.alert_type != "results_date":
        return True
    last = alert.last_triggered_at
    if last is None:
        return False
    last_ist = last.astimezone(IST) if last.tzinfo else last.replace(tzinfo=IST)
    now_ist = now.astimezone(IST) if now.tzinfo else now.replace(tzinfo=IST)
    if last_ist.date() == now_ist.date():
        return True
    cooldown = max(1, int(alert.cooldown_days or 1))
    return now_ist - last_ist < timedelta(days=cooldown)


def load_snapshot(session: Session, symbol: str, *, today: date) -> AlertSnapshot:
    snap = AlertSnapshot(symbol=symbol)
    stock = session.scalar(select(Stock).where(Stock.symbol == symbol))
    if stock is None:
        return snap
    ind_rows = session.scalars(
        select(StockIndicatorDaily)
        .where(StockIndicatorDaily.stock_id == stock.stock_id)
        .order_by(StockIndicatorDaily.trade_date.desc())
        .limit(2)
    ).all()
    if ind_rows:
        cur = ind_rows[0]
        snap.session = cur.trade_date
        snap.adj_close = cur.adj_close
        snap.ret_1d = cur.ret_1d
        snap.sma = {20: cur.sma_20, 50: cur.sma_50, 200: cur.sma_200}
        if len(ind_rows) > 1:
            prev = ind_rows[1]
            snap.prev_adj_close = prev.adj_close
            snap.prev_sma = {20: prev.sma_20, 50: prev.sma_50, 200: prev.sma_200}
    price = session.scalar(
        select(DailyPrice)
        .where(DailyPrice.stock_id == stock.stock_id)
        .order_by(DailyPrice.trade_date.desc())
        .limit(1)
    )
    if price is not None:
        snap.close = price.close
        if snap.session is None:
            snap.session = price.trade_date
    snap.next_results_date = session.scalar(
        select(CorporateEvent.event_date)
        .where(
            CorporateEvent.stock_id == stock.stock_id,
            CorporateEvent.event_type == "EARNINGS",
            CorporateEvent.event_date >= today,
        )
        .order_by(CorporateEvent.event_date.asc())
        .limit(1)
    )
    return snap


def send_email_message(subject: str, body: str) -> dict[str, Any]:
    """SMTP email hook. Fail-soft; skipped when SMTP env is unset."""
    host = os.getenv("SMTP_HOST", "").strip()
    to_addr = os.getenv("ALERT_EMAIL_TO", "").strip()
    if not host or not to_addr:
        return {"sent": False, "skipped": True,
                "reason": "SMTP_HOST / ALERT_EMAIL_TO not configured"}
    port = int(os.getenv("SMTP_PORT", "587") or 587)
    user = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASSWORD", "")
    from_addr = os.getenv("SMTP_FROM", "").strip() or user or to_addr
    use_ssl = os.getenv("SMTP_USE_SSL", "0").strip() in ("1", "true", "yes")
    use_tls = os.getenv("SMTP_USE_TLS", "1").strip() not in ("0", "false", "no")
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = to_addr
    msg.set_content(body)
    try:
        cls = smtplib.SMTP_SSL if use_ssl else smtplib.SMTP
        with cls(host, port, timeout=20) as smtp:
            if use_tls and not use_ssl:
                smtp.starttls()
            if user:
                smtp.login(user, password)
            smtp.send_message(msg)
        return {"sent": True}
    except Exception as exc:  # noqa: BLE001 - fail-soft by design
        return {"sent": False, "error": f"{type(exc).__name__}: {str(exc)[:200]}"}


def _digest(triggered: list[TriggeredAlert], *, now: datetime, base_url: str) -> str:
    stamp = now.astimezone(IST).strftime("%d %b %Y, %H:%M")
    lines = [f"AlphaDesk · Alerts — {len(triggered)} triggered ({stamp} IST)", ""]
    lines += [f"• {t.message}" for t in triggered]
    if base_url:
        lines += ["", f"Alerts: {base_url.rstrip('/')}/alerts"]
    lines.append("EOD data only — not a live tick. Personal use only.")
    return "\n".join(lines)


def run_check_alerts(
    engine: Any,
    settings: Settings,
    *,
    dry_run: bool = False,
    now: datetime | None = None,
    telegram_sender: Callable[[str], dict[str, Any]] | None = None,
    email_sender: Callable[[str, str], dict[str, Any]] | None = None,
    log: Callable[[str], None] = print,
) -> dict[str, Any]:
    """Evaluate active alerts, send digests, stamp triggered rows. Fail-soft."""
    now = now or datetime.now(tz=IST)
    today = now.astimezone(IST).date()
    triggered: list[TriggeredAlert] = []
    checked = skipped_cooldown = 0

    with Session(engine) as session:
        alerts = session.scalars(
            select(Alert).where(Alert.active.is_(True)).order_by(Alert.symbol, Alert.alert_id)
        ).all()
        snapshots: dict[str, AlertSnapshot] = {}
        for alert in alerts:
            checked += 1
            snap = snapshots.setdefault(
                alert.symbol, load_snapshot(session, alert.symbol, today=today)
            )
            if in_cooldown(alert, now=now, session=snap.session):
                skipped_cooldown += 1
                continue
            message = evaluate_alert(alert, snap, today=today)
            if message:
                triggered.append(TriggeredAlert(
                    alert_id=alert.alert_id, symbol=alert.symbol,
                    alert_type=alert.alert_type, channel=alert.channel,
                    message=message, session=snap.session,
                ))

    result: dict[str, Any] = {
        "checked": checked,
        "triggered": len(triggered),
        "skipped_cooldown": skipped_cooldown,
        "messages": [t.message for t in triggered],
        "dry_run": dry_run,
        "telegram": None,
        "email": None,
    }
    if not triggered:
        log(f"check-alerts: {checked} active, 0 triggered ({skipped_cooldown} in cooldown)")
        return result

    base_url = os.getenv("APP_BASE_URL", "").strip()
    by_channel = {
        "telegram": [t for t in triggered if t.channel in ("telegram", "both")],
        "email": [t for t in triggered if t.channel in ("email", "both")],
    }
    sent_ok: set[int] = set()
    if dry_run:
        for t in triggered:
            log(f"[dry-run] would send ({t.channel}): {t.message}")
        return result

    if by_channel["telegram"]:
        if telegram_sender is None:
            from alphadesk.collectors.report_feeds import send_telegram_message
            telegram_sender = send_telegram_message
        res = telegram_sender(_digest(by_channel["telegram"], now=now, base_url=base_url))
        result["telegram"] = res
        if res.get("sent"):
            sent_ok.update(t.alert_id for t in by_channel["telegram"])
        log(f"check-alerts: telegram sent={res.get('sent')} "
            f"({len(by_channel['telegram'])} alerts) {res.get('reason') or res.get('error') or ''}")
    if by_channel["email"]:
        sender = email_sender or send_email_message
        res = sender(
            f"AlphaDesk alerts — {len(by_channel['email'])} triggered",
            _digest(by_channel["email"], now=now, base_url=base_url),
        )
        result["email"] = res
        if res.get("sent"):
            sent_ok.update(t.alert_id for t in by_channel["email"])
        log(f"check-alerts: email sent={res.get('sent')} "
            f"({len(by_channel['email'])} alerts) {res.get('reason') or res.get('error') or ''}")

    # Stamp only alerts that actually went out on at least one channel, so a
    # failed/skipped send retries next run instead of being deduped away.
    # Exception: channel configured nowhere (both skipped) — still stamp to
    # avoid an ever-growing backlog firing all at once when configured later?
    # No: leave unstamped; the log line tells the user why nothing arrived.
    if sent_ok:
        with Session(engine) as session:
            for t in triggered:
                if t.alert_id not in sent_ok:
                    continue
                row = session.get(Alert, t.alert_id)
                if row is not None:
                    row.last_triggered_at = now
                    row.last_triggered_session = t.session
                    row.last_message = t.message
                    row.updated_at = now
            session.commit()
    log(f"check-alerts: {checked} active, {len(triggered)} triggered, "
        f"{len(sent_ok)} delivered+stamped")
    return result
