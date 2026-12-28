"""NSE UDiFF CM Bhavcopy + sec_bhavdata_full delivery data collector."""

from __future__ import annotations

import csv
import io
import logging
import zipfile
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.engine import Connection

from alphadesk.calendar_seed import now_ist
from alphadesk.collectors.http_client import PoliteHttpClient, SourceNotFoundError
from alphadesk.collectors.nse_master import is_etf_or_reit
from alphadesk.db import upsert_rows
from alphadesk.models import Stock

logger = logging.getLogger(__name__)


def udiff_url(target: date) -> str:
    return (
        "https://nsearchives.nseindia.com/content/cm/"
        f"BhavCopy_NSE_CM_0_0_0_{target.strftime('%Y%m%d')}_F_0000.csv.zip"
    )


def sec_bhav_url(target: date) -> str:
    return (
        "https://nsearchives.nseindia.com/products/content/"
        f"sec_bhavdata_full_{target.strftime('%d%m%Y')}.csv"
    )


def _to_float(val: str | None) -> float | None:
    if val is None:
        return None
    s = val.strip()
    if not s or s in ("-", "NA", "N/A"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _to_int(val: str | None) -> int | None:
    f = _to_float(val)
    if f is None:
        return None
    return int(round(f))


def parse_udiff_bhavcopy(zip_bytes: bytes, allowed_series: tuple[str, ...] = ("EQ", "BE", "BZ")) -> list[dict[str, Any]]:
    """Extract and validate rows from NSE UDiFF CM Bhavcopy zip."""
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        csv_name = zf.namelist()[0]
        raw_text = zf.read(csv_name).decode("utf-8-sig", errors="replace")

    reader = csv.DictReader(io.StringIO(raw_text))
    rows: list[dict[str, Any]] = []
    for rec in reader:
        norm = {k.strip(): (v.strip() if v is not None else "") for k, v in rec.items() if k}
        series = norm.get("SctySrs", "")
        if series not in allowed_series:
            continue
        symbol = norm.get("TckrSymb", "")
        if not symbol:
            continue
        company_name = norm.get("FinInstrmNm") or symbol
        isin = norm.get("ISIN") or None
        # ETFs trade in the EQ series but are not part of the mainboard equity breadth universe
        if is_etf_or_reit(symbol, company_name, isin):
            continue
        opn = _to_float(norm.get("OpnPric"))
        hgh = _to_float(norm.get("HghPric"))
        lw = _to_float(norm.get("LwPric"))
        cls = _to_float(norm.get("ClsPric"))
        prv = _to_float(norm.get("PrvsClsgPric"))
        vol = _to_int(norm.get("TtlTradgVol")) or 0
        val_rs = _to_float(norm.get("TtlTrfVal")) or 0.0
        trades = _to_int(norm.get("TtlNbOfTxsExctd"))

        if opn is None or hgh is None or lw is None or cls is None:
            continue
        if cls <= 0 or hgh < lw:
            continue

        rows.append(
            {
                "symbol": symbol,
                "isin": isin,
                "company_name": company_name,
                "series": series,
                "open": opn,
                "high": hgh,
                "low": lw,
                "close": cls,
                "prev_close": prv,
                "volume": max(vol, 0),
                "traded_value_cr": round(val_rs / 1e7, 4),
                "trades_count": trades,
            }
        )
    return rows


def parse_sec_bhavdata_delivery(csv_bytes: bytes) -> dict[tuple[str, str], tuple[int | None, float | None]]:
    """Parse delivery quantity & % keyed by (SYMBOL, SERIES)."""
    text = csv_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    delivery: dict[tuple[str, str], tuple[int | None, float | None]] = {}
    for rec in reader:
        norm = {k.strip().upper(): (v.strip() if v is not None else "") for k, v in rec.items() if k}
        sym = norm.get("SYMBOL", "")
        srs = norm.get("SERIES", "")
        if not sym or not srs:
            continue
        deliv_qty = _to_int(norm.get("DELIV_QTY"))
        deliv_pct = _to_float(norm.get("DELIV_PER"))
        delivery[(sym, srs)] = (deliv_qty, deliv_pct)
    return delivery


def fetch_and_merge_daily_bhavcopy(
    conn: Connection,
    client: PoliteHttpClient,
    target: date,
    source_id: int | None,
    allowed_series: tuple[str, ...] = ("EQ", "BE", "BZ"),
    min_rows: int = 1500,
    is_muhurat: bool = False,
) -> tuple[list[dict[str, Any]], int]:
    """Fetch UDiFF + delivery file, ensure stub stocks exist, return DB-ready daily_prices rows + rejected count."""
    zip_bytes, _ = client.fetch_cached(
        udiff_url(target),
        f"bhavcopy_udiff/{target.year}/{target.strftime('%Y-%m-%d')}.csv.zip",
    )
    parsed = parse_udiff_bhavcopy(zip_bytes, allowed_series=allowed_series)

    floor = 200 if is_muhurat else min_rows
    if len(parsed) < floor:
        raise ValueError(
            f"Bhavcopy sanity check failed for {target}: expected >= {floor} mainboard rows, got {len(parsed)}"
        )

    # Delivery file is enriching; log warning instead of failing entire price load if absent
    delivery_map: dict[tuple[str, str], tuple[int | None, float | None]] = {}
    try:
        deliv_bytes, _ = client.fetch_cached(
            sec_bhav_url(target),
            f"sec_bhavdata/{target.year}/{target.strftime('%Y-%m-%d')}.csv",
        )
        delivery_map = parse_sec_bhavdata_delivery(deliv_bytes)
    except (SourceNotFoundError, RuntimeError) as exc:
        logger.warning("Delivery file unavailable for %s: %s", target, exc)

    # Map to stock_id (ISIN first, then symbol); create stub records for historical/renamed tickers
    isin_to_id = {
        r.isin: r.stock_id
        for r in conn.execute(select(Stock.stock_id, Stock.isin).where(Stock.isin.is_not(None))).all()
    }
    sym_to_id = {r.symbol: r.stock_id for r in conn.execute(select(Stock.stock_id, Stock.symbol)).all()}

    missing_stubs: dict[str, dict[str, Any]] = {}
    ts = now_ist()
    for r in parsed:
        sid = (isin_to_id.get(r["isin"]) if r["isin"] else None) or sym_to_id.get(r["symbol"])
        if sid is None and r["symbol"] not in missing_stubs:
            isin_val = r["isin"] if (r["isin"] and r["isin"] not in isin_to_id) else None
            missing_stubs[r["symbol"]] = {
                "symbol": r["symbol"],
                "isin": isin_val,
                "company_name": r["company_name"],
                "series": r["series"],
                "is_active": False,  # not in current EQUITY_L.csv
                "is_etf_or_reit": False,
                "updated_at": ts,
            }
            if isin_val:
                isin_to_id[isin_val] = -1  # reserve to avoid duplicate ISIN in batch

    if missing_stubs:
        upsert_rows(conn, Stock.__table__, list(missing_stubs.values()), conflict_cols=["symbol"])
        sym_to_id = {r.symbol: r.stock_id for r in conn.execute(select(Stock.stock_id, Stock.symbol)).all()}
        isin_to_id = {
            r.isin: r.stock_id
            for r in conn.execute(select(Stock.stock_id, Stock.isin).where(Stock.isin.is_not(None))).all()
        }

    # Deduplicate by stock_id: prefer EQ over BE/BZ if both somehow appear
    prio = {"EQ": 0, "BE": 1, "BZ": 2}
    chosen: dict[int, dict[str, Any]] = {}
    rejected = 0

    for r in parsed:
        sid = (isin_to_id.get(r["isin"]) if r["isin"] else None) or sym_to_id.get(r["symbol"])
        if sid is None:
            rejected += 1
            continue
        deliv_qty, deliv_pct = delivery_map.get((r["symbol"], r["series"]), (None, None))
        row_dict = {
            "stock_id": sid,
            "trade_date": target,
            "series": r["series"],
            "open": r["open"],
            "high": r["high"],
            "low": r["low"],
            "close": r["close"],
            "prev_close": r["prev_close"],
            "volume": r["volume"],
            "traded_value_cr": r["traded_value_cr"],
            "trades_count": r["trades_count"],
            "delivery_qty": deliv_qty,
            "delivery_pct": deliv_pct,
            "adj_factor": 1.0,
            "source_id": source_id,
        }
        prev = chosen.get(sid)
        if prev is None or prio.get(r["series"], 9) < prio.get(prev["series"], 9):
            chosen[sid] = row_dict
        else:
            rejected += 1

    return list(chosen.values()), rejected
