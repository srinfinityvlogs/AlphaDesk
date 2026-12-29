"""External feeds used by the Phase 5 report engine.

Everything here is optional context layered onto stored DB facts:
  - Global indices / FX / commodities via ``yfinance`` (daily closes, not real-time).
  - RSS headline link-outs (title + link + source + date only; article text is never stored).
  - Yahoo preliminary index quotes for the 16:15 IST preliminary edition.
  - Optional Telegram delivery (guarded by TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID).

Every function degrades honestly: failures are returned in structured fields and never raised
as invented data.
"""

from __future__ import annotations

import html
import logging
import os
import re
import tempfile
import threading
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from email.utils import parsedate_to_datetime
from typing import Any, Callable

import requests

from alphadesk.calendar_seed import now_ist

logger = logging.getLogger(__name__)


# yfinance keeps a SQLite tz cache; concurrent downloads (global snapshot +
# prelim quotes run in parallel threads, each with threads=True internally)
# contend on it and intermittently fail tickers with
# "OperationalError('database is locked')" (observed for ^GDAXI in prod).
# Serialize download calls and point the tz cache at a per-process temp dir
# so a stale/locked cache in the home dir can never break a report.
_YF_LOCK = threading.Lock()
_YF_TZ_CACHE_SET = False


def _yf_download(yf: Any, symbols: list[str], **kwargs: Any) -> Any:
    global _YF_TZ_CACHE_SET
    with _YF_LOCK:
        if not _YF_TZ_CACHE_SET:
            try:
                yf.set_tz_cache_location(
                    tempfile.mkdtemp(prefix="alphadesk-yf-tz-")
                )
            except Exception:  # noqa: BLE001 - older yfinance: lock alone helps
                pass
            _YF_TZ_CACHE_SET = True
        return yf.download(symbols, **kwargs)


def _verify_bundle() -> str | bool:
    """Use certifi's CA bundle explicitly so ambient CURL_CA_BUNDLE overrides do not break feeds."""
    try:
        import certifi

        return certifi.where()
    except Exception:  # noqa: BLE001 - fall back to requests' default verification
        return True


VERIFY_TLS: str | bool = _verify_bundle()

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)

# 9 global indices + 6 commodities/FX as specified for the report "The world" section.
GLOBAL_INDICES: list[dict[str, str]] = [
    {"key": "SPX", "name": "S&P 500", "symbol": "^GSPC"},
    {"key": "IXIC", "name": "Nasdaq Composite", "symbol": "^IXIC"},
    {"key": "DJI", "name": "Dow Jones Industrial Average", "symbol": "^DJI"},
    {"key": "FTSE", "name": "FTSE 100", "symbol": "^FTSE"},
    {"key": "DAX", "name": "DAX", "symbol": "^GDAXI"},
    {"key": "CAC", "name": "CAC 40", "symbol": "^FCHI"},
    {"key": "N225", "name": "Nikkei 225", "symbol": "^N225"},
    {"key": "HSI", "name": "Hang Seng", "symbol": "^HSI"},
    {"key": "KS11", "name": "KOSPI", "symbol": "^KS11"},
]

GLOBAL_COMMODITIES_FX: list[dict[str, str]] = [
    {"key": "USDINR", "name": "USD/INR", "symbol": "INR=X"},
    {"key": "DXY", "name": "US Dollar Index", "symbol": "DX-Y.NYB"},
    {"key": "GOLD", "name": "Gold (US$/oz)", "symbol": "GC=F"},
    {"key": "SILVER", "name": "Silver (US$/oz)", "symbol": "SI=F"},
    {"key": "WTI", "name": "WTI Crude (US$/bbl)", "symbol": "CL=F"},
    {"key": "BRENT", "name": "Brent Crude (US$/bbl)", "symbol": "BZ=F"},
]

# Preliminary index quotes (Yahoo) tried only for the 16:15 IST preliminary edition when
# official NSE EOD rows for the session are not yet stored.
PRELIM_YAHOO_SYMBOLS: list[dict[str, str]] = [
    {"key": "NIFTY_50", "name": "Nifty 50", "symbol": "^NSEI"},
    {"key": "NIFTY_BANK", "name": "Nifty Bank", "symbol": "^NSEBANK"},
    {"key": "INDIA_VIX", "name": "India VIX", "symbol": "^INDIAVIX"},
    {"key": "NIFTY_500", "name": "Nifty 500", "symbol": "^CRSLDX"},
]

# RSS feeds (all verified HTTP 200 at build time). Headlines link out only.
RSS_FEEDS: list[dict[str, str]] = [
    {
        "id": "rbi_press",
        "name": "RBI Press Releases",
        "kind": "official",
        "section": "economy_policy",
        "url": "https://www.rbi.org.in/pressreleases_rss.xml",
    },
    {
        "id": "sebi",
        "name": "SEBI",
        "kind": "official",
        "section": "economy_policy",
        "url": "https://www.sebi.gov.in/sebirss.xml",
    },
    {
        "id": "bs_markets",
        "name": "Business Standard — Markets",
        "kind": "media",
        "section": "markets",
        "url": "https://www.business-standard.com/rss/markets-106.rss",
    },
    {
        "id": "mint_markets",
        "name": "Mint — Markets",
        "kind": "media",
        "section": "markets",
        "url": "https://www.livemint.com/rss/markets",
    },
    {
        "id": "bs_companies",
        "name": "Business Standard — Companies",
        "kind": "media",
        "section": "companies",
        "url": "https://www.business-standard.com/rss/companies-101.rss",
    },
    {
        "id": "mint_companies",
        "name": "Mint — Companies",
        "kind": "media",
        "section": "companies",
        "url": "https://www.livemint.com/rss/companies",
    },
    {
        "id": "bs_economy",
        "name": "Business Standard — Economy",
        "kind": "media",
        "section": "economy_policy",
        "url": "https://www.business-standard.com/rss/economy-102.rss",
    },
    {
        "id": "mint_economy",
        "name": "Mint — Economy",
        "kind": "media",
        "section": "economy_policy",
        "url": "https://www.livemint.com/rss/economy",
    },
    {
        "id": "cnbc_world",
        "name": "CNBC — World Markets",
        "kind": "media",
        "section": "world",
        "url": "https://www.cnbc.com/id/10000664/device/rss/rss.html",
    },
]

_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")


def _clean_text(raw: str | None) -> str:
    if not raw:
        return ""
    text = html.unescape(_TAG_RE.sub(" ", raw))
    return _WS_RE.sub(" ", text).strip()


def _pct_change(close: float, prev_close: float | None) -> float | None:
    if prev_close is None or prev_close == 0:
        return None
    return round((close / prev_close - 1.0) * 100.0, 2)


def _rows_from_yf_frame(df: Any, symbol: str) -> list[tuple[str, float, float | None]]:
    """Extract (iso_date, close, prev_close) rows for one ticker from a yfinance frame."""
    if df is None:
        return []
    try:
        if symbol in getattr(df, "columns", []):
            sub = df[symbol]
        else:
            levels = df.columns.get_level_values(0) if hasattr(df.columns, "get_level_values") else []
            if symbol not in list(levels):
                return []
            sub = df[symbol]
        closes = sub["Close"].dropna()
        rows: list[tuple[str, float, float | None]] = []
        prev: float | None = None
        for idx, val in closes.items():
            close = float(val)
            rows.append((idx.date().isoformat(), close, prev))
            prev = close
        return rows
    except Exception:  # noqa: BLE001 - malformed third-party frame
        return []


def fetch_global_snapshot(now: datetime | None = None) -> dict[str, Any]:
    """Fetch daily global index / FX / commodity closes via yfinance. Never raises."""
    now = now or now_ist()
    base: dict[str, Any] = {
        "fetched_at": now.isoformat(),
        "source": "Yahoo Finance (yfinance)",
        "status": "failed",
        "indices": [],
        "commodities_fx": [],
        "failed": [],
    }
    all_items = [(item, "indices") for item in GLOBAL_INDICES] + [
        (item, "commodities_fx") for item in GLOBAL_COMMODITIES_FX
    ]
    symbols = [item["symbol"] for item, _group in all_items]
    try:
        import yfinance as yf

        df = _yf_download(
            yf,
            symbols,
            period="10d",
            interval="1d",
            progress=False,
            auto_adjust=False,
            group_by="ticker",
            threads=True,
        )
    except Exception as exc:  # noqa: BLE001 - network / parser failures degrade honestly
        base["error"] = f"{type(exc).__name__}: {str(exc)[:240]}"
        base["failed"] = [{"symbol": s, "reason": "download failed"} for s in symbols]
        return base

    for item, group in all_items:
        rows = _rows_from_yf_frame(df, item["symbol"])
        if not rows:
            base["failed"].append({"symbol": item["symbol"], "name": item["name"], "reason": "no rows returned"})
            continue
        as_of, close, prev = rows[-1]
        base[group].append(
            {
                "key": item["key"],
                "name": item["name"],
                "symbol": item["symbol"],
                "close": round(close, 4),
                "prev_close": round(prev, 4) if prev is not None else None,
                "pct_change": _pct_change(close, prev),
                "as_of": as_of,
            }
        )
    got = len(base["indices"]) + len(base["commodities_fx"])
    if got == len(all_items):
        base["status"] = "ok"
    elif got > 0:
        base["status"] = "partial"
    return base


def fetch_prelim_index_quotes(
    report_date: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Fetch Yahoo daily closes for Indian benchmarks for the 16:15 IST preliminary report.

    Only quotes whose Yahoo row is dated exactly ``report_date`` are returned, so a stale
    prior-session row is never passed off as today's preliminary close.
    """
    now = now or now_ist()
    out: dict[str, Any] = {
        "fetched_at": now.isoformat(),
        "source": "Yahoo Finance (yfinance) — preliminary",
        "report_date": report_date,
        "quotes": {},
        "failed": [],
    }
    symbols = [item["symbol"] for item in PRELIM_YAHOO_SYMBOLS]
    try:
        import yfinance as yf

        df = _yf_download(
            yf,
            symbols,
            period="5d",
            interval="1d",
            progress=False,
            auto_adjust=False,
            group_by="ticker",
            threads=True,
        )
    except Exception as exc:  # noqa: BLE001
        out["error"] = f"{type(exc).__name__}: {str(exc)[:200]}"
        out["failed"] = [{"symbol": s, "reason": "download failed"} for s in symbols]
        return out

    for item in PRELIM_YAHOO_SYMBOLS:
        rows = _rows_from_yf_frame(df, item["symbol"])
        if not rows:
            out["failed"].append({"symbol": item["symbol"], "name": item["name"], "reason": "no rows returned"})
            continue
        as_of, close, prev = rows[-1]
        if as_of != report_date:
            out["failed"].append(
                {"symbol": item["symbol"], "name": item["name"], "reason": f"latest Yahoo row is {as_of}, not {report_date}"}
            )
            continue
        out["quotes"][item["key"]] = {
            "key": item["key"],
            "name": item["name"],
            "symbol": item["symbol"],
            "as_of": as_of,
            "close": round(close, 4),
            "prev_close": round(prev, 4) if prev is not None else None,
            "pct_change": _pct_change(close, prev),
        }
    return out


def _parse_feed_date(raw: str) -> str | None:
    """Parse RFC-822 (RSS) or ISO-8601 (Atom) dates into an IST ISO timestamp."""
    raw = (raw or "").strip()
    if not raw:
        return None
    from datetime import datetime, timezone
    from zoneinfo import ZoneInfo

    dt = None
    try:
        dt = parsedate_to_datetime(raw)
    except (TypeError, ValueError, IndexError):
        dt = None
    if dt is None:
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            dt = None
    if dt is None:
        return raw[:60]
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    try:
        return dt.astimezone(ZoneInfo("Asia/Kolkata")).isoformat()
    except Exception:  # noqa: BLE001
        return raw[:60]


def parse_rss_bytes(content: bytes, feed: dict[str, str], max_items: int = 8) -> list[dict[str, Any]]:
    """Parse RSS 2.0 (and simple Atom) bytes into headline link-out records."""
    try:
        root = ET.fromstring(content)
    except ET.ParseError:
        text = content.decode("utf-8", errors="replace")
        root = ET.fromstring(text)

    items: list[dict[str, Any]] = []

    def _first_text(node: ET.Element, *tags: str) -> str:
        for tag in tags:
            el = node.find(tag)
            if el is not None:
                # itertext() keeps text inside child markup (e.g. "<b>economy</b> wrap").
                txt = "".join(el.itertext()).strip()
                if txt:
                    return txt
        return ""

    entries: list[ET.Element] = root.findall(".//item")
    is_atom = False
    if not entries:
        ns = "{http://www.w3.org/2005/Atom}"
        entries = root.findall(f".//{ns}entry")
        is_atom = True

    seen: set[str] = set()
    for node in entries:
        if len(items) >= max_items:
            break
        if is_atom:
            ns = "{http://www.w3.org/2005/Atom}"
            title = _clean_text(_first_text(node, f"{ns}title", "title"))
            link_el = node.find(f"{ns}link")
            link = (link_el.get("href") if link_el is not None else "") or ""
            raw_date = _first_text(node, f"{ns}updated", f"{ns}published", "updated", "published")
        else:
            title = _clean_text(_first_text(node, "title"))
            link = _first_text(node, "link")
            raw_date = _first_text(node, "pubDate", "published", "updated")
        link = link.strip()
        if not title or not link.startswith(("http://", "https://")):
            continue
        dedupe_key = title.lower()
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        published_at: str | None = None
        if raw_date:
            published_at = _parse_feed_date(raw_date)
        items.append(
            {
                "feed_id": feed["id"],
                "source": feed["name"],
                "kind": feed["kind"],
                "section": feed["section"],
                "title": title[:240],
                "url": link[:500],
                "published_at": published_at,
            }
        )
    return items


def fetch_rss_items(
    now: datetime | None = None,
    max_items_per_feed: int = 8,
    *,
    timeout_s: float = 10.0,
    feeds: list[dict[str, str]] | None = None,
    http_get: Callable[..., Any] | None = None,
) -> dict[str, Any]:
    """Fetch all configured RSS feeds concurrently. Never raises; failed feeds are recorded.

    Each feed is fetched in its own thread (capped at 6 workers for politeness, replacing the
    old sequential 0.12s stagger) with the same per-feed timeout and failure isolation as
    before. Results are collected in the original feed order, so ``items``, ``feeds`` and
    ``failed`` ordering is identical to the sequential implementation. ``requests.get`` is
    safe to call from multiple threads (it builds a fresh session per call); no shared
    session or DB state is touched here.
    """
    now = now or now_ist()
    feeds = feeds if feeds is not None else RSS_FEEDS
    get = http_get or requests.get
    headers = {"User-Agent": USER_AGENT, "Accept": "application/rss+xml, application/xml, text/xml, */*"}

    def _fetch_one(
        feed: dict[str, str],
    ) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
        rec: dict[str, Any] = {
            "id": feed["id"],
            "name": feed["name"],
            "kind": feed["kind"],
            "section": feed["section"],
            "url": feed["url"],
            "status": "ok",
            "count": 0,
            "error": None,
        }
        try:
            kwargs: dict[str, Any] = {"headers": dict(headers), "timeout": timeout_s}
            if get is requests.get:
                kwargs["verify"] = VERIFY_TLS
            try:
                resp = get(feed["url"], **kwargs)
            except TypeError:
                # Custom test doubles may not accept ``verify``.
                kwargs.pop("verify", None)
                resp = get(feed["url"], **kwargs)
            if getattr(resp, "status_code", 0) != 200:
                raise RuntimeError(f"HTTP {getattr(resp, 'status_code', '?')}")
            parsed = parse_rss_bytes(resp.content, feed, max_items=max_items_per_feed)
            rec["count"] = len(parsed)
            if not parsed:
                rec["status"] = "failed"
                rec["error"] = "no RSS items parsed"
                return rec, parsed, {"id": feed["id"], "name": feed["name"], "error": rec["error"]}
            return rec, parsed, None
        except Exception as exc:  # noqa: BLE001 - network failures are reported, not raised
            rec["status"] = "failed"
            rec["error"] = f"{type(exc).__name__}: {str(exc)[:180]}"
            return rec, [], {"id": feed["id"], "name": feed["name"], "error": rec["error"]}

    items: list[dict[str, Any]] = []
    feed_status: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    if feeds:
        with ThreadPoolExecutor(max_workers=min(6, len(feeds))) as pool:
            futures = [pool.submit(_fetch_one, feed) for feed in feeds]
            # Collect in submission (original feed) order, not completion order.
            for future in futures:
                rec, parsed, failure = future.result()
                items.extend(parsed)
                if failure is not None:
                    failed.append(failure)
                feed_status.append(rec)
    return {
        "fetched_at": now.isoformat(),
        "source": "RSS feeds (headlines link out only)",
        "items": items,
        "feeds": feed_status,
        "failed": failed,
    }


def send_telegram_message(
    text: str,
    *,
    token: str | None = None,
    chat_id: str | None = None,
    timeout_s: float = 10.0,
) -> dict[str, Any]:
    """Send an optional Telegram message. Returns a structured result; never raises."""
    token = (token if token is not None else os.getenv("TELEGRAM_BOT_TOKEN", "")).strip()
    chat_id = (chat_id if chat_id is not None else os.getenv("TELEGRAM_CHAT_ID", "")).strip()
    if not token or not chat_id:
        return {"sent": False, "skipped": True, "reason": "TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not configured"}
    try:
        resp = requests.post(
            f"https://api.telegram.org/bot{token}/sendMessage",
            json={"chat_id": chat_id, "text": text[:4096], "disable_web_page_preview": True},
            timeout=timeout_s,
            verify=VERIFY_TLS,
        )
        ok = resp.status_code == 200 and bool(resp.json().get("ok"))
        return {
            "sent": ok,
            "status_code": resp.status_code,
            "error": None if ok else resp.text[:200],
        }
    except Exception as exc:  # noqa: BLE001
        return {"sent": False, "error": f"{type(exc).__name__}: {str(exc)[:200]}"}
