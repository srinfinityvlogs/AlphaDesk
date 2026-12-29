"""Portable SQLAlchemy 2.0 database helper supporting Neon Postgres & SQLite tests."""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime, time as dt_time
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from alphadesk.models import Base

# Batches at/above this size use COPY into a temp table on Postgres (see upsert_rows).
COPY_THRESHOLD = 5000
# Bind-parameter budgets for the chunked multi-values path. Postgres caps a statement at
# 65,535 parameters; modern SQLite at 32,766. Stay comfortably under both.
_PG_PARAM_BUDGET = 60_000
_SQLITE_PARAM_BUDGET = 30_000
_MAX_CHUNK = 10_000


def build_engine(database_url: str) -> Engine:
    """Create a tuned SQLAlchemy engine for Neon Serverless Postgres or SQLite."""
    is_sqlite = database_url.startswith("sqlite")
    if is_sqlite:
        engine = create_engine(
            database_url,
            future=True,
            connect_args={"check_same_thread": False},
        )

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_conn: Any, _record: Any) -> None:
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON;")
            cur.execute("PRAGMA journal_mode=WAL;")
            cur.execute("PRAGMA synchronous=NORMAL;")
            cur.close()

        return engine

    # Postgres / Neon Serverless: enable pre-ping (handles scale-to-zero wakes cleanly)
    return create_engine(
        database_url,
        future=True,
        pool_pre_ping=True,
        pool_size=3,
        max_overflow=2,
        pool_recycle=240,
        connect_args={"connect_timeout": 20},
    )


# Additive columns introduced after a table first shipped. ``create_all`` never ALTERs an
# existing table, so Postgres/Neon gets explicit ADD COLUMN IF NOT EXISTS statements.
_ADDITIVE_COLUMNS: dict[str, list[tuple[str, str]]] = {
    "stock_indicators_daily": [
        ("sma_10", "DOUBLE PRECISION"),
        ("ret_10d", "DOUBLE PRECISION"),
        ("vol_ratio_20", "DOUBLE PRECISION"),
        ("pct_from_ath", "DOUBLE PRECISION"),
        ("gap_pct", "DOUBLE PRECISION"),
        ("is_nh_3m", "BOOLEAN"),
        ("is_nh_52w", "BOOLEAN"),
        ("range_10d_pct", "DOUBLE PRECISION"),
        ("range_30d_pct", "DOUBLE PRECISION"),
        ("range_60d_pct", "DOUBLE PRECISION"),
        ("setup_flags", "JSON"),
        ("weekly_setup_flags", "JSON"),
        ("is_weekly_inside", "BOOLEAN"),
    ],
}


def _apply_additive_columns(engine: Engine) -> None:
    if engine.dialect.name != "postgresql":
        return
    from sqlalchemy import text

    # One multi-statement execute (psycopg3 allows it with no bind params) instead of
    # one round-trip per column. Still a single transaction, as before.
    statements = [
        f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} {col_type}"
        for table, cols in _ADDITIVE_COLUMNS.items()
        for col, col_type in cols
    ]
    if not statements:
        return
    with engine.begin() as conn:
        conn.execute(text(";\n".join(statements)))


def _schema_present(engine: Engine) -> bool:
    """One-query probe: are all model tables (and, on PG, additive columns) already there?

    ``create_all`` + the additive ALTERs cost ~41 DDL round-trips, which on Neon is paid
    by every CLI command. When the schema is current this probe replaces them with a
    single query. Any probe error returns False so the caller runs the full init.
    No process-lifetime memo: one round-trip is cheap, and a memo keyed by engine/url
    could false-skip against a fresh DB recreated at the same path (tests) or after an
    external DROP.
    """
    from sqlalchemy import bindparam, text

    expected_tables = set(Base.metadata.tables)
    dialect = engine.dialect.name
    try:
        with engine.connect() as conn:
            if dialect == "sqlite":
                stmt = text(
                    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN :tables"
                ).bindparams(bindparam("tables", expanding=True))
                found = {row[0] for row in conn.execute(stmt, {"tables": sorted(expected_tables)})}
                return expected_tables <= found
            if dialect == "postgresql":
                expected_cols = {
                    f"{table}.{col}" for table, cols in _ADDITIVE_COLUMNS.items() for col, _ in cols
                }
                stmt = text(
                    "SELECT 'table', table_name FROM information_schema.tables "
                    "WHERE table_schema = current_schema() AND table_name IN :tables "
                    "UNION ALL "
                    "SELECT 'column', table_name || '.' || column_name "
                    "FROM information_schema.columns "
                    "WHERE table_schema = current_schema() "
                    "AND table_name IN :add_tables AND column_name IN :add_cols"
                ).bindparams(
                    bindparam("tables", expanding=True),
                    bindparam("add_tables", expanding=True),
                    bindparam("add_cols", expanding=True),
                )
                params = {
                    "tables": sorted(expected_tables),
                    "add_tables": sorted(_ADDITIVE_COLUMNS) or [""],
                    "add_cols": sorted({c for cols in _ADDITIVE_COLUMNS.values() for c, _ in cols})
                    or [""],
                }
                found_tables: set[str] = set()
                found_cols: set[str] = set()
                for kind, name in conn.execute(stmt, params):
                    (found_tables if kind == "table" else found_cols).add(name)
                return expected_tables <= found_tables and expected_cols <= found_cols
    except Exception:
        return False
    return False


def init_schema(engine: Engine, force: bool = False) -> None:
    """Create all tables idempotently (Phases 1–5, incl. ``reports``) and add later columns.

    Skips the DDL entirely when a one-query probe shows the schema is already current.
    Pass ``force=True`` (e.g. from ``init-db``) to always run the full create/ALTER pass.
    """
    if not force and _schema_present(engine):
        return
    Base.metadata.create_all(bind=engine)
    _apply_additive_columns(engine)


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, future=True)


@contextmanager
def session_scope(factory: sessionmaker[Session]) -> Iterator[Session]:
    session = factory()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


# --------------------------------------------------------------------------- upserts


def _qi(name: str) -> str:
    """Quote a SQL identifier."""
    return '"' + name.replace('"', '""') + '"'


def _effective_chunk_size(dialect: str, chunk_size: int, ncols: int) -> int:
    """Largest chunk that keeps bind params under the dialect budget (capped).

    The caller's ``chunk_size`` is a floor for narrow tables but never overrides the
    parameter budget: e.g. chunk_size=2000 on a 45-column table becomes 1333 on PG
    (60,000/45) instead of blowing past the 65,535-parameter limit.
    """
    budget = _PG_PARAM_BUDGET if dialect == "postgresql" else _SQLITE_PARAM_BUDGET
    by_budget = max(1, budget // max(1, ncols))
    return max(1, min(max(chunk_size, by_budget), _MAX_CHUNK, by_budget))


# Column types whose values psycopg3 can adapt in COPY text format.
def _copy_compatible_column_types() -> tuple[type, ...]:
    from sqlalchemy import (
        Boolean,
        Date,
        DateTime,
        Float,
        Integer,
        JSON,
        LargeBinary,
        Numeric,
        String,
        Text,
        Time,
        Uuid,
    )

    return (Boolean, Date, DateTime, Float, Integer, JSON, LargeBinary, Numeric, String, Text, Time, Uuid)


_COPY_SCALAR_TYPES = (bool, int, float, str, bytes, date, datetime, dt_time, Decimal, UUID)


def _copy_plan(
    table: Any,
    rows: list[dict[str, Any]],
    conflict_cols: list[str],
    update_cols: list[str] | None,
) -> dict[str, Any] | None:
    """Validate a batch for the COPY path; return the plan, or None to fall back.

    All checks happen *before* any SQL runs: once COPY starts, a failure aborts the
    Postgres transaction, so there is no in-transaction fallback. Fallback cases:
    heterogeneous row keys (missing keys would COPY as NULL, overriding column
    defaults), unknown/conflict/update columns not present in every row, column types
    or value types psycopg cannot adapt, dict/list values for non-JSON columns, and
    unhashable conflict values.

    Duplicate conflict keys are deduplicated keeping the LAST occurrence (the chunked
    path errors on intra-statement duplicates; last-wins matches across-chunk order).
    """
    from sqlalchemy import JSON

    keys = set(rows[0])
    if not keys or any(set(row) != keys for row in rows):
        return None
    table_cols = {c.name: c for c in table.columns}
    if not keys <= set(table_cols):
        return None
    if not set(conflict_cols) <= keys:
        return None
    if update_cols is None:
        # Only columns present in the rows can be SET from EXCLUDED. (The chunked path
        # also SETs absent columns to their default/NULL; COPY preserves them instead.)
        resolved_update = [
            c.name
            for c in table.columns
            if c.name in keys and c.name not in conflict_cols and not c.primary_key
        ]
    else:
        if not set(update_cols) <= keys:
            return None
        resolved_update = list(update_cols)

    cols = [c.name for c in table.columns if c.name in keys]
    compatible = _copy_compatible_column_types()
    json_cols = set()
    for name in cols:
        col_type = table_cols[name].type
        if not isinstance(col_type, compatible):
            return None
        if isinstance(col_type, JSON):
            json_cols.add(name)

    deduped: dict[tuple[Any, ...], tuple[Any, ...]] = {}
    for row in rows:
        values: list[Any] = []
        for name in cols:
            value = row[name]
            if value is not None and type(value).__module__ == "numpy":
                value = value.item()  # np.int64/np.bool_ are not int/bool subclasses
            if value is None:
                values.append(None)
            elif name in json_cols:
                # Serialize exactly like SQLAlchemy's JSON type (a str value becomes a
                # JSON string, not raw JSON). Unserializable -> fall back, which will
                # raise the same error the chunked path raises today.
                try:
                    values.append(json.dumps(value))
                except (TypeError, ValueError):
                    return None
            elif isinstance(value, _COPY_SCALAR_TYPES):
                values.append(value)
            else:
                return None
        try:
            conflict_key = tuple(row[c] for c in conflict_cols)
            hash(conflict_key)
        except TypeError:
            return None
        deduped[conflict_key] = tuple(values)  # last occurrence wins

    return {"cols": cols, "update_cols": resolved_update, "tuples": list(deduped.values())}


def _copy_upsert_sql(
    table: Any,
    cols: list[str],
    conflict_cols: list[str],
    update_cols: list[str],
    temp_name: str,
) -> tuple[str, str, str, str]:
    """(create_temp, copy, insert_select, drop_temp) SQL for the COPY upsert path."""
    from sqlalchemy.dialects import postgresql

    dialect = postgresql.dialect()
    table_cols = {c.name: c for c in table.columns}
    # Explicit types for just the columns present in the rows; no defaults/PK/NOT NULL,
    # so COPY never trips on constraints the target insert would not also trip on.
    col_defs = ", ".join(f"{_qi(c)} {table_cols[c].type.compile(dialect=dialect)}" for c in cols)
    create_sql = f"CREATE TEMP TABLE {_qi(temp_name)} ({col_defs}) ON COMMIT DROP"
    col_list = ", ".join(_qi(c) for c in cols)
    copy_sql = f"COPY {_qi(temp_name)} ({col_list}) FROM STDIN"
    target = _qi(table.name)
    if getattr(table, "schema", None):
        target = f"{_qi(table.schema)}.{target}"
    conflict = ", ".join(_qi(c) for c in conflict_cols)
    if update_cols:
        assignments = ", ".join(f"{_qi(c)} = EXCLUDED.{_qi(c)}" for c in update_cols)
        action = f"DO UPDATE SET {assignments}"
    else:
        action = "DO NOTHING"
    insert_sql = (
        f"INSERT INTO {target} ({col_list}) SELECT {col_list} FROM {_qi(temp_name)} "
        f"ON CONFLICT ({conflict}) {action}"
    )
    drop_sql = f"DROP TABLE IF EXISTS {_qi(temp_name)}"
    return create_sql, copy_sql, insert_sql, drop_sql


def _execute_copy_upsert(conn: Any, table: Any, plan: dict[str, Any], conflict_cols: list[str]) -> bool:
    """COPY the planned rows via a temp table, in the caller's transaction.

    Returns False only when the DBAPI driver has no COPY support, detected before any
    SQL runs so the caller can fall back to chunked inserts. Once COPY starts, errors
    propagate: the Postgres transaction is aborted at that point and cannot fall back.
    Never commits or rolls back — transaction ownership stays with the caller.
    """
    # Resolve a SQLAlchemy Connection (callers pass one; tolerate a Session too).
    sa_conn = conn.connection() if callable(getattr(conn, "connection", None)) else conn
    # Raw DBAPI work must join a SQLAlchemy-managed transaction, otherwise
    # engine.begin()/conn.commit() would not commit it and pool return would roll back.
    if hasattr(sa_conn, "in_transaction") and not sa_conn.in_transaction():
        sa_conn.begin()
    fairy = getattr(sa_conn, "connection", None)
    dbapi_conn = getattr(fairy, "dbapi_connection", fairy)
    if dbapi_conn is None or not hasattr(dbapi_conn, "cursor"):
        return False
    cursor = dbapi_conn.cursor()
    if not hasattr(cursor, "copy"):  # e.g. psycopg2 — pre-SQL check, safe to fall back
        cursor.close()
        return False

    temp_name = f"tmp_upsert_{table.name}_{uuid.uuid4().hex[:12]}"
    create_sql, copy_sql, insert_sql, drop_sql = _copy_upsert_sql(
        table, plan["cols"], conflict_cols, plan["update_cols"], temp_name
    )
    succeeded = False
    try:
        cursor.execute(create_sql)
        with cursor.copy(copy_sql) as copy:
            for row_tuple in plan["tuples"]:
                copy.write_row(row_tuple)
        cursor.execute(insert_sql)
        succeeded = True
    finally:
        if succeeded:
            # Explicit drop so repeated upserts in one transaction don't pile up temp
            # tables (ON COMMIT DROP is the backstop). On failure the transaction is
            # aborted and a DROP would only mask the original error.
            try:
                cursor.execute(drop_sql)
            except Exception:
                pass
        cursor.close()
    return True


def upsert_rows(
    conn: Any,
    table: Any,
    rows: list[dict[str, Any]],
    conflict_cols: list[str],
    update_cols: list[str] | None = None,
    chunk_size: int = 2000,
) -> int:
    """Portable batched UPSERT for both PostgreSQL (Neon) and SQLite.

    Large Postgres batches (>= COPY_THRESHOLD rows, uniform keys, COPY-compatible
    types) go through COPY into a temp table + INSERT..SELECT ON CONFLICT, which is
    far faster over Neon's network hop than multi-values INSERTs (measured ~0.86ms/row
    chunked). Everything else uses chunked multi-values inserts with the chunk size
    raised adaptively under the dialect's bind-parameter budget. Returns len(rows)
    (pre-dedupe) to keep caller tally semantics unchanged.
    """
    if not rows:
        return 0

    # Session has no .dialect; Connection does.
    dialect = conn.dialect.name if hasattr(conn, "dialect") else conn.get_bind().dialect.name
    if dialect not in ("postgresql", "sqlite"):
        raise NotImplementedError(f"Unsupported dialect: {dialect}")

    large = len(rows) >= COPY_THRESHOLD
    started = time.monotonic()
    path = "chunked"

    if dialect == "postgresql" and large:
        plan = _copy_plan(table, rows, conflict_cols, update_cols)
        if plan is not None and _execute_copy_upsert(conn, table, plan, conflict_cols):
            path = "copy"
            if large:
                print(
                    f"[upsert] table={table.name} rows={len(rows)} path={path} "
                    f"seconds={time.monotonic() - started:.2f}"
                )
            return len(rows)

    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        insert_fn = pg_insert
    else:
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        insert_fn = sqlite_insert

    ncols = max(len(row) for row in rows)
    effective_chunk = _effective_chunk_size(dialect, chunk_size, ncols)
    for i in range(0, len(rows), effective_chunk):
        chunk = rows[i : i + effective_chunk]
        stmt = insert_fn(table).values(chunk)
        if update_cols is None:
            upd = {
                c.name: getattr(stmt.excluded, c.name)
                for c in table.columns
                if c.name not in conflict_cols and not c.primary_key
            }
        else:
            upd = {col: getattr(stmt.excluded, col) for col in update_cols}
        if upd:
            stmt = stmt.on_conflict_do_update(index_elements=conflict_cols, set_=upd)
        else:
            stmt = stmt.on_conflict_do_nothing(index_elements=conflict_cols)
        conn.execute(stmt)
    if large:
        print(
            f"[upsert] table={table.name} rows={len(rows)} path={path} "
            f"seconds={time.monotonic() - started:.2f}"
        )
    return len(rows)
