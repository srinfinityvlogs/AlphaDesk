"""Yahoo Finance quarterly-statement fallback extractor (personal use, partial coverage).

Yahoo Finance is an unofficial third-party fallback: coverage is partial (banks/NBFCs often
lack revenue), field definitions vary by company, and it does not provide a reliable exact
filing timestamp. We therefore store:

- quarterly revenue, operating income, net income and EPS in ₹ crore (from ``quarterly_income_stmt``)
- the earnings *date* (not a filing timestamp) when Yahoo supplies one, used for the calendar
- the next expected earnings date(s) via ``corporate_events`` (EARNINGS, Yahoo estimate/confirmed)

Filing timestamps and post-result moves are only computed from manual uploads that carry
``filed_at``. ``yfinance`` is imported lazily so the rest of the engine works without it.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd

IST = ZoneInfo("Asia/Kolkata")
CRORE = 1e7

REVENUE_KEYS = ("Total Revenue",)
OP_KEYS = ("Operating Income",)
NET_KEYS = ("Net Income", "Net Income Common Stockholders", "Net Income From Continuing Operation Net Minority Interest")
EPS_KEYS = ("Diluted EPS", "Basic EPS")


def _val(df: pd.DataFrame, col: Any, keys: tuple[str, ...], scale: float = 1.0) -> float | None:
    for k in keys:
        if k in df.index:
            v = df.loc[k, col]
            if v is None or pd.isna(v):
                continue
            try:
                f = float(v) / scale
            except (TypeError, ValueError):
                continue
            if pd.isna(f) or f != f:
                continue
            return f
    return None


def _sanitize(v: float | None, *, positive: bool = False, max_abs: float = 5_000_000.0) -> float | None:
    if v is None or v != v or abs(v) > max_abs:
        return None
    if positive and v <= 0:
        return None
    return v


def parse_income_statement(q: pd.DataFrame | None) -> list[dict[str, Any]]:
    """Convert a Yahoo ``quarterly_income_stmt`` DataFrame into ₹ crore quarter rows."""
    if q is None or not isinstance(q, pd.DataFrame) or q.empty:
        return []
    rows: list[dict[str, Any]] = []
    for col in q.columns:
        try:
            ts = pd.Timestamp(col)
            if pd.isna(ts):
                continue
            period_end = ts.date()
        except Exception:
            continue
        if period_end > date.today() + timedelta(days=30):
            continue
        rev = _sanitize(_val(q, col, REVENUE_KEYS, CRORE), positive=True)
        op = _sanitize(_val(q, col, OP_KEYS, CRORE), max_abs=2_000_000.0)
        np_ = _sanitize(_val(q, col, NET_KEYS, CRORE), max_abs=2_000_000.0)
        eps = _sanitize(_val(q, col, EPS_KEYS, 1.0), max_abs=1_000_000.0)
        if rev is None and np_ is None:
            continue
        rows.append(
            {
                "period_end": period_end,
                "revenue_cr": None if rev is None else round(rev, 2),
                "op_profit_cr": None if op is None else round(op, 2),
                "net_profit_cr": None if np_ is None else round(np_, 2),
                "eps": None if eps is None else round(eps, 2),
                "filed_date": None,
            }
        )
    rows.sort(key=lambda r: r["period_end"])
    return rows


def parse_earnings_dates(ed: pd.DataFrame | None, period_ends: list[date], today: date) -> dict[str, Any]:
    """Split Yahoo earnings dates into quarter filing dates, EPS fallback and next events."""
    out: dict[str, Any] = {"filed_dates": {}, "reported_eps": {}, "future_dates": []}
    if ed is None or not isinstance(ed, pd.DataFrame) or ed.empty:
        return out
    dates: list[tuple[date, float | None]] = []
    for idx in ed.index:
        try:
            ts = pd.Timestamp(idx)
            if ts.tzinfo is not None:
                ts = ts.tz_convert(IST)
            d = ts.date()
        except Exception:
            continue
        reported = None
        if "Reported EPS" in ed.columns:
            v = ed.loc[idx, "Reported EPS"]
            try:
                f = float(v)
                if f == f:
                    reported = round(f, 2)
            except (TypeError, ValueError):
                reported = None
        dates.append((d, reported))

    # Map each earnings date to the quarter it reported on (period end + 3..80 days).
    for pe in period_ends:
        candidates = [(d, eps) for d, eps in dates if pe + timedelta(days=3) <= d <= pe + timedelta(days=80)]
        if candidates:
            candidates.sort(key=lambda x: (abs((x[0] - (pe + timedelta(days=32))).days), x[0]))
            d, eps = candidates[0]
            out["filed_dates"][pe] = d
            if eps is not None:
                out["reported_eps"][pe] = eps

    future = sorted({d for d, _ in dates if d > today})
    out["future_dates"] = future[:3]
    return out


def fetch_yahoo_stock(symbol: str, today: date | None = None) -> dict[str, Any]:
    """Fetch one NSE stock's quarterly statements + earnings dates from Yahoo Finance."""
    import yfinance as yf  # lazy import: optional dependency

    today = today or datetime.now(IST).date()
    result: dict[str, Any] = {"symbol": symbol, "quarters": [], "future_dates": [], "errors": []}
    ticker = yf.Ticker(f"{symbol}.NS")
    q = None
    try:
        q = ticker.quarterly_income_stmt
    except Exception as exc:  # rate limit / network / schema change
        result["errors"].append(f"income_stmt: {type(exc).__name__}: {str(exc)[:160]}")
    quarters = parse_income_statement(q)
    result["quarters"] = quarters

    ed = None
    try:
        ed = ticker.get_earnings_dates(limit=16)
    except Exception as exc:
        result["errors"].append(f"earnings_dates: {type(exc).__name__}: {str(exc)[:160]}")
    parsed_ed = parse_earnings_dates(ed, [r["period_end"] for r in quarters], today)
    for r in quarters:
        pe = r["period_end"]
        if pe in parsed_ed["filed_dates"]:
            r["filed_date"] = parsed_ed["filed_dates"][pe]
        if r["eps"] is None and pe in parsed_ed["reported_eps"]:
            r["eps"] = parsed_ed["reported_eps"][pe]
    result["future_dates"] = parsed_ed["future_dates"]

    # If earnings_dates gave nothing, try the calendar endpoint for the next expected date.
    if not result["future_dates"]:
        try:
            cal = ticker.calendar
            raw = cal.get("Earnings Date") if isinstance(cal, dict) else None
            if isinstance(raw, (list, tuple)):
                result["future_dates"] = sorted({d for d in raw if isinstance(d, date) and d > today})[:3]
            elif isinstance(raw, date) and raw > today:
                result["future_dates"] = [raw]
        except Exception:
            pass
    return result
