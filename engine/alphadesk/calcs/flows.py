"""Phase 4 Institutional Flows (flow_v1.0): parsers, derived metrics & empirical backtest.

Pure functions only (no DB / network), so every formula is reproducible and unit-testable.

Two datasets that must NEVER be added together live here:
  * NSE FII/DII daily cash (provisional exchange turnover, latest session only on the free endpoint;
    optional Upstox NSE-only cash history).
  * NSDL fortnightly FPI sector flows & AUC (custodian-settled, 23-sector BSE/NSDL taxonomy).
"""

from __future__ import annotations

import math
import re
from collections import deque
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from bs4 import BeautifulSoup

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

FPI_SECTOR_NAMES: tuple[str, ...] = (
    "Automobile and Auto Components",
    "Capital Goods",
    "Chemicals",
    "Construction",
    "Construction Materials",
    "Consumer Durables",
    "Consumer Services",
    "Diversified",
    "Fast Moving Consumer Goods",
    "Financial Services",
    "Forest Materials",
    "Healthcare",
    "Information Technology",
    "Media, Entertainment & Publication",
    "Metals & Mining",
    "Oil, Gas & Consumable Fuels",
    "Power",
    "Realty",
    "Services",
    "Telecommunication",
    "Textiles",
    "Utilities",
    "Sovereign",
)

# NSDL sector -> official Nifty sectoral index used for the empirical backtest.
# Only sectors with a genuine, long-history Nifty sectoral index proxy are mapped.
FPI_BACKTEST_INDEX_MAP: dict[str, str] = {
    "Automobile and Auto Components": "NIFTY_AUTO",
    "Chemicals": "NIFTY_CHEMICALS",
    "Construction Materials": "NIFTY_CEMENT",
    "Consumer Durables": "NIFTY_CONSUMER_DURABLES",
    "Fast Moving Consumer Goods": "NIFTY_FMCG",
    "Financial Services": "NIFTY_FINANCIAL_SERVICES",
    "Healthcare": "NIFTY_HEALTHCARE_INDEX",
    "Information Technology": "NIFTY_IT",
    "Media, Entertainment & Publication": "NIFTY_MEDIA",
    "Metals & Mining": "NIFTY_METAL",
    "Oil, Gas & Consumable Fuels": "NIFTY_OIL_GAS",
    "Realty": "NIFTY_REALTY",
}

NSE_SEGMENT_COMBINED = "CASH_PROVISIONAL"
UPSTOX_SEGMENT_NSE = "NSE_CASH"

_MONTHS = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}


class FlowParseError(ValueError):
    """Raised when a source payload fails strict validation (never write partial rows)."""


# ---------------------------------------------------------------------------
# Scalar parsing helpers
# ---------------------------------------------------------------------------


def parse_indian_number(value: Any) -> float | None:
    """Parse Indian-formatted numbers: ``1,23,456``, ``(498.52)``, ``-2,970``, blanks/NA."""
    if value is None:
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        v = float(value)
        return None if math.isnan(v) or math.isinf(v) else v
    s = str(value).replace("\xa0", " ").strip()
    if not s or s.lower() in {"-", "–", "—", "na", "n.a.", "n/a", "nil", "null", "none"}:
        return None
    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg = True
        s = s[1:-1].strip()
    s = s.replace(",", "").replace("₹", "").replace(" ", "")
    if s.startswith("-"):
        neg = True
        s = s[1:]
    elif s.startswith("+"):
        s = s[1:]
    if not s:
        return None
    try:
        v = float(s)
    except ValueError:
        return None
    if math.isnan(v) or math.isinf(v):
        return None
    return -v if neg else v


def parse_month_date(text: Any) -> date | None:
    """Extract a date from labels like ``December 15, 2026`` or ``15 December 2026``."""
    if not text:
        return None
    t = " ".join(str(text).replace(",", " ").split())
    m = re.search(r"([A-Za-z]{3,9})\s+(\d{1,2})\s+(\d{4})", t)
    if m:
        mon = _MONTHS.get(m.group(1)[:3].lower())
        if mon:
            try:
                return date(int(m.group(3)), mon, int(m.group(2)))
            except ValueError:
                return None
    m = re.search(r"(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})", t)
    if m:
        mon = _MONTHS.get(m.group(2)[:3].lower())
        if mon:
            try:
                return date(int(m.group(3)), mon, int(m.group(1)))
            except ValueError:
                return None
    return None


def parse_dmy_date(value: Any) -> date | None:
    """Parse NSE dates like ``24-Dec-2026`` or ISO ``2026-12-24``."""
    if not value:
        return None
    s = str(value).strip()
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    m = re.match(r"^(\d{1,2})[-/ ]([A-Za-z]{3,9})[-/ ](\d{2,4})$", s)
    if m:
        mon = _MONTHS.get(m.group(2)[:3].lower())
        if mon:
            year = int(m.group(3))
            if year < 100:
                year += 2000
            try:
                return date(year, mon, int(m.group(1)))
            except ValueError:
                return None
    return None


# ---------------------------------------------------------------------------
# NSE FII/DII daily cash (combined NSE + BSE + MSEI provisional)
# ---------------------------------------------------------------------------


def parse_nse_fii_dii(payload: Any) -> list[dict[str, Any]]:
    """Parse ``api/fiidiiTradeReact`` JSON into normalised rows.

    The endpoint returns only the latest session. Categories are normalised to FII / DII and
    values are already in ₹ crore. Raises FlowParseError when the payload shape is unexpected.
    """
    if not isinstance(payload, list) or not payload:
        raise FlowParseError("NSE FII/DII payload is not a non-empty list")
    rows: list[dict[str, Any]] = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        raw_cat = str(item.get("category") or "").strip().upper()
        if raw_cat.startswith("FII"):
            category = "FII"
        elif raw_cat.startswith("DII"):
            category = "DII"
        else:
            continue
        d = parse_dmy_date(item.get("date"))
        if d is None:
            raise FlowParseError(f"Unparseable NSE FII/DII date: {item.get('date')!r}")
        buy = parse_indian_number(item.get("buyValue"))
        sell = parse_indian_number(item.get("sellValue"))
        net = parse_indian_number(item.get("netValue"))
        if buy is None or sell is None:
            raise FlowParseError(f"Missing buy/sell for {raw_cat} on {d}")
        if net is None:
            net = buy - sell
        rows.append(
            {
                "trade_date": d,
                "category": category,
                "segment": NSE_SEGMENT_COMBINED,
                "buy_cr": round(buy, 2),
                "sell_cr": round(sell, 2),
                "net_cr": round(net, 2),
                "is_provisional": True,
            }
        )
    seen = {(r["trade_date"], r["category"]) for r in rows}
    if not rows or len(seen) != len(rows):
        raise FlowParseError("NSE FII/DII payload missing categories or has duplicates")
    if {r["category"] for r in rows} != {"FII", "DII"}:
        raise FlowParseError("NSE FII/DII payload must contain both FII/FPI and DII")
    return rows


# ---------------------------------------------------------------------------
# Upstox Market Information API (NSE cash only, optional token)
# ---------------------------------------------------------------------------


def parse_upstox_activity(payload: Any, category: str) -> list[dict[str, Any]]:
    """Parse Upstox ``/market/fii`` or ``/market/dii`` cash response into daily rows.

    Amounts are returned by Upstox directly in ₹ crore (confirmed against live payloads; the
    same-session values match NSE's provisional cash print), so they are stored as received. The
    Upstox series is NSE cash only (segment ``NSE_CASH``), so it is stored and charted separately
    from NSE's combined provisional series. Timestamps are epoch milliseconds; dates are derived in IST.
    """
    cat = category.strip().upper()
    if cat not in {"FII", "DII"}:
        raise FlowParseError(f"Unknown Upstox category {category!r}")
    if not isinstance(payload, dict):
        raise FlowParseError("Upstox payload is not an object")
    data = payload.get("data")
    if not isinstance(data, dict):
        raise FlowParseError("Upstox payload has no data object")
    series = data.get("NSE_EQ|CASH")
    if not isinstance(series, list):
        # Accept a single matching key that contains NSE_EQ and CASH, otherwise fail strictly.
        for key, val in data.items():
            if "NSE_EQ" in str(key) and "CASH" in str(key) and isinstance(val, list):
                series = val
                break
    if not isinstance(series, list):
        raise FlowParseError("Upstox payload has no NSE_EQ|CASH series")

    from zoneinfo import ZoneInfo

    ist = ZoneInfo("Asia/Kolkata")
    rows: dict[date, dict[str, Any]] = {}
    for item in series:
        if not isinstance(item, dict):
            continue
        ts = item.get("time_stamp")
        if ts is None:
            continue
        try:
            d = datetime.fromtimestamp(float(ts) / 1000.0, tz=ist).date()
        except (ValueError, OSError, OverflowError):
            continue
        buy_amt = parse_indian_number(item.get("buy_amount"))
        sell_amt = parse_indian_number(item.get("sell_amount"))
        if buy_amt is None or sell_amt is None:
            continue
        buy_cr = round(buy_amt, 2)
        sell_cr = round(sell_amt, 2)
        rows[d] = {
            "trade_date": d,
            "category": cat,
            "segment": UPSTOX_SEGMENT_NSE,
            "buy_cr": buy_cr,
            "sell_cr": sell_cr,
            "net_cr": round(buy_cr - sell_cr, 2),
            "is_provisional": True,
        }
    if not rows:
        raise FlowParseError("Upstox response contained no usable cash rows")
    return [rows[d] for d in sorted(rows)]


# ---------------------------------------------------------------------------
# NSDL fortnight selection page
# ---------------------------------------------------------------------------


def parse_fortnight_options(html: str) -> list[dict[str, Any]]:
    """Parse the NSDL fortnightly selection dropdown into file references.

    Returns a list ordered newest-first as published:
    ``{"period_end": date | None, "filename": str, "label": str, "value": str}``.
    """
    soup = BeautifulSoup(html or "", "html.parser")
    select = None
    for sel in soup.find_all("select"):
        attrs = " ".join(f"{k}={v}" for k, v in sel.attrs.items()).lower()
        if "ddlfortnighly" in attrs or "ddlfortnightly" in attrs:
            select = sel
            break
    if select is None:
        raise FlowParseError("NSDL selection page has no fortnight dropdown")
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for opt in select.find_all("option"):
        value = str(opt.get("value") or "").strip()
        label = " ".join(opt.get_text(" ", strip=True).split())
        if not value or not value.lower().endswith(".html"):
            continue
        filename = value.replace("\\", "/").split("/")[-1]
        if filename in seen:
            continue
        seen.add(filename)
        m = re.search(r"([A-Za-z]+)(\d{1,2})(\d{4})\.html$", filename)
        d: date | None = None
        if m:
            mon = _MONTHS.get(m.group(1)[:3].lower())
            if mon:
                try:
                    d = date(int(m.group(3)), mon, int(m.group(2)))
                except ValueError:
                    d = None
        out.append({"period_end": d, "filename": filename, "label": label, "value": value})
    if not out:
        raise FlowParseError("NSDL selection dropdown has no options")
    return out


def build_nsdl_file_url(web_root: str, static_dir: str, filename: str) -> str:
    return f"{web_root.rstrip('/')}{static_dir.rstrip('/')}/{filename}"


# ---------------------------------------------------------------------------
# NSDL fortnightly sector-wise HTML table parser
# ---------------------------------------------------------------------------


@dataclass
class FpiFortnightData:
    period_start: date
    period_end: date
    rows: list[dict[str, Any]] = field(default_factory=list)
    n_sectors: int = 0
    n_columns: int = 0
    layout: str = ""


def _expand_html_table(table: Any) -> list[list[str]]:
    grid: list[list[str]] = []
    for tr in table.find_all("tr"):
        cells: list[str] = []
        for cell in tr.find_all(["td", "th"], recursive=False):
            try:
                span = int(cell.get("colspan") or 1)
            except (TypeError, ValueError):
                span = 1
            text = " ".join(cell.get_text(" ", strip=True).split())
            cells.extend([text] * max(1, span))
        if cells:
            grid.append(cells)
    return grid


def _norm_metric(text: str) -> str:
    t = " ".join(str(text or "").lower().split())
    t = t.replace("–", "-").replace("—", "-")
    t = re.sub(r"\s*-\s*", "-", t)
    return t


def _first_metric_cols(group_cols: list[tuple[int, str]]) -> dict[str, int]:
    """Map canonical metric keys to column indexes within one INR block.

    The modern 24-column block repeats Equity / Debt / Hybrid columns for Mutual Funds after the
    first five direct categories. Only the FIRST occurrence of each direct category is used,
    while ``total`` uses the LAST "Total" column of the block.
    """
    out: dict[str, int] = {}
    seen: set[str] = set()
    for idx, nm in group_cols:
        if nm in seen and nm != "total":
            continue
        seen.add(nm)
        if nm not in out or nm == "total":
            out[nm] = idx
    return out


def _value_at(row: list[str], idx: int | None) -> float | None:
    if idx is None or idx >= len(row):
        return None
    return parse_indian_number(row[idx])


def _sum_metric(row: list[str], cols: list[int]) -> float | None:
    vals = [parse_indian_number(row[i]) for i in cols if i < len(row)]
    vals = [v for v in vals if v is not None]
    return round(sum(vals), 2) if vals else None


def _block_cols(
    group: dict[str, Any], units: list[str], sub: list[str]
) -> list[tuple[int, str]]:
    cols: list[tuple[int, str]] = []
    for i in range(group["start"], group["end"] + 1):
        unit = units[i].upper() if i < len(units) else ""
        if "INR" not in unit:
            continue
        name = _norm_metric(sub[i]) if i < len(sub) else ""
        if name:
            cols.append((i, name))
    return cols


def _extract_metrics(row: list[str], cols: list[tuple[int, str]]) -> dict[str, float | None]:
    picked = _first_metric_cols(cols)
    equity_idx = picked.get("equity")
    total_idx = picked.get("total")
    # "total" in _first_metric_cols is the last occurrence; recompute explicitly to be safe.
    total_candidates = [i for i, nm in cols if nm == "total"]
    total_idx = total_candidates[-1] if total_candidates else total_idx
    debt_idxs = [i for nm, i in picked.items() if nm.startswith("debt")]
    return {
        "equity_cr": _value_at(row, equity_idx),
        "debt_cr": _sum_metric(row, debt_idxs),
        "hybrid_cr": _value_at(row, picked.get("hybrid")),
        "total_cr": _value_at(row, total_idx),
    }


def parse_fpi_sector_grid(
    grid: list[list[str]],
    *,
    fallback_period_end: date | None = None,
    expected_sectors: int | None = 23,
) -> FpiFortnightData:
    """Parse an expanded NSDL fortnight table grid (used by HTML + spreadsheet uploads).

    Supports the current 98-column layout (4 groups x 12 INR + 12 USD columns, two header rows
    above the sub-metric row) and the older 42-column layout (5 metrics per currency), while
    validating that the row set matches the modern 23-sector taxonomy.
    """
    if not grid:
        raise FlowParseError("Empty FPI table")
    header_idx: int | None = None
    for i, row in enumerate(grid[:10]):
        if len(row) < 3:
            continue
        c0 = row[0].strip().lower().rstrip(".")
        if c0.startswith("sr") and "sector" in row[1].lower():
            header_idx = i
            break
    if header_idx is None or header_idx < 1:
        raise FlowParseError("No 'Sr. No. / Sectors' header row found in FPI table")

    ncols = max(len(r) for r in grid[: header_idx + 1])
    sub = grid[header_idx]

    units_idx: int | None = None
    for i in range(header_idx):
        if any("INR" in c.upper() for c in grid[i]):
            units_idx = i
            break
    if units_idx is None or units_idx == 0:
        raise FlowParseError("No INR/USD units header row found in FPI table")
    units = grid[units_idx]

    group_row: list[str] | None = None
    group_idx = None
    for i in range(units_idx):
        if sum(1 for c in grid[i] if c.strip()) >= 2:
            group_row = grid[i]
            group_idx = i
            break
    if group_row is None or group_idx is None:
        raise FlowParseError("No group header row (AUC / Net Investment) found in FPI table")

    # Groups are runs of identical labels across the data columns.
    groups: list[dict[str, Any]] = []
    start = 2
    while start < len(group_row):
        label = group_row[start].strip()
        end = start
        while end + 1 < len(group_row) and group_row[end + 1].strip() == label:
            end += 1
        if label:
            groups.append({"label": label, "start": start, "end": end})
        start = end + 1
    if len(groups) != 4:
        raise FlowParseError(f"Expected 4 column groups (AUC/Net/AUC/Net), found {len(groups)}")

    auc_groups = [g for g in groups if "auc" in g["label"].lower()]
    net_groups = [g for g in groups if "net investment" in g["label"].lower()]
    if len(auc_groups) != 2 or len(net_groups) != 2:
        raise FlowParseError(
            f"Unexpected group labels in FPI table: {[g['label'] for g in groups]}"
        )
    if not (groups[0] is auc_groups[0] and groups[1] is net_groups[0] and groups[2] is net_groups[1] and groups[3] is auc_groups[1]):
        raise FlowParseError(
            f"Unexpected group order in FPI table: {[g['label'] for g in groups]}"
        )

    prior_auc, prior_net, sel_net, sel_auc = groups
    prior_end = parse_month_date(prior_auc["label"])
    period_end = parse_month_date(sel_auc["label"]) or fallback_period_end
    if prior_end is None or period_end is None:
        raise FlowParseError(
            f"Cannot parse fortnight dates from headers: {prior_auc['label']!r} / {sel_auc['label']!r}"
        )
    period_start = prior_end + timedelta(days=1)
    span_days = (period_end - period_start).days + 1
    if period_start > period_end or not (10 <= span_days <= 20):
        raise FlowParseError(f"Implausible fortnight range {period_start} → {period_end}")

    net_cols = _block_cols(sel_net, units, sub)
    auc_cols = _block_cols(sel_auc, units, sub)
    prior_net_cols = _block_cols(prior_net, units, sub)
    prior_auc_cols = _block_cols(prior_auc, units, sub)
    if not net_cols or not auc_cols:
        raise FlowParseError("No INR columns found for selected fortnight groups")

    rows: list[dict[str, Any]] = []
    sector_names: list[str] = []
    has_total = False
    for row in grid[header_idx + 1 :]:
        if len(row) < 3:
            continue
        raw_name = " ".join(row[1].split())
        if not raw_name:
            continue
        low = raw_name.lower()
        if low.startswith("grand total"):
            name, row_type = "Grand Total", "TOTAL"
        elif low.startswith("others"):
            name, row_type = "Others", "OTHER"
        else:
            if not re.match(r"^\d+$", row[0].strip()):
                # Footnote / explanatory row
                continue
            name, row_type = raw_name, "SECTOR"

        netm = _extract_metrics(row, net_cols)
        aucm = _extract_metrics(row, auc_cols)
        if all(v is None for v in netm.values()) and all(v is None for v in aucm.values()):
            if row_type == "SECTOR":
                raise FlowParseError(f"Sector row {name!r} has no numeric values")
            continue
        # Prior values are parsed for validation only (the prior fortnight is its own report).
        _extract_metrics(row, prior_net_cols)
        _extract_metrics(row, prior_auc_cols)

        if row_type == "SECTOR":
            sector_names.append(name)
            if name in FPI_SECTOR_NAMES:
                order = FPI_SECTOR_NAMES.index(name) + 1
            else:
                order = len(FPI_SECTOR_NAMES) + len(sector_names)
        elif row_type == "OTHER":
            order = 100
        else:
            order = 101
            has_total = True

        rows.append(
            {
                "sector_name": name,
                "row_type": row_type,
                "display_order": order,
                "net_equity_cr": netm["equity_cr"],
                "net_debt_cr": netm["debt_cr"],
                "net_hybrid_cr": netm["hybrid_cr"],
                "net_total_cr": netm["total_cr"],
                "auc_equity_cr": aucm["equity_cr"],
                "auc_debt_cr": aucm["debt_cr"],
                "auc_hybrid_cr": aucm["hybrid_cr"],
                "auc_total_cr": aucm["total_cr"],
            }
        )

    if not has_total:
        raise FlowParseError("FPI table has no Grand Total row")
    if expected_sectors is not None:
        if len(sector_names) != expected_sectors:
            raise FlowParseError(
                f"Expected {expected_sectors} sector rows, found {len(sector_names)}"
            )
        missing = [s for s in FPI_SECTOR_NAMES if s not in set(sector_names)]
        extra = [s for s in sector_names if s not in FPI_SECTOR_NAMES]
        if missing or extra:
            raise FlowParseError(
                f"FPI sector taxonomy mismatch: missing={missing[:4]} extra={extra[:4]}"
            )

    return FpiFortnightData(
        period_start=period_start,
        period_end=period_end,
        rows=rows,
        n_sectors=len(sector_names),
        n_columns=ncols,
        layout=f"{len(groups)}x{len(net_cols)} INR cols (+USD)",
    )


def parse_fpi_sector_html(
    html: str,
    *,
    fallback_period_end: date | None = None,
    expected_sectors: int | None = 23,
) -> FpiFortnightData:
    """Parse a saved NSDL fortnightly sector-wise FPI HTML page."""
    text = html or ""
    if "<table" not in text.lower():
        raise FlowParseError("HTML page contains no data table (possibly a WAF block page)")
    soup = BeautifulSoup(text, "html.parser")
    best: list[list[str]] | None = None
    best_score = 0
    for table in soup.find_all("table"):
        grid = _expand_html_table(table)
        if not grid:
            continue
        score = len(grid) * (len(grid[0]) if grid else 0)
        has_header = any(
            len(r) > 1 and r[0].strip().lower().rstrip(".").startswith("sr") and "sector" in r[1].lower()
            for r in grid[:10]
        )
        if has_header and score > best_score:
            best, best_score = grid, score
    if best is None:
        raise FlowParseError("No FPI sector table found in NSDL HTML")
    return parse_fpi_sector_grid(
        best, fallback_period_end=fallback_period_end, expected_sectors=expected_sectors
    )


def decode_html_bytes(data: bytes) -> str:
    """Decode NSDL HTML bytes, including old UTF-16 exports."""
    if data.startswith(b"\xff\xfe") or data.startswith(b"\xfe\xff"):
        return data.decode("utf-16", errors="replace")
    if data.startswith(b"\xef\xbb\xbf"):
        return data.decode("utf-8-sig", errors="replace")
    return data.decode("utf-8", errors="replace")


# ---------------------------------------------------------------------------
# Manual CSV / Excel import (tidy format)
# ---------------------------------------------------------------------------

_TIDY_ALIASES: dict[str, str] = {
    "period_end": "period_end",
    "fortnight_end": "period_end",
    "period_start": "period_start",
    "fortnight_start": "period_start",
    "sector_name": "sector_name",
    "sector": "sector_name",
    "sectors": "sector_name",
    "net_equity_cr": "net_equity_cr",
    "net_equity": "net_equity_cr",
    "net_debt_cr": "net_debt_cr",
    "net_debt": "net_debt_cr",
    "net_hybrid_cr": "net_hybrid_cr",
    "net_hybrid": "net_hybrid_cr",
    "net_total_cr": "net_total_cr",
    "net_total": "net_total_cr",
    "auc_equity_cr": "auc_equity_cr",
    "auc_equity": "auc_equity_cr",
    "auc_debt_cr": "auc_debt_cr",
    "auc_debt": "auc_debt_cr",
    "auc_hybrid_cr": "auc_hybrid_cr",
    "auc_hybrid": "auc_hybrid_cr",
    "auc_total_cr": "auc_total_cr",
    "auc_total": "auc_total_cr",
}
_NUMERIC_FIELDS = (
    "net_equity_cr",
    "net_debt_cr",
    "net_hybrid_cr",
    "net_total_cr",
    "auc_equity_cr",
    "auc_debt_cr",
    "auc_hybrid_cr",
    "auc_total_cr",
)


def _canon_key(k: Any) -> str:
    s = str(k or "").strip().lower().replace("₹", "").replace("(cr)", "cr")
    s = re.sub(r"[^a-z0-9]+", "_", s).strip("_")
    return _TIDY_ALIASES.get(s, s)


def parse_fpi_tidy_records(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Normalise tidy manual-upload rows (CSV/Excel already read into dicts).

    Required columns: ``period_end``, ``sector_name`` and at least one numeric metric.
    ``period_start`` is optional (resolved by the importer using the previous fortnight).
    Returns rows grouped in input order with display_order and row_type filled in.
    """
    out: list[dict[str, Any]] = []
    for i, raw in enumerate(records):
        rec = {_canon_key(k): v for k, v in raw.items()}
        pe = parse_dmy_date(rec.get("period_end"))
        if pe is None:
            # Skip completely blank trailing rows, fail loudly on malformed ones.
            if all(v is None or str(v).strip() == "" or (isinstance(v, float) and math.isnan(v)) for v in rec.values()):
                continue
            raise FlowParseError(f"Row {i + 2}: invalid or missing period_end ({rec.get('period_end')!r})")
        sector = " ".join(str(rec.get("sector_name") or "").split())
        if not sector:
            raise FlowParseError(f"Row {i + 2}: missing sector_name for period_end {pe}")
        ps = parse_dmy_date(rec.get("period_start")) if rec.get("period_start") not in (None, "") else None
        vals: dict[str, float | None] = {}
        for f in _NUMERIC_FIELDS:
            v = rec.get(f)
            if isinstance(v, float) and math.isnan(v):
                v = None
            vals[f] = parse_indian_number(v) if v not in (None, "") else None
        if all(v is None for v in vals.values()):
            raise FlowParseError(f"Row {i + 2}: no numeric flow/AUC values for {sector} ({pe})")
        low = sector.lower()
        if low.startswith("grand total"):
            sector, row_type = "Grand Total", "TOTAL"
        elif low.startswith("others"):
            sector, row_type = "Others", "OTHER"
        else:
            row_type = "SECTOR"
        out.append(
            {
                "period_end": pe,
                "period_start": ps,
                "sector_name": sector,
                "row_type": row_type,
                "display_order": 0,
                **vals,
            }
        )
    if not out:
        raise FlowParseError("Manual FPI file contains no data rows")
    return out


# ---------------------------------------------------------------------------
# Derived metrics (flow_v1.0)
# ---------------------------------------------------------------------------


def compute_streak_and_cum(
    periods: list[date],
    values: dict[tuple[date, str], float | None],
    sectors: list[str],
    window: int = 12,
) -> dict[tuple[date, str], tuple[int, int, float | None]]:
    """For every (period_end, sector) return (streak_len, streak_dir, trailing window sum).

    * Streak = consecutive fortnights with the same non-zero sign of net equity flow, including
      the current fortnight. A zero/None flow resets the streak to (0, 0).
    * Cum = sum of net equity over the trailing ``window`` fortnights including the current one,
      only when a complete window of non-null values exists (otherwise None).
    """
    result: dict[tuple[date, str], tuple[int, int, float | None]] = {}
    ordered = sorted(periods)
    for sector in sectors:
        prev_sign = 0
        streak = 0
        trail: deque[float | None] = deque(maxlen=window)
        for p in ordered:
            v = values.get((p, sector))
            trail.append(v)
            sign = 0 if v is None or v == 0 else (1 if v > 0 else -1)
            if sign == 0:
                streak = 0
            elif sign == prev_sign:
                streak += 1
            else:
                streak = 1
            prev_sign = sign
            cum: float | None = None
            if len(trail) == window and all(x is not None for x in trail):
                cum = round(float(sum(x for x in trail if x is not None)), 2)
            result[(p, sector)] = (streak if sign != 0 else 0, sign, cum)
    return result


def _mean(xs: list[float]) -> float | None:
    return round(sum(xs) / len(xs), 4) if xs else None


def compute_fpi_backtest(
    periods: list[date],
    net_equity: dict[tuple[date, str], float | None],
    returns: dict[tuple[date, str], float | None],
    *,
    threshold_cr: float,
    mapped_sectors: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Empirical sector-flow vs sector-return backtest (same & next fortnight).

    For each period and mapped sector:
      * BUY signal when net equity flow >= +threshold_cr; SELL when <= -threshold_cr.
      * sector return = proxy Nifty sectoral index total return over that NSDL fortnight window.
      * benchmark = equal-weight average return of all mapped sectors that have a return for the
        same window (so it is always the same set of sectors for that period, independent of flows).
      * SAME horizon = the fortnight the flow describes (contemporaneous, not tradeable).
      * NEXT horizon = the immediately following fortnight (the flow is published after period end).

    Returns 4 rows: BUY/SAME, BUY/NEXT, SELL/SAME, SELL/NEXT.
    """
    ordered = sorted(periods)
    secs = mapped_sectors if mapped_sectors is not None else sorted(
        {s for (_p, s) in returns.keys()} | {s for (_p, s) in net_equity.keys()}
    )
    bench: dict[date, float | None] = {}
    for p in ordered:
        vals = [returns.get((p, s)) for s in secs]
        vals = [v for v in vals if v is not None]
        bench[p] = _mean([float(v) for v in vals])

    acc: dict[tuple[str, str], dict[str, Any]] = {
        (sig, hor): {
            "obs": [],
            "bench": [],
            "excess": [],
            "hits": 0,
            "periods": set(),
        }
        for sig in ("BUY", "SELL")
        for hor in ("SAME", "NEXT")
    }

    for i, p in enumerate(ordered):
        for sector in secs:
            flow = net_equity.get((p, sector))
            if flow is None:
                continue
            if flow >= threshold_cr:
                sig = "BUY"
            elif flow <= -threshold_cr:
                sig = "SELL"
            else:
                continue
            # A BUY "hit" = the sector beat the equal-weight benchmark over the horizon;
            # a SELL "hit" = the sector underperformed the benchmark.
            def _is_hit(ret_v: float, bench_v: float, signal: str = sig) -> bool:
                return ret_v > bench_v if signal == "BUY" else ret_v < bench_v

            # SAME horizon
            ret = returns.get((p, sector))
            b = bench.get(p)
            if ret is not None and b is not None:
                a = acc[(sig, "SAME")]
                a["obs"].append(ret)
                a["bench"].append(b)
                a["excess"].append(ret - b)
                a["hits"] += 1 if _is_hit(ret, b) else 0
                a["periods"].add(p)
            # NEXT horizon
            if i + 1 < len(ordered):
                pn = ordered[i + 1]
                ret_n = returns.get((pn, sector))
                b_n = bench.get(pn)
                if ret_n is not None and b_n is not None:
                    a = acc[(sig, "NEXT")]
                    a["obs"].append(ret_n)
                    a["bench"].append(b_n)
                    a["excess"].append(ret_n - b_n)
                    a["hits"] += 1 if _is_hit(ret_n, b_n) else 0
                    a["periods"].add(p)

    out: list[dict[str, Any]] = []
    for sig in ("BUY", "SELL"):
        for hor in ("SAME", "NEXT"):
            a = acc[(sig, hor)]
            n = len(a["obs"])
            out.append(
                {
                    "signal": sig,
                    "horizon": hor,
                    "threshold_cr": float(threshold_cr),
                    "observations": n,
                    "fortnights": len(a["periods"]),
                    "mapped_sectors": len(secs),
                    "avg_sector_return_pct": _mean(a["obs"]),
                    "avg_benchmark_return_pct": _mean(a["bench"]),
                    "avg_excess_return_pct": _mean(a["excess"]),
                    "hit_rate_pct": round(100.0 * a["hits"] / n, 2) if n else None,
                    "periods": sorted(a["periods"]),
                }
            )
    return out
