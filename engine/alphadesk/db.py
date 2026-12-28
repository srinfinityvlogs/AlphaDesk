"""Portable SQLAlchemy 2.0 database helper supporting Neon Postgres & SQLite tests."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from alphadesk.models import Base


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

    with engine.begin() as conn:
        for table, cols in _ADDITIVE_COLUMNS.items():
            for col, col_type in cols:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} {col_type}"))


def init_schema(engine: Engine) -> None:
    """Create all tables idempotently (Phases 1–5, incl. ``reports``) and add later columns."""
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


def upsert_rows(
    conn: Any,
    table: Any,
    rows: list[dict[str, Any]],
    conflict_cols: list[str],
    update_cols: list[str] | None = None,
    chunk_size: int = 2000,
) -> int:
    """Portable batched UPSERT for both PostgreSQL (Neon) and SQLite."""
    if not rows:
        return 0

    dialect = conn.dialect.name
    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        insert_fn = pg_insert
    elif dialect == "sqlite":
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        insert_fn = sqlite_insert
    else:
        raise NotImplementedError(f"Unsupported dialect: {dialect}")

    total = 0
    for i in range(0, len(rows), chunk_size):
        chunk = rows[i : i + chunk_size]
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
        total += len(chunk)
    return total
