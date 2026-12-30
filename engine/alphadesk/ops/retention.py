"""Neon free-tier retention: prune derived history, reclaim bloat.

Storage audit 2026-12-30: stock_indicators_daily 243.5 MB + daily_prices
150.1 MB = 84% of a 471.5 MB database (1 GB free tier), growing ~2.5 MB per
session. Prices are the archive and are never pruned here. Derived tables
(indicators, sector metrics, RRG) can be recomputed from prices, so keeping
a bounded window is safe; deals/con-calls older than a year have little
research value.

Defaults (all overridable on the CLI):
- stock_indicators_daily: last 250 sessions (~1 trading year; as-of screens
  beyond that are not supported)
- sector_metrics_daily / index_rrg_daily: last 500 sessions (~2 years)
- bulk_block_deals / concalls (past only): 365 days
- ingestion_runs: 180 days

Vacuum: plain VACUUM (ANALYZE) returns dead-tuple space for reuse but does
not shrink files; VACUUM FULL rewrites tables and returns space to Neon
(brief exclusive lock per table — run outside market/report hours).
"""

from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Any

from sqlalchemy import delete, func, select, text
from sqlalchemy.engine import Engine

logger = logging.getLogger(__name__)

# (table, date column, kind, default keep)
_SESSION_TABLES = [
    ("stock_indicators_daily", "trade_date", "indicators_sessions", 250),
    ("sector_metrics_daily", "trade_date", "derived_sessions", 500),
    ("index_rrg_daily", "trade_date", "derived_sessions", 500),
]
_DAY_TABLES = [
    ("bulk_block_deals", "trade_date", "deals_days", 365),
    ("concalls", "call_date", "concalls_days", 365),
]


def _session_cutoff(conn, table: str, col: str, keep_sessions: int) -> date | None:
    """Oldest date to keep so at most keep_sessions distinct dates remain."""
    row = conn.execute(text(
        f"SELECT MIN(d) FROM (SELECT DISTINCT {col} AS d FROM {table} "
        f"ORDER BY d DESC LIMIT :keep) t"
    ), {"keep": keep_sessions}).scalar_one_or_none()
    return row


def prune_database(
    engine: Engine,
    *,
    today: date | None = None,
    indicators_sessions: int = 250,
    derived_sessions: int = 500,
    deals_days: int = 365,
    concalls_days: int = 365,
    ingestion_days: int = 180,
    dry_run: bool = False,
) -> dict[str, Any]:
    today = today or date.today()
    keeps = {
        "indicators_sessions": indicators_sessions,
        "derived_sessions": derived_sessions,
        "deals_days": deals_days,
        "concalls_days": concalls_days,
    }
    result: dict[str, Any] = {"dry_run": dry_run, "deleted": {}, "cutoffs": {}}

    with engine.begin() as conn:
        for table, col, key, _default in _SESSION_TABLES:
            cutoff = _session_cutoff(conn, table, col, keeps[key])
            result["cutoffs"][table] = str(cutoff) if cutoff else None
            if cutoff is None:
                result["deleted"][table] = 0
                continue
            if dry_run:
                n = conn.execute(text(
                    f"SELECT COUNT(*) FROM {table} WHERE {col} < :cutoff"
                ), {"cutoff": cutoff}).scalar_one()
            else:
                n = conn.execute(text(
                    f"DELETE FROM {table} WHERE {col} < :cutoff"
                ), {"cutoff": cutoff}).rowcount
            result["deleted"][table] = int(n or 0)

        for table, col, key, _default in _DAY_TABLES:
            cutoff = today - timedelta(days=keeps[key])
            result["cutoffs"][table] = str(cutoff)
            if dry_run:
                n = conn.execute(text(
                    f"SELECT COUNT(*) FROM {table} WHERE {col} < :cutoff"
                ), {"cutoff": cutoff}).scalar_one()
            else:
                n = conn.execute(text(
                    f"DELETE FROM {table} WHERE {col} < :cutoff"
                ), {"cutoff": cutoff}).rowcount
            result["deleted"][table] = int(n or 0)

        cutoff = today - timedelta(days=ingestion_days)
        result["cutoffs"]["ingestion_runs"] = str(cutoff)
        if dry_run:
            n = conn.execute(text(
                "SELECT COUNT(*) FROM ingestion_runs WHERE started_at < :cutoff"
            ), {"cutoff": cutoff}).scalar_one()
        else:
            n = conn.execute(text(
                "DELETE FROM ingestion_runs WHERE started_at < :cutoff"
            ), {"cutoff": cutoff}).rowcount
        result["deleted"]["ingestion_runs"] = int(n or 0)

        if dry_run:
            conn.rollback()

    result["total_deleted"] = sum(result["deleted"].values())
    return result


def vacuum_tables(engine: Engine, *, full: bool = False) -> list[str]:
    """VACUUM the large tables. Postgres only; no-op elsewhere.

    Must run outside a transaction (AUTOCOMMIT). FULL takes an exclusive
    lock per table while rewriting — brief for these sizes.
    """
    if engine.dialect.name != "postgresql":
        return []
    tables = ["stock_indicators_daily", "daily_prices", "sector_metrics_daily",
              "index_rrg_daily", "concalls", "bulk_block_deals",
              "shareholding_quarterly"]
    done = []
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        for table in tables:
            exists = conn.execute(text("SELECT to_regclass(:t)"),
                                  {"t": f"public.{table}"}).scalar_one_or_none()
            if not exists:
                continue
            verb = "VACUUM (FULL, ANALYZE)" if full else "VACUUM (ANALYZE)"
            conn.execute(text(f"{verb} {table}"))
            done.append(table)
            logger.info("Vacuumed %s (full=%s)", table, full)
    return done


_INDICATOR_REAL_COLUMNS = [
    "ret_1d", "ret_1w", "ret_1m", "ret_3m", "ret_6m", "ret_12m",
    "sma_10", "sma_20", "sma_50", "sma_200",
    "ema_10", "ema_20", "ema_21", "ema_50",
    "rsi_14", "rs_rank", "at20_cr", "pct_from_52wh",
    "ret_10d", "vol_ratio_20", "pct_from_ath", "gap_pct",
    "range_10d_pct", "range_30d_pct", "range_60d_pct",
]


def convert_indicator_floats(engine: Engine) -> list[str]:
    """Convert stock_indicators_daily float8 columns to real (4-byte).

    adj_close stays double precision (price of record). Indicator values are
    ratios/averages where float32 precision (~7 significant digits) is far
    beyond display needs. Idempotent: only columns still double precision
    are altered. Postgres only; returns converted column names.
    """
    if engine.dialect.name != "postgresql":
        return []
    converted = []
    with engine.begin() as conn:
        rows = conn.execute(text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = 'public' AND table_name = 'stock_indicators_daily' "
            "AND data_type = 'double precision'"
        )).scalars().all()
        # One ALTER with all columns = one table rewrite. Per-column ALTERs
        # rewrite the table 25x and balloon Neon history storage.
        todo = [c for c in _INDICATOR_REAL_COLUMNS if c in rows]
        if todo:
            actions = ", ".join(
                f"ALTER COLUMN {c} TYPE real USING {c}::real" for c in todo)
            conn.execute(text(f"ALTER TABLE stock_indicators_daily {actions}"))
            converted = todo
    if converted:
        logger.info("Converted %d indicator columns to real", len(converted))
    return converted
