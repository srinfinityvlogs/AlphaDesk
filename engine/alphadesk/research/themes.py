"""Thematic growth baskets (study_v1.0): preset + user-curated equal-weight groups."""

from __future__ import annotations

import re
from datetime import date
from typing import Any

import pandas as pd
from sqlalchemy import delete, select
from sqlalchemy.engine import Engine

from alphadesk.calendar_seed import now_ist
from alphadesk.db import upsert_rows
from alphadesk.models import ThemeBasket

PRESET_THEMES: list[dict[str, Any]] = [
    {
        "slug": "defence-aerospace",
        "name": "Defence & Aerospace",
        "description": "Listed Indian defence platforms, electronics and shipbuilding names. Editorial basket, not a recommendation.",
        "symbols": ["HAL", "BEL", "BDL", "MAZDOCK", "COCHINSHIP", "GRSE", "DATAPATTNS", "SOLARINDS"],
    },
    {
        "slug": "power-transmission",
        "name": "Power & Transmission",
        "description": "Power generators, grids, renewables and power-focused lenders. Editorial basket, not a recommendation.",
        "symbols": ["NTPC", "POWERGRID", "TATAPOWER", "ADANIENSOL", "ADANIGREEN", "JSWENERGY", "NHPC", "SJVN", "PFC", "RECLTD"],
    },
    {
        "slug": "it-digital",
        "name": "IT & Digital Services",
        "description": "Large and mid-cap Indian IT services and software product companies. Editorial basket, not a recommendation.",
        "symbols": ["TCS", "INFY", "HCLTECH", "WIPRO", "TECHM", "PERSISTENT", "COFORGE", "KPITTECH", "TATAELXSI", "OFSS"],
    },
    {
        "slug": "ev-mobility",
        "name": "EV & Mobility",
        "description": "Automakers, two-wheelers and auto-component suppliers with EV exposure. Editorial basket, not a recommendation.",
        "symbols": ["MARUTI", "M&M", "TMPV", "TMCV", "BAJAJ-AUTO", "TVSMOTOR", "HEROMOTOCO", "EICHERMOT", "EXIDEIND", "MOTHERSON", "BOSCHLTD", "OLECTRA"],
    },
    {
        "slug": "pharma-healthcare",
        "name": "Pharma & Healthcare",
        "description": "Domestic formulations, generics, API and hospital companies. Editorial basket, not a recommendation.",
        "symbols": ["SUNPHARMA", "DIVISLAB", "CIPLA", "DRREDDY", "LUPIN", "AUROPHARMA", "ALKEM", "TORNTPHARM", "MAXHEALTH", "APOLLOHOSP"],
    },
    {
        "slug": "consumer-retail",
        "name": "Consumer & Retail",
        "description": "Staples, discretionary brands, quick-service restaurants and organised retail. Editorial basket, not a recommendation.",
        "symbols": ["HINDUNILVR", "ITC", "NESTLEIND", "BRITANNIA", "TATACONSUM", "DMART", "TRENT", "TITAN", "JUBLFOOD", "PAGEIND"],
    },
]


def slugify_theme(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return slug[:60]


def seed_preset_themes(engine: Engine) -> int:
    """Insert any missing preset baskets; never overwrite a user's existing basket."""
    ts = now_ist()
    with engine.begin() as conn:
        existing = {r.slug for r in conn.execute(select(ThemeBasket.slug)).all()}
        rows = []
        for t in PRESET_THEMES:
            if t["slug"] in existing:
                continue
            rows.append(
                {
                    "slug": t["slug"],
                    "name": t["name"],
                    "description": t["description"],
                    "symbols_json": t["symbols"],
                    "is_preset": True,
                    "created_at": ts,
                    "updated_at": ts,
                }
            )
        if rows:
            upsert_rows(conn, ThemeBasket.__table__, rows, conflict_cols=["slug"])
    return len(rows)


def list_theme_baskets(engine: Engine) -> list[dict[str, Any]]:
    with engine.connect() as conn:
        rows = conn.execute(select(ThemeBasket).order_by(ThemeBasket.is_preset.desc(), ThemeBasket.theme_id)).all()
    return [
        {
            "theme_id": r.theme_id,
            "slug": r.slug,
            "name": r.name,
            "description": r.description,
            "symbols": list(r.symbols_json or []),
            "is_preset": bool(r.is_preset),
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in rows
    ]


def add_custom_theme(engine: Engine, name: str, symbols: list[str], description: str | None = None) -> dict[str, Any]:
    clean_name = name.strip()
    clean_syms = []
    seen: set[str] = set()
    for s in symbols:
        u = s.strip().upper()
        if u and u not in seen:
            seen.add(u)
            clean_syms.append(u)
    if not clean_name:
        raise ValueError("Theme name is required")
    if len(clean_syms) < 2:
        raise ValueError("A theme needs at least 2 NSE symbols")
    slug = slugify_theme(clean_name)
    if not slug:
        raise ValueError("Theme name must contain letters or digits")
    ts = now_ist()
    with engine.begin() as conn:
        existing = conn.execute(
            select(ThemeBasket.theme_id, ThemeBasket.is_preset).where(ThemeBasket.slug == slug)
        ).first()
        if existing is not None:
            if existing.is_preset:
                raise ValueError(f"'{slug}' is a preset theme and cannot be replaced")
            conn.execute(
                ThemeBasket.__table__.update()
                .where(ThemeBasket.theme_id == existing.theme_id)
                .values(name=clean_name, description=description, symbols_json=clean_syms, updated_at=ts)
            )
            theme_id = existing.theme_id
        else:
            res = conn.execute(
                ThemeBasket.__table__.insert().values(
                    slug=slug,
                    name=clean_name,
                    description=description,
                    symbols_json=clean_syms,
                    is_preset=False,
                    created_at=ts,
                    updated_at=ts,
                )
            )
            theme_id = int(res.inserted_primary_key[0])
    return {"theme_id": theme_id, "slug": slug, "name": clean_name, "symbols": clean_syms}


def remove_custom_theme(engine: Engine, slug: str) -> bool:
    with engine.begin() as conn:
        row = conn.execute(
            select(ThemeBasket.theme_id, ThemeBasket.is_preset).where(ThemeBasket.slug == slug)
        ).first()
        if row is None:
            return False
        if row.is_preset:
            raise ValueError("Preset themes cannot be removed; add a custom theme instead")
        conn.execute(delete(ThemeBasket.__table__).where(ThemeBasket.theme_id == row.theme_id))
    return True


def _nearest_on_or_before(s: pd.Series, target: pd.Timestamp) -> tuple[pd.Timestamp | None, float | None]:
    sub = s.loc[:target].dropna()
    if sub.empty:
        return None, None
    return sub.index[-1], float(sub.iloc[-1])


def compute_theme_payloads(
    eq_df: pd.DataFrame,
    baskets: list[dict[str, Any]],
    meta: dict[str, dict[str, Any]],
    as_of: date,
) -> list[dict[str, Any]]:
    """Equal-weight price returns for each basket from the archive (no rebalancing)."""
    if eq_df.empty:
        return []
    eq = eq_df[["symbol", "date", "close"]].copy()
    eq["date"] = pd.to_datetime(eq["date"])
    asof = pd.Timestamp(as_of)
    targets = {
        "ytd": pd.Timestamp(year=as_of.year - 1, month=12, day=31),
        "y1": asof - pd.DateOffset(years=1),
        "y3": asof - pd.DateOffset(years=3),
        "y5": asof - pd.DateOffset(years=5),
    }
    series_by_sym = {sym: g.sort_values("date").set_index("date")["close"] for sym, g in eq.groupby("symbol")}
    out: list[dict[str, Any]] = []
    for b in baskets:
        holdings: list[dict[str, Any]] = []
        for sym in b["symbols"]:
            s = series_by_sym.get(sym)
            if s is None:
                holdings.append({"symbol": sym, "available": False, "missing_reason": "No archive history"})
                continue
            latest_date, latest = _nearest_on_or_before(s, asof)
            if latest is None:
                holdings.append({"symbol": sym, "available": False, "missing_reason": "No prices on/before date"})
                continue
            row: dict[str, Any] = {
                "symbol": sym,
                "company_name": (meta.get(sym) or {}).get("company_name") or sym,
                "sector": (meta.get(sym) or {}).get("sector"),
                "available": True,
                "latest_date": latest_date.strftime("%Y-%m-%d") if latest_date is not None else None,
                "latest_close": round(latest, 2),
            }
            for key, target in targets.items():
                base_date, base = _nearest_on_or_before(s, target)
                if base is not None and base > 0:
                    row[f"{key}_pct"] = round((latest / base - 1.0) * 100.0, 2)
                    row[f"{key}_base_date"] = base_date.strftime("%Y-%m-%d")
                else:
                    row[f"{key}_pct"] = None
            holdings.append(row)
        periods: dict[str, Any] = {}
        for key in ("ytd", "y1", "y3", "y5"):
            vals = [h[f"{key}_pct"] for h in holdings if h.get(f"{key}_pct") is not None]
            periods[key] = {
                "return_pct": round(sum(vals) / len(vals), 2) if vals else None,
                "coverage": len(vals),
                "total": len(b["symbols"]),
            }
        scored = sorted(
            [h for h in holdings if h.get("y1_pct") is not None],
            key=lambda h: h["y1_pct"],
            reverse=True,
        )
        out.append(
            {
                "theme_id": b["theme_id"],
                "slug": b["slug"],
                "name": b["name"],
                "description": b.get("description"),
                "is_preset": b["is_preset"],
                "symbols": b["symbols"],
                "coverage": sum(1 for h in holdings if h.get("available")),
                "periods": periods,
                "leaders": scored[:3],
                "laggards": list(reversed(scored[-2:])) if len(scored) >= 2 else [],
                "holdings": holdings,
            }
        )
    return out
