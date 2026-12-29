"""Collect NSE bulk/block deal disclosures.

Sources (verified live from the build VM on 2026-12-30):
- Historical range CSV: ``/api/historicalOR/bulk-block-short-deals``
  ``?optionType=bulk_deals|block_deals&from=DD-MM-YYYY&to=DD-MM-YYYY&csv=true``
  (the JSON variant caps at ~70 rows; csv=true returns the full range).
  Needs a cookie warm-up on the report page, like other NSE APIs.
- Latest-day archive CSVs (no cookies): ``nsearchives.../equities/bulk.csv``
  and ``block.csv`` — used as a fail-soft fallback when the API is blocked.

CSV columns: Date, Symbol, Security Name, Client Name, Buy/Sell,
Quantity Traded, Trade Price / Wght. Avg. Price[, Remarks]. The historical
CSV quotes every field, pads header names with spaces, and formats quantity
with Indian digit grouping; the archive CSV is plain. ``NO RECORDS`` rows
mark an empty day.
"""

from __future__ import annotations

import csv
import io
import logging
from datetime import date, datetime
from typing import Any

from alphadesk.collectors.http_client import PoliteHttpClient, SourceBlockedError
from alphadesk.config import FlowConfig

logger = logging.getLogger(__name__)

DEAL_TYPES = ("BULK", "BLOCK")
_OPTION_TYPE = {"BULK": "bulk_deals", "BLOCK": "block_deals"}


class DealParseError(ValueError):
    """Raised when a deals payload cannot be parsed as CSV disclosures."""


def _parse_date(raw: str) -> date | None:
    s = (raw or "").strip().strip('"').strip()
    for fmt in ("%d-%b-%Y", "%d-%B-%Y", "%d-%m-%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(s.title() if "%b" in fmt else s, fmt).date()
        except ValueError:
            continue
    return None


def _parse_number(raw: str) -> float | None:
    s = (raw or "").strip().strip('"').replace(",", "").strip()
    if not s or s in ("-", "--"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_deals_csv(raw: bytes, deal_type: str) -> list[dict[str, Any]]:
    """Parse a bulk/block deals CSV payload into normalized records."""
    dtype = deal_type.upper()
    if dtype not in DEAL_TYPES:
        raise DealParseError(f"Unknown deal type {deal_type!r}")
    text = raw.decode("utf-8-sig", errors="replace")
    if "<html" in text[:200].lower():
        raise DealParseError("NSE deals response is HTML, not CSV (likely blocked)")
    reader = csv.reader(io.StringIO(text))
    rows = [r for r in reader if any((c or "").strip() for c in r)]
    if not rows:
        return []
    header = [c.strip().strip('"').strip().lower() for c in rows[0]]
    if not header or header[0] != "date":
        raise DealParseError(f"Unexpected deals CSV header: {rows[0][:4]!r}")

    out: list[dict[str, Any]] = []
    for rec in rows[1:]:
        cells = [(c or "").strip() for c in rec]
        if len(cells) < 7 or cells[1].upper() == "NO RECORDS" or cells[0].upper() == "NO RECORDS":
            continue
        trade_date = _parse_date(cells[0])
        symbol = cells[1].upper()
        side = cells[4].upper()
        qty = _parse_number(cells[5])
        price = _parse_number(cells[6])
        if trade_date is None or not symbol or side not in ("BUY", "SELL"):
            continue
        if qty is None or price is None or qty <= 0 or price <= 0:
            continue
        remarks = cells[7] if len(cells) > 7 else None
        out.append(
            {
                "trade_date": trade_date,
                "deal_type": dtype,
                "symbol": symbol,
                "security_name": cells[2] or None,
                "client_name": cells[3],
                "side": side,
                "quantity": int(qty),
                "price": round(price, 4),
                "value_cr": round(qty * price / 1e7, 4),
                "pct_equity": None,  # not published by NSE; never estimated
                "remarks": remarks if remarks and remarks != "-" else None,
            }
        )
    return out


def deals_range_url(cfg: FlowConfig, deal_type: str, start: date, end: date) -> str:
    option = _OPTION_TYPE[deal_type.upper()]
    return (
        f"{cfg.nse_deals_api_url}?optionType={option}"
        f"&from={start.strftime('%d-%m-%Y')}&to={end.strftime('%d-%m-%Y')}&csv=true"
    )


def fetch_deals_range(
    client: PoliteHttpClient,
    cfg: FlowConfig,
    deal_type: str,
    start: date,
    end: date,
    *,
    refresh: bool = False,
) -> list[dict[str, Any]]:
    """Fetch bulk/block deals for [start, end] via the historical CSV download."""
    client.prime_session(cfg.nse_deals_bootstrap_url)
    raw, _ = client.fetch_cached(
        deals_range_url(cfg, deal_type, start, end),
        f"nse/deals/{deal_type.lower()}_{start.isoformat()}_{end.isoformat()}.csv",
        use_cache=not refresh,
        refresh_cache=refresh,
        extra_headers={
            "Accept": "text/csv, */*",
            "Referer": cfg.nse_deals_bootstrap_url,
            "X-Requested-With": "XMLHttpRequest",
        },
    )
    return parse_deals_csv(raw, deal_type)


def fetch_latest_deals_archive(
    client: PoliteHttpClient,
    cfg: FlowConfig,
    deal_type: str,
    *,
    on_date: date,
    refresh: bool = False,
) -> list[dict[str, Any]]:
    """Fetch the latest-day archive CSV (bulk.csv / block.csv), no cookies needed."""
    url = cfg.nse_bulk_archive_url if deal_type.upper() == "BULK" else cfg.nse_block_archive_url
    raw, _ = client.fetch_cached(
        url,
        f"nse/deals/archive_{deal_type.lower()}_{on_date.isoformat()}.csv",
        use_cache=not refresh,
        refresh_cache=refresh,
    )
    return parse_deals_csv(raw, deal_type)


__all__ = [
    "DEAL_TYPES",
    "DealParseError",
    "SourceBlockedError",
    "deals_range_url",
    "fetch_deals_range",
    "fetch_latest_deals_archive",
    "parse_deals_csv",
]
