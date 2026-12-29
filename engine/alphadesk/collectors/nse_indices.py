"""NSE index collectors.

Two official sources are used:
1. NSE daily all-indices snapshot (`ind_close_all_DDMMYYYY.csv`): latest session plus, via
   the nsearchives archive, older dated files. Includes close, P/E, P/B and dividend yield
   for ~146 indices. The latest session enriches ``index_daily``; weekly samples from the
   archive are stored in ``index_valuation_history`` for the 7-year P/E band.
2. Nifty Indices historical portal (`BackPage/getHistoricaldatatabletoString`): official
   OHLC history for broad, sectoral and benchmark indices. Used to backfill index_daily
   for the 18-month warm-up window. It does not provide P/E, P/B or yield.
"""

from __future__ import annotations

import csv
import io
import json
import logging
import re
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import requests
from sqlalchemy import func, select
from sqlalchemy.engine import Connection

from alphadesk.collectors.http_client import PoliteHttpClient, SourceBlockedError, SourceNotFoundError
from alphadesk.db import upsert_rows
from alphadesk.models import IndexDaily, IndexMaster, IndexValuationHistory

logger = logging.getLogger(__name__)

PRIMARY_BENCHMARKS = {
    "Nifty 50",
    "Nifty 500",
    "Nifty Midcap 150",
    "Nifty Smallcap 250",
    "Nifty Bank",
}

# Canonical NSE snapshot names -> name accepted by niftyindices.com API
NIFTY_HISTORY_NAME_OVERRIDES: dict[str, str] = {
    "Nifty Healthcare Index": "Nifty Healthcare",
}

# Core indices backfilled via Nifty Indices historical API (33 indices: broad + sectoral)
NIFTY_HISTORY_BACKFILL_NAMES: tuple[str, ...] = (
    # Benchmarks tracked on the Phase 1 dashboard + regime checklist
    "Nifty 50",
    "Nifty 500",
    "Nifty Midcap 150",
    "Nifty Smallcap 250",
    "Nifty Bank",
    # Broad market
    "Nifty Next 50",
    "Nifty 100",
    "Nifty 200",
    "Nifty Midcap 50",
    "Nifty Midcap 100",
    "Nifty Smallcap 50",
    "Nifty Smallcap 100",
    "Nifty Microcap 250",
    "Nifty Total Market",
    "Nifty MidSmallcap 400",
    "India VIX",
    # Sectoral (matches category=SECTORAL from NSE ind_close_all)
    "Nifty Auto",
    "Nifty Financial Services",
    "Nifty FMCG",
    "Nifty IT",
    "Nifty Media",
    "Nifty Metal",
    "Nifty Pharma",
    "Nifty PSU Bank",
    "Nifty Realty",
    "Nifty Private Bank",
    "Nifty Oil & Gas",
    "Nifty Financial Services 25/50",
    "Nifty Healthcare Index",
    "Nifty Financial Services Ex-Bank",
    "Nifty Consumer Durables",
    "Nifty Chemicals",
    "Nifty Cement",
)

NIFTY_HISTORY_URL = "https://www.niftyindices.com/BackPage/getHistoricaldatatabletoString"

SECTORAL_KEYWORDS = (
    "Auto", "Bank", "Chemicals", "Consumer Durables", "Financial Services",
    "FMCG", "Healthcare", "IT", "Media", "Metal", "Oil & Gas", "Pharma",
    "Private Bank", "PSU Bank", "Realty", "Cement",
)

STRATEGY_KEYWORDS = (
    "Alpha", "Beta", "Dividend", "Equal Weight", "Growth", "Low Volatility",
    "Momentum", "Quality", "Value", "High Beta", "Top ",
)

BROAD_NAMES = {
    n.lower()
    for n in (
        "Nifty 50", "Nifty 500", "Nifty Midcap 150", "Nifty Smallcap 250",
        "Nifty Next 50", "Nifty 100", "Nifty 200", "Nifty Midcap 50",
        "Nifty Midcap 100", "Nifty Smallcap 50", "Nifty Smallcap 100",
        "Nifty Microcap 250", "Nifty Total Market", "Nifty MidSmallcap 400",
        "Nifty LargeMidcap 250", "India VIX",
    )
}


def index_close_url(target: date) -> str:
    return (
        "https://nsearchives.nseindia.com/content/indices/"
        f"ind_close_all_{target.strftime('%d%m%Y')}.csv"
    )


def _slug(name: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "_", name.upper()).strip("_")[:80]


def _to_float(val: str | None) -> float | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s or s in ("-", "NA", "N/A", ""):
        return None
    try:
        return float(s.replace(",", ""))
    except ValueError:
        return None


def _to_int(val: str | None) -> int | None:
    f = _to_float(val)
    return int(round(f)) if f is not None else None


def classify_index_category(name: str) -> str:
    n = name.strip()
    nl = n.lower()
    if nl in BROAD_NAMES:
        return "BROAD"
    if any(kw.lower() in nl for kw in STRATEGY_KEYWORDS):
        return "STRATEGY"
    if any(nl == f"nifty {kw.lower()}" or nl.startswith(f"nifty {kw.lower()} ") for kw in SECTORAL_KEYWORDS):
        return "SECTORAL"
    if nl.startswith("nifty india ") or (
        nl.startswith("nifty ")
        and any(
            t in n
            for t in (
                "Energy", "Infra", "Defence", "Digital", "Consumption", "Housing",
                "Commodities", "MNC", "PSE", "CPSE", "Manufacturing", "EV",
                "Tourism", "Capital Markets", "Mobility", "Core",
            )
        )
    ):
        return "THEMATIC"
    return "OTHER"


def parse_index_close_csv(raw_bytes: bytes) -> list[dict[str, Any]]:
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    rows: list[dict[str, Any]] = []
    for rec in reader:
        norm = {k.strip(): (v.strip() if v is not None else "") for k, v in rec.items() if k}
        name = norm.get("Index Name", "")
        close = _to_float(norm.get("Closing Index Value"))
        if not name or close is None:
            continue
        rows.append(
            {
                "name": name,
                "symbol": _slug(name),
                "open": _to_float(norm.get("Open Index Value")),
                "high": _to_float(norm.get("High Index Value")),
                "low": _to_float(norm.get("Low Index Value")),
                "close": close,
                "points_change": _to_float(norm.get("Points Change")),
                "pct_change": _to_float(norm.get("Change(%)")),
                "volume": _to_int(norm.get("Volume")),
                "turnover_cr": _to_float(norm.get("Turnover (Rs. Cr.)")),
                "pe_ratio": _to_float(norm.get("P/E")),
                "pb_ratio": _to_float(norm.get("P/B")),
                "div_yield": _to_float(norm.get("Div Yield")),
            }
        )
    return rows


def sync_daily_indices(
    conn: Connection,
    client: PoliteHttpClient,
    target: date,
    source_id: int | None,
) -> tuple[int, int]:
    """Download and upsert the NSE all-indices snapshot for a single (recent) session."""
    raw, _ = client.fetch_cached(
        index_close_url(target),
        f"indices/{target.year}/{target.strftime('%Y-%m-%d')}.csv",
    )
    parsed = parse_index_close_csv(raw)
    if not parsed:
        return 0, 0

    existing = {r.symbol: r.index_id for r in conn.execute(select(IndexMaster.index_id, IndexMaster.symbol)).all()}
    new_indices = [
        {
            "symbol": r["symbol"],
            "name": r["name"],
            "category": classify_index_category(r["name"]),
            "is_primary_benchmark": r["name"] in PRIMARY_BENCHMARKS,
        }
        for r in parsed
        if r["symbol"] not in existing
    ]
    if new_indices:
        upsert_rows(conn, IndexMaster.__table__, new_indices, conflict_cols=["symbol"])
        existing = {r.symbol: r.index_id for r in conn.execute(select(IndexMaster.index_id, IndexMaster.symbol)).all()}

    daily_rows: list[dict[str, Any]] = []
    seen_ids: set[int] = set()
    for r in parsed:
        idx_id = existing.get(r["symbol"])
        if idx_id is None or idx_id in seen_ids:
            continue
        seen_ids.add(idx_id)
        daily_rows.append(
            {
                "index_id": idx_id,
                "trade_date": target,
                "open": r["open"],
                "high": r["high"],
                "low": r["low"],
                "close": r["close"],
                "points_change": r["points_change"],
                "pct_change": r["pct_change"],
                "volume": r["volume"],
                "turnover_cr": r["turnover_cr"],
                "pe_ratio": r["pe_ratio"],
                "pb_ratio": r["pb_ratio"],
                "div_yield": r["div_yield"],
                "source_id": source_id,
            }
        )

    upserted = upsert_rows(
        conn,
        IndexDaily.__table__,
        daily_rows,
        conflict_cols=["index_id", "trade_date"],
    )
    return len(parsed), upserted


def weekly_sample_dates(start: date, end: date) -> list[date]:
    """Return one target date per ISO week (Friday, capped at ``end``) between start and end.

    Holidays return 404 on the archive; the caller walks back up to a few weekdays to find
    the last trading session of that week.
    """
    if end < start:
        return []
    cur = start
    # First Friday on or after start (weekday(): Mon=0 … Fri=4)
    cur += timedelta(days=(4 - cur.weekday()) % 7)
    out: list[date] = []
    while cur <= end:
        out.append(cur)
        cur += timedelta(days=7)
    return out


def backfill_index_valuations(
    conn: Connection,
    client: PoliteHttpClient,
    start: date,
    end: date,
    source_id: int | None,
) -> dict[str, Any]:
    """Download weekly NSE ``ind_close_all`` archive files into ``index_valuation_history``.

    Only indices already tracked in ``indices`` are stored. A missing Friday (holiday or no
    archive) walks back up to a few weekdays to the last available session of that week.
    """
    existing = {
        r.symbol: r.index_id
        for r in conn.execute(select(IndexMaster.index_id, IndexMaster.symbol)).all()
    }
    targets = weekly_sample_dates(start, end)
    days_ok = 0
    days_missing: list[str] = []
    rows_in = 0
    rows_upserted = 0
    used_dates: set[date] = set()

    for target in targets:
        raw: bytes | None = None
        actual: date | None = None
        # Friday first, then walk back over the week (Sat/Sun skipped by looking at weekdays)
        probe = target
        tries = 0
        while tries < 5 and probe >= start:
            if probe.weekday() < 5:
                try:
                    raw, _ = client.fetch_cached(
                        index_close_url(probe),
                        f"indices/archive/{probe.strftime('%Y-%m-%d')}.csv",
                    )
                    actual = probe
                    break
                except SourceNotFoundError:
                    probe -= timedelta(days=1)
                    tries += 1
                    continue
                except Exception as exc:  # noqa: BLE001 - record and continue with later weeks
                    logger.warning("Index valuation archive failed for %s: %s", probe, exc)
                    probe -= timedelta(days=1)
                    tries += 1
                    continue
            probe -= timedelta(days=1)
        if raw is None or actual is None:
            days_missing.append(target.isoformat())
            continue
        parsed = parse_index_close_csv(raw)
        day_rows: list[dict[str, Any]] = []
        seen: set[int] = set()
        for r in parsed:
            idx_id = existing.get(r["symbol"])
            if idx_id is None or idx_id in seen:
                continue
            seen.add(idx_id)
            day_rows.append(
                {
                    "index_id": idx_id,
                    "trade_date": actual,
                    "close": r["close"],
                    "pct_change": r["pct_change"],
                    "pe_ratio": r["pe_ratio"],
                    "pb_ratio": r["pb_ratio"],
                    "div_yield": r["div_yield"],
                    "source_id": source_id,
                }
            )
        if not day_rows:
            days_missing.append(target.isoformat())
            continue
        rows_in += len(day_rows)
        rows_upserted += upsert_rows(
            conn,
            IndexValuationHistory.__table__,
            day_rows,
            conflict_cols=["index_id", "trade_date"],
        )
        used_dates.add(actual)
        days_ok += 1

    hist_min, hist_max = conn.execute(
        select(func.min(IndexValuationHistory.trade_date), func.max(IndexValuationHistory.trade_date))
    ).one()
    return {
        "weeks_requested": len(targets),
        "weeks_ok": days_ok,
        "weeks_missing": days_missing,
        "rows_in": rows_in,
        "rows_upserted": rows_upserted,
        "history_start": hist_min.isoformat() if hist_min else None,
        "history_end": hist_max.isoformat() if hist_max else None,
        "sample_dates": len(used_dates),
    }


# ---------------------------------------------------------------------------
# Nifty Indices historical API (official OHLC history for core indices)
# ---------------------------------------------------------------------------


def parse_nifty_history_json(raw_bytes: bytes) -> list[dict[str, Any]]:
    """Parse Nifty Indices `getHistoricaldatatabletoString` response into OHLC rows."""
    try:
        payload = json.loads(raw_bytes.decode("utf-8-sig", errors="replace"))
    except (ValueError, AttributeError):
        return []
    if not isinstance(payload, list):
        return []

    by_date: dict[date, dict[str, Any]] = {}
    for rec in payload:
        if not isinstance(rec, dict):
            continue
        raw_dt = str(rec.get("HistoricalDate", "")).strip()
        if not raw_dt:
            continue
        dt: date | None = None
        for fmt in ("%d %b %Y", "%d-%b-%Y", "%Y-%m-%d"):
            try:
                dt = datetime.strptime(raw_dt, fmt).date()
                break
            except ValueError:
                continue
        if dt is None:
            continue
        close = _to_float(rec.get("CLOSE"))
        if close is None or close <= 0:
            continue
        by_date[dt] = {
            "trade_date": dt,
            "open": _to_float(rec.get("OPEN")),
            "high": _to_float(rec.get("HIGH")),
            "low": _to_float(rec.get("LOW")),
            "close": close,
        }
    return [by_date[d] for d in sorted(by_date)]


def _fetch_nifty_history_json(
    canonical_name: str,
    start: date,
    end: date,
    raw_dir: Path,
    timeout_s: int = 45,
) -> tuple[bytes, bool]:
    api_name = NIFTY_HISTORY_NAME_OVERRIDES.get(canonical_name, canonical_name)
    cache_path = raw_dir / "indices_history" / f"{start.isoformat()}_{end.isoformat()}" / f"{_slug(canonical_name)}.json"
    if cache_path.exists() and cache_path.stat().st_size > 0:
        return cache_path.read_bytes(), True

    body = json.dumps(
        {
            "cinfo": json.dumps(
                {
                    "name": api_name,
                    "startDate": start.strftime("%m/%d/%Y"),
                    "endDate": end.strftime("%m/%d/%Y"),
                    "indexName": api_name,
                }
            )
        }
    ).encode("utf-8")
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Content-Type": "application/json; charset=UTF-8",
        "Referer": "https://www.niftyindices.com/reports/historical-data",
        "Origin": "https://www.niftyindices.com",
        "Accept": "*/*",
    }
    last_err: Exception | None = None
    for attempt in range(3):
        try:
            resp = requests.post(NIFTY_HISTORY_URL, data=body, headers=headers, timeout=timeout_s)
            if resp.status_code == 200:
                raw = resp.content
                if not raw.lstrip().startswith(b"["):
                    raise RuntimeError(f"Non-JSON response for {api_name}: {raw[:80]!r}")
                cache_path.parent.mkdir(parents=True, exist_ok=True)
                cache_path.write_bytes(raw)
                time.sleep(0.35)
                return raw, False
            if resp.status_code == 404:
                raise SourceNotFoundError(f"HTTP 404 for Nifty Indices history: {api_name}")
            if resp.status_code in (403, 429):
                raise SourceBlockedError(f"HTTP {resp.status_code} for Nifty Indices history: {api_name}")
            last_err = RuntimeError(f"HTTP {resp.status_code} for Nifty Indices history: {api_name}")
        except (SourceNotFoundError, SourceBlockedError):
            raise
        except requests.RequestException as exc:
            last_err = exc
        if attempt < 2:
            time.sleep(2.0 * (attempt + 1))
    raise RuntimeError(f"Nifty Indices history failed for {api_name}: {last_err}")


def sync_index_history(
    conn: Connection,
    raw_dir: Path,
    start: date,
    end: date,
    source_id: int | None,
    names: tuple[str, ...] | list[str] = NIFTY_HISTORY_BACKFILL_NAMES,
) -> dict[str, Any]:
    """Backfill official OHLC history for core indices without overwriting NSE snapshot rows."""
    rows_parsed = 0
    rows_inserted = 0
    ok_indices: list[str] = []
    failed_indices: dict[str, str] = {}

    for canonical_name in names:
        symbol = _slug(canonical_name)
        try:
            raw, _cached = _fetch_nifty_history_json(canonical_name, start, end, raw_dir)
            parsed = parse_nifty_history_json(raw)
        except Exception as exc:  # noqa: BLE001 - record per-index failure and continue
            failed_indices[canonical_name] = str(exc)[:180]
            logger.warning("Nifty history failed for %s: %s", canonical_name, exc)
            continue
        if not parsed:
            failed_indices[canonical_name] = "No rows returned"
            continue

        idx_id = conn.execute(
            select(IndexMaster.index_id).where(IndexMaster.symbol == symbol)
        ).scalar_one_or_none()
        if idx_id is None:
            upsert_rows(
                conn,
                IndexMaster.__table__,
                [
                    {
                        "symbol": symbol,
                        "name": canonical_name,
                        "category": classify_index_category(canonical_name),
                        "is_primary_benchmark": canonical_name in PRIMARY_BENCHMARKS,
                    }
                ],
                conflict_cols=["symbol"],
            )
            idx_id = conn.execute(
                select(IndexMaster.index_id).where(IndexMaster.symbol == symbol)
            ).scalar_one()

        existing_dates = {
            r.trade_date
            for r in conn.execute(
                select(IndexDaily.trade_date).where(
                    IndexDaily.index_id == idx_id,
                    IndexDaily.trade_date >= start,
                    IndexDaily.trade_date <= end,
                )
            ).all()
        }

        to_insert: list[dict[str, Any]] = []
        prev_close: float | None = None
        for r in parsed:
            td = r["trade_date"]
            pts: float | None = None
            pct: float | None = None
            if prev_close is not None and prev_close > 0:
                pts = round(r["close"] - prev_close, 4)
                pct = round((r["close"] / prev_close - 1.0) * 100.0, 4)
            prev_close = r["close"]
            if td in existing_dates:
                continue
            to_insert.append(
                {
                    "index_id": idx_id,
                    "trade_date": td,
                    "open": r["open"],
                    "high": r["high"],
                    "low": r["low"],
                    "close": r["close"],
                    "points_change": pts,
                    "pct_change": pct,
                    "volume": None,
                    "turnover_cr": None,
                    "pe_ratio": None,
                    "pb_ratio": None,
                    "div_yield": None,
                    "source_id": source_id,
                }
            )
        rows_parsed += len(parsed)
        if to_insert:
            rows_inserted += upsert_rows(
                conn,
                IndexDaily.__table__,
                to_insert,
                conflict_cols=["index_id", "trade_date"],
                update_cols=["open", "high", "low", "close", "points_change", "pct_change"],
            )
        ok_indices.append(canonical_name)

    return {
        "rows_in": rows_parsed,
        "rows_upserted": rows_inserted,
        "indices_ok": ok_indices,
        "indices_failed": failed_indices,
    }
