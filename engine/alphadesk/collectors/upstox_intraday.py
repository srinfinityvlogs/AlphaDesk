"""Upstox Market Quote v3 helpers for the broker-API Intraday Breadth collector (intraday_v1.0).

Pure parsing / aggregation helpers plus a small batched quote fetcher:

* Upstox accepts at most **500 instrument keys per request** (comma-separated
  ``NSE_EQ|<ISIN>`` on the ``instrument_key`` query parameter) and answers with a dict keyed
  by ``NSE_EQ:<SYMBOL>``. Only the item's own ``instrument_token`` is trusted for mapping back
  to the universe.
* Only aggregate counters are returned to the caller — never per-stock ticks.
* The broker token is the owner's read-only Upstox Analytics Token in
  ``UPSTOX_ANALYTICS_TOKEN``. It is never logged or embedded in error messages.
"""

from __future__ import annotations

import logging
import math
import os
import time
from collections.abc import Callable, Iterable, Sequence
from datetime import datetime, timezone
from typing import Any

import requests

from alphadesk.config import IST, IntradayConfig

logger = logging.getLogger(__name__)

TOKEN_ENV = "UPSTOX_ANALYTICS_TOKEN"
_RETRYABLE_STATUS = frozenset({429, 500, 502, 503, 504})


class UpstoxQuoteError(RuntimeError):
    """Raised when Upstox quote data cannot be fetched or is not usable."""


def _to_float(value: Any) -> float | None:
    """Best-effort finite float; rejects booleans, blank strings, NaN and infinities."""
    if value is None or isinstance(value, bool):
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(out):
        return None
    return out


def _parse_quote_ts(item: dict[str, Any]) -> datetime | None:
    """Quote timestamp as timezone-aware UTC datetime.

    Order: ``timestamp`` (ISO-8601, usually ``+05:30``), ``last_trade_time`` (epoch ms string),
    ``ohlc.ts`` (epoch ms). Naive ISO timestamps are treated as IST.
    """
    raw = item.get("timestamp")
    if isinstance(raw, str) and raw.strip():
        text = raw.strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(text)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=IST)
            return dt.astimezone(timezone.utc)
        except ValueError:
            pass
    for candidate in (item.get("last_trade_time"), (item.get("ohlc") or {}).get("ts")):
        if candidate is None or isinstance(candidate, bool):
            continue
        try:
            ms = float(candidate)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(ms) or ms <= 0:
            continue
        try:
            return datetime.fromtimestamp(ms / 1000.0, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            continue
    return None


def parse_quotes(
    payload: dict[str, Any],
    *,
    expected_keys: Iterable[str] | None = None,
) -> list[dict[str, Any]]:
    """Normalize an Upstox ``/v3/market-quote/quotes`` response into quote dicts.

    Items are matched strictly through ``instrument_token`` (``NSE_EQ|<ISIN>``), never through
    the response dict key (``NSE_EQ:<SYMBOL>``). When ``expected_keys`` is given, quotes outside
    that set are ignored so a response can never widen the requested universe.
    """
    if not isinstance(payload, dict):
        raise UpstoxQuoteError("Upstox quote response is not a JSON object")
    status = payload.get("status")
    if status != "success":
        detail = payload.get("message") or payload.get("error") or payload.get("errors") or ""
        raise UpstoxQuoteError(f"Upstox quote response status={status!r}: {str(detail)[:200]}")

    data = payload.get("data")
    if data is None:
        return []
    if not isinstance(data, dict):
        raise UpstoxQuoteError("Upstox quote response 'data' is not an object")

    wanted = {str(k).strip() for k in expected_keys} if expected_keys is not None else None
    quotes: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in data.values():
        if not isinstance(item, dict):
            continue
        token = item.get("instrument_token")
        if not isinstance(token, str) or not token.strip():
            continue
        key = token.strip()
        if key in seen:
            continue
        if wanted is not None and key not in wanted:
            continue
        seen.add(key)
        ohlc = item.get("ohlc") if isinstance(item.get("ohlc"), dict) else {}
        quotes.append(
            {
                "instrument_key": key,
                "symbol": item.get("symbol") if isinstance(item.get("symbol"), str) else None,
                "last_price": _to_float(item.get("last_price")),
                "prev_close": _to_float(item.get("prev_close_price")),
                "open": _to_float(ohlc.get("open")),
                "high": _to_float(ohlc.get("high")),
                "low": _to_float(ohlc.get("low")),
                "volume": _to_float(item.get("volume") if item.get("volume") is not None else ohlc.get("volume")),
                "quote_ts": _parse_quote_ts(item),
            }
        )
    return quotes


def _pct(numerator: int, denominator: int) -> float | None:
    if denominator <= 0:
        return None
    return round(numerator / denominator * 100.0, 4)


def _mean(total: float, count: int, places: int = 4) -> float | None:
    if count <= 0:
        return None
    return round(total / count, places)


def compute_intraday_breadth(
    quotes: Iterable[dict[str, Any]],
    *,
    near_high_min: float = 0.80,
    near_low_max: float = 0.20,
) -> dict[str, Any]:
    """Aggregate normalized quotes into one intraday breadth sample.

    Definitions (``intraday_v1.0``):

    * **Covered** — quote with ``last_price > 0`` and ``prev_close > 0``. Anything else is
      skipped (never fabricated).
    * **Advance / Decline / Unchanged** — ``last_price`` greater than / less than / equal to
      ``prev_close_price`` (the true previous close; ``ohlc.close`` is intraday LTP and is not
      used).
    * **Day range** — ``high > low > 0``. Flat quotes (``high <= low``, e.g. no trade or a
      locked circuit) count in advance/decline but are excluded from the range-position
      measures.
    * **Range position** — ``(last_price − day_low) / (day_high − day_low)`` clamped to 0..1.
      Near high: ``>= 0.80`` (top 20% of the day's range); near low: ``<= 0.20`` (bottom 20%);
      otherwise mid-range.
    * **Percentages** — ``pct_near_high`` / ``pct_near_low`` are over ranged stocks;
      ``pct_advancing`` and ``avg_change_pct`` are over covered stocks. A zero denominator
      yields ``None``.
    """
    covered = skipped = ranged = no_range = 0
    advances = declines = unchanged = 0
    near_high = near_low = mid_range = 0
    sum_range_pos = 0.0
    sum_change_pct = 0.0
    latest_ts: datetime | None = None

    for q in quotes:
        last = _to_float(q.get("last_price"))
        prev = _to_float(q.get("prev_close"))
        if last is None or prev is None or last <= 0 or prev <= 0:
            skipped += 1
            continue
        covered += 1
        sum_change_pct += (last / prev - 1.0) * 100.0
        if last > prev:
            advances += 1
        elif last < prev:
            declines += 1
        else:
            unchanged += 1

        high = _to_float(q.get("high"))
        low = _to_float(q.get("low"))
        if high is not None and low is not None and high > low and low > 0:
            ranged += 1
            pos = (last - low) / (high - low)
            pos = min(1.0, max(0.0, pos))
            sum_range_pos += pos
            if pos >= near_high_min:
                near_high += 1
            elif pos <= near_low_max:
                near_low += 1
            else:
                mid_range += 1
        else:
            no_range += 1

        ts = q.get("quote_ts")
        if isinstance(ts, datetime):
            aware = ts if ts.tzinfo is not None else ts.replace(tzinfo=timezone.utc)
            if latest_ts is None or aware > latest_ts:
                latest_ts = aware

    return {
        "covered_stocks": covered,
        "skipped_quotes": skipped,
        "ranged_stocks": ranged,
        "no_range_stocks": no_range,
        "advances": advances,
        "declines": declines,
        "unchanged": unchanged,
        "near_high": near_high,
        "near_low": near_low,
        "mid_range": mid_range,
        "pct_near_high": _pct(near_high, ranged),
        "pct_near_low": _pct(near_low, ranged),
        "pct_advancing": _pct(advances, covered),
        "avg_range_pos": _mean(sum_range_pos, ranged),
        "avg_change_pct": _mean(sum_change_pct, covered),
        "quote_ts": latest_ts,
    }


def _error_snippet(resp: Any) -> str:
    text = getattr(resp, "text", "") or ""
    return " ".join(str(text).split())[:160]


def fetch_upstox_quotes(
    cfg: IntradayConfig,
    instrument_keys: Sequence[str],
    *,
    token: str | None = None,
    session: requests.Session | None = None,
    sleep_fn: Callable[[float], None] = time.sleep,
    max_retries: int = 2,
) -> dict[str, Any]:
    """Fetch normalized quotes for ``instrument_keys`` in batches (default 500 keys/request).

    Raises :class:`UpstoxQuoteError` when the token is missing, a batch fails after retries, or a
    response is malformed. Returns ``{"quotes", "requested", "returned", "missing", "batches"}``;
    ``missing`` counts requested keys the broker did not return (never padded).
    """
    clean_token = (token if token is not None else os.getenv(TOKEN_ENV, "")).strip()
    if not clean_token:
        raise UpstoxQuoteError(f"{TOKEN_ENV} is not configured")

    keys = list(dict.fromkeys(str(k).strip() for k in instrument_keys if str(k).strip()))
    if not keys:
        return {"quotes": [], "requested": 0, "returned": 0, "missing": 0, "batches": 0}

    batch_size = max(1, int(cfg.quote_batch_size))
    headers = {"Authorization": f"Bearer {clean_token}", "Accept": "application/json"}
    own_session = session is None
    sess = session or requests.Session()
    quotes: list[dict[str, Any]] = []
    seen: set[str] = set()
    batches = 0
    try:
        for start in range(0, len(keys), batch_size):
            batch = keys[start : start + batch_size]
            resp: Any = None
            last_error = ""
            for attempt in range(max_retries + 1):
                try:
                    resp = sess.get(
                        cfg.quote_url,
                        params={"instrument_key": ",".join(batch)},
                        headers=headers,
                        timeout=cfg.quote_timeout_s,
                    )
                except requests.RequestException as exc:
                    last_error = f"{type(exc).__name__}: {exc}"
                    resp = None
                else:
                    status = int(resp.status_code)
                    if status == 200:
                        break
                    last_error = f"HTTP {status}: {_error_snippet(resp)}"
                    if status not in _RETRYABLE_STATUS:
                        break
                if attempt < max_retries:
                    sleep_fn(0.5 * (2**attempt))
            if resp is None or int(resp.status_code) != 200:
                if resp is not None and int(resp.status_code) in (401, 403):
                    raise UpstoxQuoteError(
                        f"Upstox rejected the request ({last_error}). "
                        f"Check that {TOKEN_ENV} is valid and not expired or revoked."
                    )
                raise UpstoxQuoteError(f"Upstox quote request failed: {last_error or 'no response'}")
            try:
                payload = resp.json()
            except ValueError as exc:
                raise UpstoxQuoteError(f"Upstox quote response is not JSON: {_error_snippet(resp)}") from exc
            parsed = parse_quotes(payload, expected_keys=set(batch))
            batches += 1
            for q in parsed:
                if q["instrument_key"] in seen:
                    continue
                seen.add(q["instrument_key"])
                quotes.append(q)
    finally:
        if own_session:
            try:
                sess.close()
            except Exception:  # pragma: no cover - defensive close
                pass

    return {
        "quotes": quotes,
        "requested": len(keys),
        "returned": len(quotes),
        "missing": len(keys) - len(quotes),
        "batches": batches,
    }
