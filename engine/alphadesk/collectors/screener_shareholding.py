"""Collect quarterly shareholding patterns from Screener.in company pages.

Why Screener: NSE's shareholding-pattern JSON endpoints returned 404 for every
known spelling when probed on 2026-12-30, and BSE renders its table in the
browser. Screener aggregates the exchange filings into a static quarterly
table (Promoters / FIIs / DIIs / Government / Public, % of shares, ~12
quarters) at ``/company/{SYMBOL}/consolidated/`` (standalone fallback
``/company/{SYMBOL}/``). It does NOT split mutual funds out of DII and does
NOT publish promoter pledge — those columns stay NULL, never estimated.

Personal research use only; polite 1s spacing, disk-cached snapshots,
resumable sync (skip symbols already holding the latest quarter).
"""

from __future__ import annotations

import logging
import re
from calendar import monthrange
from datetime import date
from html.parser import HTMLParser
from typing import Any
from urllib.parse import quote

from alphadesk.collectors.http_client import PoliteHttpClient, SourceNotFoundError
from alphadesk.config import FlowConfig

logger = logging.getLogger(__name__)

_MONTHS = {m: i + 1 for i, m in enumerate(
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
)}
_ROW_KEYS = {
    "promoters": "promoter_pct",
    "fiis": "fii_pct",
    "diis": "dii_pct",
    "government": "government_pct",
    "public": "public_pct",
}


class ShareholdingParseError(ValueError):
    """Raised when a Screener page has no parseable quarterly shareholding table."""


class _TableParser(HTMLParser):
    """Collect table rows (list of cell texts) from an HTML fragment."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[list[str]] = []
        self._row: list[str] | None = None
        self._cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "tr":
            self._row = []
        elif tag in ("td", "th") and self._row is not None:
            self._cell = []

    def handle_endtag(self, tag: str) -> None:
        if tag in ("td", "th") and self._row is not None and self._cell is not None:
            self._row.append(" ".join("".join(self._cell).split()))
            self._cell = None
        elif tag == "tr" and self._row is not None:
            if any(self._row):
                self.rows.append(self._row)
            self._row = None

    def handle_data(self, data: str) -> None:
        if self._cell is not None:
            self._cell.append(data)


def _quarter_end(label: str) -> date | None:
    m = re.match(r"^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})$", label.strip())
    if not m:
        return None
    month, year = _MONTHS[m.group(1)], int(m.group(2))
    return date(year, month, monthrange(year, month)[1])


def _pct(raw: str) -> float | None:
    s = (raw or "").strip().replace("%", "").replace(",", "").strip()
    if not s or s in ("-", "--"):
        return None
    try:
        return round(float(s), 2)
    except ValueError:
        return None


def parse_shareholding_html(raw: bytes | str) -> list[dict[str, Any]]:
    """Parse the quarterly shareholding table from a Screener company page.

    Returns one record per quarter (oldest first) with period_end and the
    promoter/FII/DII/government/public percentages present on the page.
    """
    text = raw.decode("utf-8", errors="replace") if isinstance(raw, bytes) else raw
    # Anchor on the divs: the tab buttons also carry data-tab-id="quarterly-shp"
    # / "yearly-shp" earlier in the section, which would truncate the fragment.
    start = text.find('<div id="quarterly-shp"')
    if start < 0:
        raise ShareholdingParseError("No quarterly shareholding section on page")
    # The quarterly table ends where the yearly tab content begins.
    end = text.find('<div id="yearly-shp"', start)
    fragment = text[start:end if end > start else start + 60000]
    parser = _TableParser()
    parser.feed(fragment)
    if not parser.rows:
        raise ShareholdingParseError("Shareholding section contained no table rows")

    header = parser.rows[0]
    periods: list[date | None] = [_quarter_end(c) for c in header[1:]]
    if not any(periods):
        raise ShareholdingParseError(f"Unrecognised shareholding header: {header[:4]!r}")

    by_period: dict[date, dict[str, Any]] = {
        p: {"period_end": p, "promoter_pct": None, "fii_pct": None, "dii_pct": None,
            "mf_pct": None, "government_pct": None, "public_pct": None, "pledge_pct": None}
        for p in periods if p is not None
    }
    found = 0
    for row in parser.rows[1:]:
        label = re.sub(r"[^a-z]", "", row[0].lower()) if row else ""
        key = _ROW_KEYS.get(label)
        if key is None:
            continue
        found += 1
        for period, cell in zip(periods, row[1:]):
            if period is not None:
                by_period[period][key] = _pct(cell)
    if found == 0:
        raise ShareholdingParseError("No promoter/FII/DII rows in shareholding table")
    return [by_period[p] for p in sorted(by_period)]


def screener_urls(cfg: FlowConfig, symbol: str) -> list[str]:
    sym = quote(symbol.strip().upper(), safe="")
    return [
        f"{cfg.screener_base_url}/{sym}/consolidated/",
        f"{cfg.screener_base_url}/{sym}/",
    ]


def fetch_shareholding(
    client: PoliteHttpClient,
    cfg: FlowConfig,
    symbol: str,
    *,
    on_date: date,
    refresh: bool = False,
) -> list[dict[str, Any]]:
    """Fetch one symbol's quarterly shareholding (consolidated, then standalone)."""
    last_err: Exception | None = None
    for i, url in enumerate(screener_urls(cfg, symbol)):
        try:
            raw, _ = client.fetch_cached(
                url,
                f"screener/shareholding/{symbol.upper()}_{'cons' if i == 0 else 'standalone'}"
                f"_{on_date.isoformat()}.html",
                use_cache=not refresh,
                refresh_cache=refresh,
                extra_headers={"Accept": "text/html,*/*"},
            )
            return parse_shareholding_html(raw)
        except SourceNotFoundError as exc:
            last_err = exc
            continue
    raise ShareholdingParseError(f"No Screener shareholding page for {symbol}: {last_err}")


__all__ = [
    "ShareholdingParseError",
    "fetch_shareholding",
    "parse_shareholding_html",
    "screener_urls",
]
