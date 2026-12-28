"""NSE Corporate Actions collector (splits & bonuses) for verified price adjustment.

Official endpoint (redirects to www.nseindia.in, returns JSON without login):
    /api/corporates-corporateActions?index=equities&from_date=DD-MM-YYYY&to_date=DD-MM-YYYY

Only split and bonus subjects are turned into price-adjustment rows. Dividends, buybacks,
rights and scheme-of-arrangement records are counted but not applied (rights would need
the issue price and are out of Phase 1 scope). Bonus issues in NCRPS/debentures are
skipped because they do not dilute equity.
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.engine import Connection

from alphadesk.collectors.http_client import PoliteHttpClient
from alphadesk.db import upsert_rows
from alphadesk.models import CorporateAction, Stock

NSE_CORPORATE_ACTIONS_URL = "https://www.nseindia.com/api/corporates-corporateActions"

_SPLIT_RE = re.compile(
    r"face\s*value\s*split.*?from\s+rs\.?\s*([\d.]+).*?to\s+(?:rs\.?|re\.?)\s*([\d.]+)",
    re.IGNORECASE,
)
_BONUS_RE = re.compile(r"\bbonus\s+(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)", re.IGNORECASE)


def corporate_actions_url(start: date, end: date) -> str:
    return (
        f"{NSE_CORPORATE_ACTIONS_URL}?index=equities"
        f"&from_date={start.strftime('%d-%m-%Y')}&to_date={end.strftime('%d-%m-%Y')}"
    )


def parse_action_subject(subject: str | None) -> dict[str, Any] | None:
    """Parse NSE corporate-action subject text into split/bonus adjustment details.

    Returns None for any subject that does not adjust historical equity prices.
    - Split old face value FV_old -> FV_new: multiplier = FV_new / FV_old
    - Bonus a:b (a new shares for every b held): multiplier = b / (a + b)
    """
    s = (subject or "").strip()
    if not s:
        return None

    m_split = _SPLIT_RE.search(s)
    if m_split:
        old_fv = float(m_split.group(1))
        new_fv = float(m_split.group(2))
        if old_fv <= 0 or new_fv <= 0 or new_fv == old_fv:
            return None
        return {
            "action_type": "SPLIT",
            "ratio_num": new_fv,
            "ratio_den": old_fv,
            "adj_multiplier": round(new_fv / old_fv, 8),
        }

    # Non-equity bonus issues (NCRPS / debentures / preference shares) do not adjust equity prices
    if "ncrps" in s.lower() or "debenture" in s.lower():
        return None
    m_bonus = _BONUS_RE.search(s)
    if m_bonus:
        a = float(m_bonus.group(1))
        b = float(m_bonus.group(2))
        if a <= 0 or b <= 0:
            return None
        return {
            "action_type": "BONUS",
            "ratio_num": a,
            "ratio_den": b,
            "adj_multiplier": round(b / (a + b), 8),
        }
    return None


def _parse_ex_date(raw: str | None) -> date | None:
    s = (raw or "").strip()
    if not s:
        return None
    for fmt in ("%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def parse_corporate_actions_json(raw_bytes: bytes) -> list[dict[str, Any]]:
    """Parse the NSE corporate actions JSON into normalized records with adjustment details."""
    try:
        payload = json.loads(raw_bytes.decode("utf-8-sig", errors="replace"))
    except (ValueError, AttributeError):
        return []
    if not isinstance(payload, list):
        return []

    out: list[dict[str, Any]] = []
    for rec in payload:
        if not isinstance(rec, dict):
            continue
        ex_date = _parse_ex_date(rec.get("exDate"))
        if ex_date is None:
            continue
        subject = str(rec.get("subject") or "").strip()
        out.append(
            {
                "symbol": str(rec.get("symbol") or "").strip(),
                "isin": str(rec.get("isin") or "").strip() or None,
                "company": str(rec.get("comp") or "").strip() or None,
                "series": str(rec.get("series") or "").strip() or None,
                "ex_date": ex_date,
                "subject": subject,
                "adjustment": parse_action_subject(subject),
            }
        )
    return out


def sync_corporate_actions(
    conn: Connection,
    client: PoliteHttpClient,
    start: date,
    end: date,
    source_id: int | None,
) -> dict[str, Any]:
    """Fetch NSE corporate actions for [start, end], store verified splits/bonuses, and
    clear matching unverified price-jump anomalies."""
    raw, from_cache = client.fetch_cached(
        corporate_actions_url(start, end),
        f"corporate_actions/{start.isoformat()}_{end.isoformat()}.json",
    )
    records = parse_corporate_actions_json(raw)

    by_isin = {
        r.isin: r.stock_id
        for r in conn.execute(select(Stock.stock_id, Stock.isin).where(Stock.isin.is_not(None))).all()
    }
    by_symbol = {
        r.symbol: r.stock_id for r in conn.execute(select(Stock.stock_id, Stock.symbol)).all()
    }

    actions: dict[tuple[int, date, str], dict[str, Any]] = {}
    counts = {"splits": 0, "bonuses": 0, "other_actions": 0, "unmatched": 0}
    latest_ex_date: date | None = None

    for rec in records:
        adj = rec["adjustment"]
        if adj is None:
            counts["other_actions"] += 1
            continue
        if adj["action_type"] == "SPLIT":
            counts["splits"] += 1
        else:
            counts["bonuses"] += 1
        sid = (by_isin.get(rec["isin"]) if rec["isin"] else None) or by_symbol.get(rec["symbol"])
        if sid is None:
            counts["unmatched"] += 1
            continue
        if latest_ex_date is None or rec["ex_date"] > latest_ex_date:
            latest_ex_date = rec["ex_date"]
        actions[(sid, rec["ex_date"], adj["action_type"])] = {
            "stock_id": sid,
            "ex_date": rec["ex_date"],
            "action_type": adj["action_type"],
            "ratio_num": adj["ratio_num"],
            "ratio_den": adj["ratio_den"],
            "adj_multiplier": adj["adj_multiplier"],
            "observed_jump_pct": None,
            "notes": f"NSE: {rec['subject']}"[:500],
            "verified": True,
            "source_id": source_id,
        }

    action_rows = list(actions.values())
    upserted = upsert_rows(
        conn,
        CorporateAction.__table__,
        action_rows,
        conflict_cols=["stock_id", "ex_date", "action_type"],
        update_cols=["ratio_num", "ratio_den", "adj_multiplier", "notes", "verified", "source_id"],
    )

    # Verified split/bonus supersedes an unverified anomaly warning on the same stock/ex-date
    anomalies_cleared = 0
    for sid, ex_date, _atype in actions:
        res = conn.execute(
            delete(CorporateAction)
            .where(CorporateAction.stock_id == sid)
            .where(CorporateAction.ex_date == ex_date)
            .where(CorporateAction.action_type == "ANOMALY_REVIEW")
            .where(CorporateAction.verified.is_(False))
        )
        anomalies_cleared += int(res.rowcount or 0)

    return {
        "rows_in": len(records),
        "rows_upserted": upserted,
        "anomalies_cleared": anomalies_cleared,
        "latest_ex_date": latest_ex_date,
        "from_cache": from_cache,
        **counts,
    }
