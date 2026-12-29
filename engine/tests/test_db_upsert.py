"""Tests for db.upsert_rows (chunked + Postgres COPY paths) and init_schema probe.

No local Postgres is assumed: the COPY path is exercised against fake DBAPI
connection/cursor objects that record statements and copied rows.
"""

from __future__ import annotations

import json
from datetime import date
from types import SimpleNamespace

import numpy as np
import pytest
from sqlalchemy import Column, Integer, MetaData, String, Table, create_engine, select, text

from alphadesk import db
from alphadesk.db import _copy_plan, _copy_upsert_sql, _effective_chunk_size, init_schema, upsert_rows
from alphadesk.models import Base, StockIndicatorDaily

# --------------------------------------------------------------------- SQLite path

_md = MetaData()
widget = Table(
    "widget",
    _md,
    Column("id", Integer, primary_key=True),
    Column("name", String(32)),
    Column("val", Integer, default=7),
)


@pytest.fixture()
def sqlite_conn():
    engine = create_engine("sqlite://")
    _md.create_all(engine)
    with engine.begin() as conn:
        yield conn


def _widgets(conn):
    return [tuple(r) for r in conn.execute(select(widget).order_by(widget.c.id))]


def test_sqlite_insert_then_update(sqlite_conn):
    rows = [{"id": 1, "name": "a", "val": 10}, {"id": 2, "name": "b", "val": 20}]
    assert upsert_rows(sqlite_conn, widget, rows, conflict_cols=["id"]) == 2
    assert upsert_rows(
        sqlite_conn, widget, [{"id": 1, "name": "a2", "val": 11}], conflict_cols=["id"]
    ) == 1
    assert _widgets(sqlite_conn) == [(1, "a2", 11), (2, "b", 20)]


def test_sqlite_do_nothing_with_empty_update_cols(sqlite_conn):
    upsert_rows(sqlite_conn, widget, [{"id": 1, "name": "a", "val": 10}], conflict_cols=["id"])
    upsert_rows(
        sqlite_conn,
        widget,
        [{"id": 1, "name": "changed", "val": 99}],
        conflict_cols=["id"],
        update_cols=[],
    )
    assert _widgets(sqlite_conn) == [(1, "a", 10)]


def test_sqlite_partial_update_cols(sqlite_conn):
    upsert_rows(sqlite_conn, widget, [{"id": 1, "name": "a", "val": 10}], conflict_cols=["id"])
    upsert_rows(
        sqlite_conn,
        widget,
        [{"id": 1, "name": "b", "val": 99}],
        conflict_cols=["id"],
        update_cols=["name"],
    )
    assert _widgets(sqlite_conn) == [(1, "b", 10)]


def test_sqlite_heterogeneous_keys_and_empty(sqlite_conn):
    assert upsert_rows(sqlite_conn, widget, [], conflict_cols=["id"]) == 0
    upsert_rows(
        sqlite_conn,
        widget,
        [{"id": 1, "name": "a", "val": 1}, {"id": 2, "name": "b"}],
        conflict_cols=["id"],
    )
    rows = _widgets(sqlite_conn)
    assert rows[0] == (1, "a", 1)
    assert rows[1][0:2] == (2, "b")  # val filled by default/NULL, as before


def test_effective_chunk_size_respects_param_budget():
    # Narrow table: chunk raised to the cap.
    assert _effective_chunk_size("postgresql", 2000, 3) == 10_000
    # Wide table: caller's 2000 would exceed 65,535 params -> clamped to 60,000/45.
    assert _effective_chunk_size("postgresql", 2000, 45) == 60_000 // 45
    # Explicit small chunk on a wide table is raised up to the budget.
    assert _effective_chunk_size("postgresql", 500, 45) == 60_000 // 45
    # SQLite budget is tighter.
    assert _effective_chunk_size("sqlite", 2000, 45) == 30_000 // 45
    assert _effective_chunk_size("sqlite", 2000, 2) == 10_000


# ------------------------------------------------------------------ COPY plan / SQL

IND = StockIndicatorDaily.__table__


def _ind_row(stock_id=1, adj_close=100.0, **over):
    row = {
        "stock_id": stock_id,
        "trade_date": date(2026, 12, 29),
        "adj_close": adj_close,
        "is_nh_52w": True,
        "setup_flags": ["breakout"],
        "stage": "Uptrend",
        "formula_version": "ind_v1.1",
    }
    row.update(over)
    return row


def test_copy_plan_dedupes_last_wins_and_serializes_json():
    rows = [_ind_row(adj_close=100.0), _ind_row(stock_id=2), _ind_row(adj_close=101.5)]
    plan = _copy_plan(IND, rows, ["stock_id", "trade_date"], None)
    assert plan is not None
    assert len(plan["tuples"]) == 2  # duplicate conflict key collapsed
    by_stock = {t[plan["cols"].index("stock_id")]: t for t in plan["tuples"]}
    assert by_stock[1][plan["cols"].index("adj_close")] == 101.5  # last wins
    assert by_stock[1][plan["cols"].index("setup_flags")] == json.dumps(["breakout"])
    # Update cols: present, non-conflict, non-PK.
    assert "adj_close" in plan["update_cols"] and "stock_id" not in plan["update_cols"]


def test_copy_plan_converts_numpy_scalars():
    rows = [_ind_row(stock_id=np.int64(5), adj_close=np.float64(1.5), is_nh_52w=np.bool_(True))]
    plan = _copy_plan(IND, rows, ["stock_id", "trade_date"], None)
    assert plan is not None
    tup = plan["tuples"][0]
    assert type(tup[plan["cols"].index("stock_id")]) is int
    assert type(tup[plan["cols"].index("is_nh_52w")]) is bool


@pytest.mark.parametrize(
    "rows,update_cols",
    [
        ([_ind_row(), {k: v for k, v in _ind_row(stock_id=2).items() if k != "stage"}], None),
        ([_ind_row(unknown_col=1)], None),  # unknown column
        ([_ind_row(stage={"not": "json col"})], None),  # dict for non-JSON column
        ([_ind_row()], ["sma_10"]),  # update col absent from rows
        ([{k: v for k, v in _ind_row().items() if k != "trade_date"}], None),  # conflict absent
    ],
)
def test_copy_plan_fallback_cases(rows, update_cols):
    assert _copy_plan(IND, rows, ["stock_id", "trade_date"], update_cols) is None


def test_copy_upsert_sql_shape():
    cols = ["stock_id", "trade_date", "adj_close", "setup_flags"]
    create, copy, insert, drop = _copy_upsert_sql(
        IND, cols, ["stock_id", "trade_date"], ["adj_close", "setup_flags"], "tmp_x"
    )
    assert create.startswith('CREATE TEMP TABLE "tmp_x" (')
    assert '"stock_id" INTEGER' in create and '"setup_flags" JSON' in create
    assert create.endswith("ON COMMIT DROP")
    assert copy == 'COPY "tmp_x" ("stock_id", "trade_date", "adj_close", "setup_flags") FROM STDIN'
    assert insert.startswith('INSERT INTO "stock_indicators_daily"')
    assert 'SELECT "stock_id", "trade_date", "adj_close", "setup_flags" FROM "tmp_x"' in insert
    assert 'ON CONFLICT ("stock_id", "trade_date") DO UPDATE SET' in insert
    assert '"adj_close" = EXCLUDED."adj_close"' in insert
    assert drop == 'DROP TABLE IF EXISTS "tmp_x"'

    _, _, insert_nothing, _ = _copy_upsert_sql(IND, cols, ["stock_id", "trade_date"], [], "tmp_x")
    assert insert_nothing.endswith("DO NOTHING")


# ------------------------------------------------------- COPY path via fake DBAPI


class _FakeCopy:
    def __init__(self, cursor, sql):
        self.cursor = cursor
        self.sql = sql

    def __enter__(self):
        self.cursor.statements.append(self.sql)
        return self

    def __exit__(self, *exc):
        return False

    def write_row(self, row):
        self.cursor.copied_rows.append(row)


class _FakeCursor:
    def __init__(self):
        self.statements: list[str] = []
        self.copied_rows: list[tuple] = []
        self.closed = False

    def execute(self, sql):
        self.statements.append(sql)

    def copy(self, sql):
        return _FakeCopy(self, sql)

    def close(self):
        self.closed = True


class _FakePgConn:
    """Minimal stand-in for a SQLAlchemy Connection on Postgres/psycopg3."""

    dialect = SimpleNamespace(name="postgresql")

    def __init__(self):
        self.cursor = _FakeCursor()
        self.connection = SimpleNamespace(
            dbapi_connection=SimpleNamespace(cursor=lambda: self.cursor)
        )
        self.executed: list = []  # SQLAlchemy statements (chunked path)
        self._in_txn = True

    def in_transaction(self):
        return self._in_txn

    def begin(self):
        self._in_txn = True

    def execute(self, stmt):
        self.executed.append(stmt)


def test_copy_path_end_to_end_with_fake_conn(monkeypatch, capsys):
    monkeypatch.setattr(db, "COPY_THRESHOLD", 3)
    conn = _FakePgConn()
    rows = [_ind_row(stock_id=i) for i in range(3)] + [_ind_row(stock_id=0, adj_close=999.0)]
    assert upsert_rows(conn, IND, rows, conflict_cols=["stock_id", "trade_date"]) == 4
    assert conn.executed == []  # no chunked statements
    kinds = [s.split()[0] for s in conn.cursor.statements]
    assert kinds == ["CREATE", "COPY", "INSERT", "DROP"]
    assert len(conn.cursor.copied_rows) == 3  # deduped
    adj_idx = 2  # cols in table order: stock_id, trade_date, adj_close, ...
    assert max(r[adj_idx] for r in conn.cursor.copied_rows) == 999.0  # last wins
    assert conn.cursor.closed
    assert "path=copy" in capsys.readouterr().out


def test_small_pg_batch_uses_chunked_path(monkeypatch):
    monkeypatch.setattr(db, "COPY_THRESHOLD", 5000)
    conn = _FakePgConn()
    rows = [_ind_row(stock_id=i) for i in range(10)]
    assert upsert_rows(conn, IND, rows, conflict_cols=["stock_id", "trade_date"]) == 10
    assert len(conn.executed) == 1
    assert conn.cursor.statements == []  # COPY never touched


def test_heterogeneous_large_batch_falls_back_to_chunked(monkeypatch):
    monkeypatch.setattr(db, "COPY_THRESHOLD", 3)
    conn = _FakePgConn()
    rows = [_ind_row(stock_id=i) for i in range(3)]
    rows.append({k: v for k, v in _ind_row(stock_id=9).items() if k != "stage"})
    assert upsert_rows(conn, IND, rows, conflict_cols=["stock_id", "trade_date"]) == 4
    assert conn.cursor.statements == []
    assert len(conn.executed) >= 1


def test_copy_threshold_boundary():
    rows = [_ind_row(stock_id=i) for i in range(db.COPY_THRESHOLD - 1)]
    conn = _FakePgConn()
    upsert_rows(conn, IND, rows, conflict_cols=["stock_id", "trade_date"])
    assert conn.cursor.statements == [] and len(conn.executed) == 1

    conn = _FakePgConn()
    upsert_rows(conn, IND, rows + [_ind_row(stock_id=10**6)], conflict_cols=["stock_id", "trade_date"])
    assert [s.split()[0] for s in conn.cursor.statements] == ["CREATE", "COPY", "INSERT", "DROP"]


# ------------------------------------------------------------------ init_schema


def test_init_schema_creates_then_skips_then_force(monkeypatch):
    engine = create_engine("sqlite://")
    init_schema(engine)
    with engine.connect() as conn:
        names = {r[0] for r in conn.execute(text("SELECT name FROM sqlite_master WHERE type='table'"))}
    assert set(Base.metadata.tables) <= names
    assert db._schema_present(engine) is True

    calls = []
    monkeypatch.setattr(
        db.Base.metadata, "create_all", lambda **kw: calls.append(kw)
    )
    init_schema(engine)  # probe passes -> DDL skipped
    assert calls == []
    init_schema(engine, force=True)  # force always runs full init
    assert len(calls) == 1


def test_init_schema_partial_schema_runs_full_init():
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE stocks (stock_id INTEGER PRIMARY KEY)"))
    assert db._schema_present(engine) is False
    init_schema(engine)  # must not skip: remaining tables get created
    assert db._schema_present(engine) is True
