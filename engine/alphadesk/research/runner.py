"""DuckDB study runner for Phase 6 (study_v1.0).

Reads the local 20Y ZSTD Parquet archive through DuckDB, computes the four research
outputs and persists compact, versioned snapshots into Postgres ``research_studies`` and
``theme_baskets`` so the web app can render them from Neon/Vercel without the archive.

Outputs
-------
* ``MULTIBAGGER``    key ``multibaggers``        — one row: summary + episode rows
* ``COMEBACK``       key ``comebacks``           — one row: summary (incl. case cards) + rows
* ``DATA_POINTS``    key ``data_points:<date>``  — one row per trading session (cards in rows_json)
* ``THEME_BASKET``   key ``theme:<slug>``        — one row per basket (holdings in rows_json)
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Callable

import duckdb
import pandas as pd
from sqlalchemy import delete, func, select
from sqlalchemy.engine import Engine

from alphadesk.calendar_seed import now_ist
from alphadesk.config import Settings
from alphadesk.db import init_schema, upsert_rows
from alphadesk.models import (
    DatasetFreshness,
    IndexConstituent,
    IndexMaster,
    ResearchStudy,
    Sector,
    Stock,
    ThemeBasket,
)
from alphadesk.pipeline import (
    _get_source_id,
    _log_run_end,
    _log_run_start,
    _update_freshness,
    seed_reference_tables,
)
from alphadesk.research.archive import archive_paths, archive_ready, load_manifest
from alphadesk.research.comebacks import compute_comebacks
from alphadesk.research.data_points import build_data_points_for_dates, latest_trading_dates
from alphadesk.research.multibaggers import compute_multibaggers
from alphadesk.research.themes import (
    compute_theme_payloads,
    list_theme_baskets,
    seed_preset_themes,
)

logger = logging.getLogger(__name__)

LogFn = Callable[[str], None] | None
STUDY_TYPE_LABELS = {
    "MULTIBAGGER": "Multibaggers Study",
    "COMEBACK": "Comebacks Study",
    "DATA_POINTS": "Daily Data Points",
    "THEME_BASKET": "Thematic Baskets",
}


def _log(log: LogFn, msg: str) -> None:
    logger.info(msg)
    if log is not None:
        log(msg)


def _quoted(path: Path) -> str:
    return "'" + str(path).replace("'", "''") + "'"


def _connect_archive(settings: Settings) -> duckdb.DuckDBPyConnection:
    paths = archive_paths(settings)
    con = duckdb.connect()
    con.execute("SET threads TO 4")
    con.execute(
        "CREATE VIEW equities AS SELECT symbol, CAST(date AS DATE) AS date, open, high, low, close, "
        f"adj_close, volume FROM read_parquet({_quoted(paths['equity'])})"
    )
    con.execute(
        "CREATE VIEW indices AS SELECT index_symbol, index_name, CAST(date AS DATE) AS date, open, high, low, close "
        f"FROM read_parquet({_quoted(paths['index'])})"
    )
    return con


def load_stock_meta(engine: Engine) -> dict[str, dict[str, Any]]:
    with engine.connect() as conn:
        rows = conn.execute(
            select(Stock.symbol, Stock.company_name, Sector.name)
            .outerjoin(Sector, Sector.sector_id == Stock.sector_id)
            .where(Stock.is_active.is_(True))
        ).all()
    return {r.symbol: {"company_name": r.company_name, "sector": r.name or "Unclassified"} for r in rows}


def _nifty50_symbols(engine: Engine) -> list[str]:
    with engine.connect() as conn:
        rows = conn.execute(
            select(Stock.symbol)
            .join(IndexConstituent, IndexConstituent.stock_id == Stock.stock_id)
            .join(IndexMaster, IndexMaster.index_id == IndexConstituent.index_id)
            .where(IndexMaster.symbol == "NIFTY_50", IndexConstituent.effective_to.is_(None))
        ).all()
    return [r.symbol for r in rows]


def _content_hash(summary: dict[str, Any], rows: Any, caveats: str) -> str:
    blob = json.dumps({"summary": summary, "rows": rows, "caveats": caveats}, sort_keys=True, default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _store_study(
    engine: Engine,
    *,
    study_type: str,
    study_key: str,
    as_of_date: date,
    version: str,
    summary: dict[str, Any],
    rows: Any,
    caveats: str,
) -> dict[str, Any]:
    ts = now_ist()
    digest = _content_hash(summary, rows, caveats)
    payload = {
        "study_type": study_type,
        "study_key": study_key,
        "as_of_date": as_of_date,
        "methodology_version": version,
        "summary_json": summary,
        "rows_json": rows,
        "caveats_text": caveats,
        "content_hash": digest,
        "generated_at": ts,
    }
    with engine.begin() as conn:
        existing = conn.execute(
            select(ResearchStudy.content_hash).where(ResearchStudy.study_key == study_key)
        ).scalar_one_or_none()
        if existing == digest:
            return {"study_key": study_key, "rows": len(rows) if isinstance(rows, list) else 0, "changed": False}
        upsert_rows(
            conn,
            ResearchStudy.__table__,
            [payload],
            conflict_cols=["study_key"],
            update_cols=[
                "study_type",
                "as_of_date",
                "methodology_version",
                "summary_json",
                "rows_json",
                "caveats_text",
                "content_hash",
                "generated_at",
            ],
        )
    return {"study_key": study_key, "rows": len(rows) if isinstance(rows, list) else 0, "changed": True}


def run_studies(
    engine: Engine,
    settings: Settings,
    *,
    as_of: date | None = None,
    dp_days: int | None = None,
    skip_multibaggers: bool = False,
    skip_comebacks: bool = False,
    skip_data_points: bool = False,
    skip_themes: bool = False,
    log: LogFn = None,
) -> dict[str, Any]:
    """Run the DuckDB studies over the local 20Y archive and persist snapshots."""
    if not archive_ready(settings):
        raise RuntimeError(
            "20Y Parquet archive not found. Run `alphadesk backfill-history` first (on the Mac or instabox box)."
        )

    init_schema(engine)  # ensure research_studies / theme_baskets exist (Phase 6 tables)
    manifest = load_manifest(settings) or {}
    paths = archive_paths(settings)
    version = settings.research.formula_version
    t0 = time.monotonic()
    as_of_req = as_of

    with engine.begin() as conn:
        seed_reference_tables(conn)
        seed_preset_themes(engine)
        src_id = _get_source_id(conn, "ALPHADESK_RESEARCH_ENGINE")
        run_id = _log_run_start(conn, src_id, "generate_studies", as_of_req)

    con: duckdb.DuckDBPyConnection | None = None
    try:
        con = _connect_archive(settings)
        meta = load_stock_meta(engine)

        eq_stats = con.execute(
            "SELECT COUNT(*) AS rows, COUNT(DISTINCT symbol) AS symbols, MIN(date) AS start, MAX(date) AS end FROM equities"
        ).fetchone()
        archive_end = as_of_req or eq_stats[3]
        archive_start = eq_stats[2]
        _log(log, f"archive: {eq_stats[0]:,} equity rows · {eq_stats[1]} symbols · {archive_start} → {archive_end}")

        index_df = con.execute(
            "SELECT index_symbol, index_name, date, open, high, low, close FROM indices WHERE date <= ? ORDER BY index_symbol, date",
            [archive_end],
        ).df()
        n50_symbols = _nifty50_symbols(engine)

        stored: dict[str, Any] = {}
        needs_equity = (not skip_multibaggers) or (not skip_comebacks) or (not skip_themes)
        eq_full = None
        if needs_equity:
            t_load = time.monotonic()
            eq_full = con.execute(
                "SELECT symbol, date, close, volume FROM equities WHERE date <= ?",
                [archive_end],
            ).df()
            eq_full["date"] = pd.to_datetime(eq_full["date"]).dt.tz_localize(None)
            _log(log, f"loaded {len(eq_full):,} equity rows from Parquet via DuckDB in {time.monotonic() - t_load:.1f}s")

        # ---- Multibaggers -------------------------------------------------
        if not skip_multibaggers:
            t1 = time.monotonic()
            res = compute_multibaggers(
                eq_full,
                index_df,
                meta,
                as_of=archive_end,
                threshold=settings.research.multibagger_threshold,
                ten_threshold=settings.research.multibagger_ten_threshold,
            )
            s = res["summary"]
            s["archive"] = {
                "rows": int(eq_stats[0]),
                "symbols": int(eq_stats[1]),
                "start": str(archive_start),
                "end": str(archive_end),
            }
            stored["multibaggers"] = _store_study(
                engine,
                study_type="MULTIBAGGER",
                study_key="multibaggers",
                as_of_date=archive_end,
                version=version,
                summary=s,
                rows=res["rows"],
                caveats=res["caveats"],
            )
            _log(
                log,
                f"multibaggers: {s['episodes_5x']} episodes (5x) · {s['episodes_10x']} (10x) · "
                f"{s['unique_stocks_5x']} stocks · {s['windows']} windows in {time.monotonic() - t1:.1f}s",
            )

        # ---- Comebacks ----------------------------------------------------
        if not skip_comebacks:
            t1 = time.monotonic()
            res = compute_comebacks(
                eq_full,
                meta,
                as_of=archive_end,
                drawdown_threshold=settings.research.comeback_drawdown_pct / 100.0,
                rise_multiple=settings.research.comeback_rise_multiple,
            )
            s = dict(res["summary"])
            s["case_cards"] = res["cases"]
            stored["comebacks"] = _store_study(
                engine,
                study_type="COMEBACK",
                study_key="comebacks",
                as_of_date=archive_end,
                version=version,
                summary=s,
                rows=res["rows"],
                caveats=res["caveats"],
            )
            _log(
                log,
                f"comebacks: {s['comebacks']} recoveries from {s['stocks_with_90pct_fall']} deep fallers · "
                f"{s['reclaimed_old_peak_count']} reclaimed old peak · {time.monotonic() - t1:.1f}s",
            )

        # ---- Thematic baskets ----------------------------------------------
        if not skip_themes:
            t1 = time.monotonic()
            baskets = list_theme_baskets(engine)
            payloads = compute_theme_payloads(eq_full, baskets, meta, archive_end)
            for p in payloads:
                holdings = p.pop("holdings", [])
                summary = {**p, "archive_end": str(archive_end)}
                stored[f"theme:{p['slug']}"] = _store_study(
                    engine,
                    study_type="THEME_BASKET",
                    study_key=f"theme:{p['slug']}",
                    as_of_date=archive_end,
                    version=version,
                    summary=summary,
                    rows=holdings,
                    caveats=(
                        "Equal-weight price-return basket over the local archive; no rebalancing, "
                        "dividends, costs or liquidity adjustments. Preset baskets are editorial "
                        "groupings, not recommendations. Current sector labels; survivorship bias "
                        "applies to long-horizon returns."
                    ),
                )
            valid_slugs = {b["slug"] for b in baskets}
            with engine.begin() as conn:
                existing_slugs = conn.execute(
                    select(ResearchStudy.study_key).where(ResearchStudy.study_type == "THEME_BASKET")
                ).scalars().all()
                stale = [k for k in existing_slugs if k.removeprefix("theme:") not in valid_slugs]
                if stale:
                    conn.execute(delete(ResearchStudy.__table__).where(ResearchStudy.study_key.in_(stale)))
            _log(log, f"themes: {len(payloads)} baskets ({len(stale)} stale removed) in {time.monotonic() - t1:.1f}s")

        # ---- Daily Data Points ---------------------------------------------
        dp_keys: list[str] = []
        if not skip_data_points:
            t1 = time.monotonic()
            days = dp_days or settings.research.data_point_days
            dates = latest_trading_dates(index_df, days, as_of=archive_end)
            n50_eq = pd.DataFrame()
            if n50_symbols:
                placeholders = ", ".join(["?"] * len(n50_symbols))
                n50_eq = con.execute(
                    f"SELECT symbol, date, close FROM equities WHERE symbol IN ({placeholders}) AND date <= ? ORDER BY date",
                    [*n50_symbols, archive_end],
                ).df()
                n50_eq["date"] = pd.to_datetime(n50_eq["date"]).dt.tz_localize(None)
            per_date = build_data_points_for_dates(index_df, n50_eq, dates)
            for day in per_date:
                d = day["as_of_date"]
                cards = day["cards"]
                summary = {
                    "as_of_date": str(d),
                    "card_count": len(cards),
                    "card_ids": [c["id"] for c in cards],
                    "titles": [c["title"] for c in cards],
                    "archive_end": str(archive_end),
                    "formula_version": version,
                }
                key = f"data_points:{d}"
                dp_keys.append(key)
                stored[key] = _store_study(
                    engine,
                    study_type="DATA_POINTS",
                    study_key=key,
                    as_of_date=d,
                    version=version,
                    summary=summary,
                    rows=cards,
                    caveats=(
                        "Rule-generated chart stories computed deterministically from the local archive "
                        "(official Nifty Indices OHLC + Yahoo split-adjusted closes for current Nifty 50 "
                        "members). No LLM narration, no forecasts. Current index membership is used for "
                        "long-horizon stock comparisons; indices are price indices (no total return). "
                        "Each card is labelled Sourced or Calculated. Informational only."
                    ),
                )
            with engine.begin() as conn:
                existing_dp = conn.execute(
                    select(ResearchStudy.study_key).where(ResearchStudy.study_type == "DATA_POINTS")
                ).scalars().all()
                stale_dp = [k for k in existing_dp if k not in set(dp_keys)]
                if stale_dp:
                    conn.execute(delete(ResearchStudy.__table__).where(ResearchStudy.study_key.in_(stale_dp)))
            _log(log, f"data points: {len(per_date)} sessions × {dates and len(per_date[0]['cards']) if per_date else 0} cards in {time.monotonic() - t1:.1f}s")

        counts = _study_counts(engine)
        archive_info = {
            "equity_rows": int(eq_stats[0]),
            "equity_symbols": int(eq_stats[1]),
            "start": str(archive_start),
            "end": str(archive_end),
            "equity_bytes": paths["equity"].stat().st_size if paths["equity"].exists() else None,
            "index_bytes": paths["index"].stat().st_size if paths["index"].exists() else None,
            "equity_sha256": (manifest.get("equities") or {}).get("sha256"),
            "index_sha256": (manifest.get("indices") or {}).get("sha256"),
            "built_at": manifest.get("built_at"),
            "duckdb_version": duckdb.__version__,
            "survivorship_bias": True,
        }
        today = now_ist().date()
        status = "Current" if (today - archive_end) <= timedelta(days=10) else "Historical"
        details = {
            "archive": archive_info,
            "counts": counts,
            "data_point_dates": dp_keys,
            "theme_count": counts.get("THEME_BASKET", 0),
            "formula_version": version,
            "note": (
                "20Y ZSTD Parquet archive is local-only (data/parquet) and read with DuckDB; "
                "summaries are persisted in research_studies. Studies are survivorship-biased "
                "(current active NSE mainboard universe only)."
            ),
        }
        with engine.begin() as conn:
            _update_freshness(
                conn,
                "research_studies",
                "Market Data Studies (study_v1.0, DuckDB/Parquet)",
                src_id,
                status,
                "On demand after 20Y archive backfill (Data Points: latest sessions)",
                latest_data_date=archive_end,
                row_count=sum(counts.values()),
                warning_count=1,  # survivorship bias is always disclosed
                details=details,
                succeeded=True,
            )
            total_stored = sum(v["rows"] for v in stored.values())
            _log_run_end(conn, run_id, t0, "SUCCESS", rows_in=total_stored, rows_upserted=total_stored)

        return {
            "as_of_date": str(archive_end),
            "status": status,
            "stored": stored,
            "counts": counts,
            "archive": archive_info,
            "duration_s": round(time.monotonic() - t0, 2),
        }
    except Exception as exc:  # noqa: BLE001
        logger.exception("run_studies failed")
        with engine.begin() as conn:
            _log_run_end(conn, run_id, t0, "FAILED", error_message=str(exc))
            existing_date = conn.execute(
                select(DatasetFreshness.latest_data_date).where(DatasetFreshness.dataset_key == "research_studies")
            ).scalar_one_or_none()
            _update_freshness(
                conn,
                "research_studies",
                "Market Data Studies (study_v1.0, DuckDB/Parquet)",
                src_id,
                "Update Failed",
                "On demand after 20Y archive backfill (Data Points: latest sessions)",
                latest_data_date=existing_date,
                details={"error": str(exc)[:500], "formula_version": version},
            )
        raise
    finally:
        if con is not None:
            con.close()


def _study_counts(engine: Engine) -> dict[str, int]:
    with engine.connect() as conn:
        rows = conn.execute(
            select(ResearchStudy.study_type, func.count()).group_by(ResearchStudy.study_type)
        ).all()
    return {r[0]: int(r[1]) for r in rows}


def studies_overview(engine: Engine) -> dict[str, Any]:
    """Small helper for CLI/health: counts by study type."""
    return _study_counts(engine)
