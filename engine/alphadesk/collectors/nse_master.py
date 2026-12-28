"""NSE Equity Master (EQUITY_L.csv) & Nifty index constituent collectors."""

from __future__ import annotations

import csv
import io
import re
from datetime import date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.engine import Connection

from alphadesk.calendar_seed import now_ist
from alphadesk.collectors.http_client import PoliteHttpClient
from alphadesk.db import upsert_rows
from alphadesk.models import IndexConstituent, IndexMaster, Sector, Stock

EQUITY_L_URL = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv"

CONSTITUENT_URLS: dict[str, str] = {
    "Nifty 50": "https://nsearchives.nseindia.com/content/indices/ind_nifty50list.csv",
    "Nifty 100": "https://nsearchives.nseindia.com/content/indices/ind_nifty100list.csv",
    "Nifty Midcap 150": "https://nsearchives.nseindia.com/content/indices/ind_niftymidcap150list.csv",
    "Nifty Smallcap 250": "https://nsearchives.nseindia.com/content/indices/ind_niftysmallcap250list.csv",
    "Nifty 500": "https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv",
    "Nifty Total Market": "https://nsearchives.nseindia.com/content/indices/ind_niftytotalmarket_list.csv",
}

ETF_REIT_PATTERNS = re.compile(
    r"\b(ETF|BEES|REIT|INVIT|LIQUIDCASE|GOLDBEES|SILVERBEES|NIFTYBEES|BANKBEES)\b",
    re.IGNORECASE,
)


def is_etf_or_reit(symbol: str, company_name: str, isin: str | None) -> bool:
    """Identify ETFs / REITs / InvITs.

    NSE UDiFF CM Bhavcopy lists ETFs in the EQ series, but they are not in EQUITY_L.csv.
    Indian mutual-fund units (incl. ETFs) carry ISINs prefixed `INF`; corporate equities
    carry `INE`. Name/symbol patterns catch REITs/InvITs and missing-ISIN rows.
    """
    if isin and isin.strip().upper().startswith("INF"):
        return True
    return bool(ETF_REIT_PATTERNS.search(company_name or "") or ETF_REIT_PATTERNS.search(symbol or ""))


def _slug_code(name: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "_", name.upper()).strip("_")[:64]


def _parse_listing_date(raw: str) -> date | None:
    s = raw.strip()
    if not s:
        return None
    for fmt in ("%d-%b-%Y", "%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def parse_equity_master_csv(raw_bytes: bytes) -> list[dict[str, Any]]:
    """Parse NSE EQUITY_L.csv into normalized stock master records."""
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    rows: list[dict[str, Any]] = []
    ts = now_ist()
    for rec in reader:
        norm = {k.strip().upper(): (v.strip() if v is not None else "") for k, v in rec.items() if k}
        symbol = norm.get("SYMBOL", "")
        if not symbol:
            continue
        name = norm.get("NAME OF COMPANY", symbol)
        series = norm.get("SERIES", "EQ") or "EQ"
        isin = norm.get("ISIN NUMBER") or None
        is_etf = is_etf_or_reit(symbol, name, isin)
        rows.append(
            {
                "symbol": symbol,
                "isin": isin,
                "company_name": name,
                "series": series,
                "listing_date": _parse_listing_date(norm.get("DATE OF LISTING", "")),
                "is_active": True,
                "is_etf_or_reit": is_etf,
                "updated_at": ts,
            }
        )
    return rows


def parse_constituent_csv(raw_bytes: bytes) -> list[dict[str, str]]:
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    out: list[dict[str, str]] = []
    for rec in reader:
        norm = {k.strip(): (v.strip() if v is not None else "") for k, v in rec.items() if k}
        sym = norm.get("Symbol", "")
        if not sym or sym.startswith("DUMMY"):
            continue
        out.append(
            {
                "symbol": sym,
                "company_name": norm.get("Company Name", sym),
                "industry": norm.get("Industry", ""),
                "series": norm.get("Series", "EQ") or "EQ",
                "isin": norm.get("ISIN Code", ""),
            }
        )
    return out


def sync_equity_master(
    conn: Connection,
    client: PoliteHttpClient,
    as_of: date,
    refresh: bool = False,
) -> dict[str, int]:
    """Download EQUITY_L.csv and upsert active mainboard stock master."""
    raw, _from_cache = client.fetch_cached(
        EQUITY_L_URL,
        f"equity_master/{as_of.isoformat()}_EQUITY_L.csv",
        refresh_cache=refresh,
    )
    parsed = parse_equity_master_csv(raw)
    if len(parsed) < 1500:
        raise ValueError(f"EQUITY_L.csv validation failed: only {len(parsed)} rows parsed")

    # Resolve ISIN conflicts gracefully: update symbol by ISIN if company renamed
    existing_by_isin = {
        r.isin: r.stock_id
        for r in conn.execute(select(Stock.stock_id, Stock.isin).where(Stock.isin.is_not(None))).all()
    }
    existing_by_sym = {
        r.symbol: r.stock_id
        for r in conn.execute(select(Stock.stock_id, Stock.symbol)).all()
    }

    inserts: list[dict[str, Any]] = []
    updates = 0
    for row in parsed:
        isin = row["isin"]
        sym = row["symbol"]
        if isin and isin in existing_by_isin and sym not in existing_by_sym:
            # Ticker rename detected via ISIN match
            conn.execute(
                Stock.__table__.update()
                .where(Stock.stock_id == existing_by_isin[isin])
                .values(**row)
            )
            updates += 1
        else:
            inserts.append(row)

    # Deduplicate on symbol and ISIN within inserts
    seen_sym: set[str] = set()
    seen_isin: set[str] = set()
    deduped: list[dict[str, Any]] = []
    for r in inserts:
        if r["symbol"] in seen_sym:
            continue
        if r["isin"] and r["isin"] in seen_isin:
            r = {**r, "isin": None}
        seen_sym.add(r["symbol"])
        if r["isin"]:
            seen_isin.add(r["isin"])
        deduped.append(r)

    upserted = upsert_rows(
        conn,
        Stock.__table__,
        deduped,
        conflict_cols=["symbol"],
        update_cols=["company_name", "series", "listing_date", "is_active", "is_etf_or_reit", "updated_at"],
    )
    return {"rows_in": len(parsed), "rows_upserted": upserted + updates}


def sync_index_constituents(
    conn: Connection,
    client: PoliteHttpClient,
    as_of: date,
    refresh: bool = False,
) -> dict[str, int]:
    """Download core Nifty constituent lists to populate sectors & proxy cap tiers."""
    total_rows = 0
    sector_map: dict[str, int] = {
        r.name: r.sector_id for r in conn.execute(select(Sector.sector_id, Sector.name)).all()
    }
    sym_to_id: dict[str, int] = {
        r.symbol: r.stock_id for r in conn.execute(select(Stock.stock_id, Stock.symbol)).all()
    }
    isin_to_id: dict[str, int] = {
        r.isin: r.stock_id
        for r in conn.execute(select(Stock.stock_id, Stock.isin).where(Stock.isin.is_not(None))).all()
    }

    cap_priority = {
        "Nifty 100": "Large",
        "Nifty Midcap 150": "Mid",
        "Nifty Smallcap 250": "Small",
    }

    for idx_name, url in CONSTITUENT_URLS.items():
        slug = _slug_code(idx_name).lower()
        raw, _ = client.fetch_cached(
            url,
            f"constituents/{as_of.isoformat()}_{slug}.csv",
            refresh_cache=refresh,
        )
        items = parse_constituent_csv(raw)
        if not items:
            continue

        # Ensure index master row exists
        idx_id = conn.execute(select(IndexMaster.index_id).where(IndexMaster.symbol == _slug_code(idx_name))).scalar_one_or_none()
        if idx_id is None:
            upsert_rows(
                conn,
                IndexMaster.__table__,
                [
                    {
                        "symbol": _slug_code(idx_name),
                        "name": idx_name,
                        "category": "BROAD",
                        "is_primary_benchmark": idx_name in ("Nifty 50", "Nifty 500", "Nifty Midcap 150", "Nifty Smallcap 250"),
                    }
                ],
                conflict_cols=["symbol"],
            )
            idx_id = conn.execute(select(IndexMaster.index_id).where(IndexMaster.symbol == _slug_code(idx_name))).scalar_one()

        const_rows: list[dict[str, Any]] = []
        for item in items:
            sid = isin_to_id.get(item["isin"]) or sym_to_id.get(item["symbol"])
            if sid is None:
                continue

            industry = item["industry"].strip()
            if industry:
                if industry not in sector_map:
                    upsert_rows(
                        conn,
                        Sector.__table__,
                        [{"code": _slug_code(industry), "name": industry, "display_order": 100}],
                        conflict_cols=["name"],
                    )
                    sector_map[industry] = conn.execute(
                        select(Sector.sector_id).where(Sector.name == industry)
                    ).scalar_one()
                # Assign sector if not manually overridden
                conn.execute(
                    Stock.__table__.update()
                    .where(Stock.stock_id == sid)
                    .where((Stock.sector_source.is_(None)) | (Stock.sector_source == "NSE_INDEX"))
                    .values(sector_id=sector_map[industry], sector_source="NSE_INDEX")
                )

            # Set proxy cap tier ONLY if official AMFI hasn't been uploaded yet
            if idx_name in cap_priority:
                conn.execute(
                    Stock.__table__.update()
                    .where(Stock.stock_id == sid)
                    .where((Stock.cap_source.is_(None)) | (Stock.cap_source == "NSE_INDEX_PROXY"))
                    .values(amfi_category=cap_priority[idx_name], cap_source="NSE_INDEX_PROXY")
                )

            const_rows.append(
                {
                    "index_id": idx_id,
                    "stock_id": sid,
                    "effective_from": as_of,
                    "effective_to": None,
                    "industry_label": industry or None,
                }
            )
            total_rows += 1

        if const_rows:
            upsert_rows(
                conn,
                IndexConstituent.__table__,
                const_rows,
                conflict_cols=["index_id", "stock_id", "effective_from"],
            )

    return {"rows_in": total_rows, "rows_upserted": total_rows}
