"""Collect NSDL fortnightly sector-wise FPI investment data (HTML static pages + manual upload)."""

from __future__ import annotations

import logging
from datetime import date
from pathlib import Path
from typing import Any

import pandas as pd

from alphadesk.calcs.flows import (
    FpiFortnightData,
    FlowParseError,
    build_nsdl_file_url,
    decode_html_bytes,
    parse_fortnight_options,
    parse_fpi_sector_html,
    parse_fpi_tidy_records,
)
from alphadesk.collectors.http_client import PoliteHttpClient
from alphadesk.config import FlowConfig

logger = logging.getLogger(__name__)

SELECTION_CACHE_DIR = "nsdl/fpi_sector_flows"


def fetch_fortnight_options(
    client: PoliteHttpClient,
    cfg: FlowConfig,
    *,
    on_date: date,
    refresh: bool = False,
) -> list[dict[str, Any]]:
    """Fetch + parse the NSDL fortnight dropdown (snapshot cached per run date)."""
    url = cfg.nsdl_web_root.rstrip("/") + cfg.nsdl_selection_path
    raw, _ = client.fetch_cached(
        url,
        f"{SELECTION_CACHE_DIR}/_selection_{on_date.isoformat()}.html",
        use_cache=not refresh,
        refresh_cache=refresh,
    )
    options = parse_fortnight_options(decode_html_bytes(raw))
    logger.info("NSDL fortnight selector: %d options (latest %s)", len(options), options[0]["label"])
    return options


def fortnights_to_sync(
    options: list[dict[str, Any]],
    *,
    since: date,
    existing_periods: set[date],
    limit: int | None = None,
    refresh: bool = False,
) -> list[dict[str, Any]]:
    """Choose fortnight files to fetch, oldest-first, skipping stored fortnights."""
    chosen: list[dict[str, Any]] = []
    seen_periods: set[date] = set()
    for opt in options:
        pe = opt.get("period_end")
        if pe is None or pe < since:
            continue
        if pe in seen_periods:
            continue
        seen_periods.add(pe)
        if not refresh and pe in existing_periods:
            continue
        chosen.append(opt)
    chosen.sort(key=lambda o: o["period_end"])
    if limit is not None and limit > 0:
        chosen = chosen[-limit:]
    return chosen


def fetch_fortnight_data(
    client: PoliteHttpClient,
    cfg: FlowConfig,
    ref: dict[str, Any],
    *,
    refresh: bool = False,
    expected_sectors: int | None = 23,
) -> FpiFortnightData:
    """Fetch (cached) and strictly parse one NSDL fortnight HTML page."""
    filename = ref["filename"]
    url = build_nsdl_file_url(cfg.nsdl_web_root, cfg.nsdl_static_dir, filename)
    rel = f"{SELECTION_CACHE_DIR}/{filename}"
    data, _from_cache = client.fetch_cached(
        url, rel, use_cache=not refresh, refresh_cache=refresh
    )
    head = data[:600]
    if b"Request Rejected" in head or b"Access Denied" in head or len(data) < 2000:
        # Do not keep a WAF/rejection page as a cached "good" file.
        cache_path = client.raw_dir / rel
        try:
            if cache_path.exists():
                cache_path.unlink()
        except OSError:
            pass
        raise FlowParseError(
            f"NSDL returned a non-data page for {filename} ({len(data)} bytes; possible WAF block)"
        )
    parsed = parse_fpi_sector_html(
        decode_html_bytes(data),
        fallback_period_end=ref.get("period_end"),
        expected_sectors=expected_sectors,
    )
    return parsed


def normalize_fortnight_upload(data: FpiFortnightData, source_id_note: str = "manual") -> list[dict[str, Any]]:
    """Flatten a parsed NSDL-layout fortnight into DB-ready dicts (no ids/timestamps)."""
    rows: list[dict[str, Any]] = []
    for r in data.rows:
        rows.append(
            {
                "period_start": data.period_start,
                "period_end": data.period_end,
                "sector_name": r["sector_name"],
                "row_type": r["row_type"],
                "display_order": r["display_order"],
                "net_equity_cr": r["net_equity_cr"],
                "net_debt_cr": r["net_debt_cr"],
                "net_hybrid_cr": r["net_hybrid_cr"],
                "net_total_cr": r["net_total_cr"],
                "auc_equity_cr": r["auc_equity_cr"],
                "auc_debt_cr": r["auc_debt_cr"],
                "auc_hybrid_cr": r["auc_hybrid_cr"],
                "auc_total_cr": r["auc_total_cr"],
            }
        )
    return rows


def read_fpi_upload_file(path: str | Path) -> tuple[dict[str, Any], ...]:
    """Read a manual FPI upload file into period groups.

    Supported files:
      * ``.html`` / ``.htm``: a saved NSDL fortnightly sector-wise FPI page (strict 23-sector parse).
      * ``.csv`` / ``.xlsx`` / ``.xls``: tidy table with columns ``period_end, sector_name,
        net_equity_cr, [period_start, net_debt_cr, net_hybrid_cr, net_total_cr, auc_equity_cr,
        auc_debt_cr, auc_hybrid_cr, auc_total_cr]``.

    Returns a tuple of groups, each ``{"period_end": date, "period_start": date | None,
    "rows": list[dict]}`` where rows are DB-ready except for source/updated_at and derived fields.
    """
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Upload file not found: {p}")
    suffix = p.suffix.lower()
    if suffix in {".html", ".htm"}:
        parsed = parse_fpi_sector_html(
            decode_html_bytes(p.read_bytes()), expected_sectors=23
        )
        rows = normalize_fortnight_upload(parsed)
        return (
            {
                "period_end": parsed.period_end,
                "period_start": parsed.period_start,
                "rows": rows,
                "origin": "nsdl_html",
            },
        )
    if suffix == ".csv":
        try:
            df = pd.read_csv(p, dtype=str, encoding="utf-8-sig")
        except UnicodeDecodeError:
            df = pd.read_csv(p, dtype=str, encoding="latin-1")
    elif suffix in {".xlsx", ".xls"}:
        df = pd.read_excel(p, dtype=str)
    else:
        raise FlowParseError(
            f"Unsupported FPI upload format {suffix!r}; use .csv, .xlsx, .xls or a saved NSDL .html page"
        )
    if df.empty:
        raise FlowParseError("Upload file has no rows")
    df = df.dropna(how="all")
    records = df.where(pd.notna(df), None).to_dict(orient="records")
    raw_rows = parse_fpi_tidy_records(records)

    groups: dict[date, list[dict[str, Any]]] = {}
    starts: dict[date, date | None] = {}
    for r in raw_rows:
        pe = r["period_end"]
        groups.setdefault(pe, []).append(r)
        if r.get("period_start") is not None:
            starts[pe] = r["period_start"]

    out: list[dict[str, Any]] = []
    for pe in sorted(groups):
        rows = groups[pe]
        # Sort rows: sectors in input order, then Others, then Grand Total.
        def _key(item: tuple[int, dict[str, Any]]) -> tuple[int, int]:
            idx, r = item
            prio = 0 if r["row_type"] == "SECTOR" else (1 if r["row_type"] == "OTHER" else 2)
            return (prio, idx)

        ordered = [r for _i, r in sorted(enumerate(rows), key=_key)]
        cleaned: list[dict[str, Any]] = []
        for order, r in enumerate(ordered, start=1):
            cleaned.append(
                {
                    "period_start": starts.get(pe),
                    "period_end": pe,
                    "sector_name": r["sector_name"],
                    "row_type": r["row_type"],
                    "display_order": r["display_order"] or order,
                    "net_equity_cr": r["net_equity_cr"],
                    "net_debt_cr": r["net_debt_cr"],
                    "net_hybrid_cr": r["net_hybrid_cr"],
                    "net_total_cr": r["net_total_cr"],
                    "auc_equity_cr": r["auc_equity_cr"],
                    "auc_debt_cr": r["auc_debt_cr"],
                    "auc_hybrid_cr": r["auc_hybrid_cr"],
                    "auc_total_cr": r["auc_total_cr"],
                }
            )
        out.append(
            {
                "period_end": pe,
                "period_start": starts.get(pe),
                "rows": cleaned,
                "origin": "tidy_table",
            }
        )
    if not out:
        raise FlowParseError("Upload file has no usable period rows")
    return tuple(out)
