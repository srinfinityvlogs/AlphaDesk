"""Tests for transient DB connection/DNS retry (db.ensure_connection,
init_schema connection handling, and the CLI's concise connection errors).

No real Postgres/network: engines are mocks whose connect() fails with
driver-shaped exceptions (SQLAlchemy OperationalError wrapping an orig).
"""

from __future__ import annotations

import socket
import sys
from types import ModuleType, SimpleNamespace
from unittest.mock import MagicMock

import pytest
from sqlalchemy import create_engine, inspect
from sqlalchemy.exc import OperationalError

from alphadesk import cli, db
from alphadesk.db import (
    DatabaseConnectionError,
    ensure_connection,
    init_schema,
    is_transient_connection_error,
)


def _op_error(orig: BaseException) -> OperationalError:
    """SQLAlchemy-shaped wrapper, as raised by engine.connect()/execute()."""
    return OperationalError("SELECT 1", {}, orig)


def _dns_error() -> OperationalError:
    return _op_error(
        socket.gaierror(-2, "Name or service not known")
    )


def _auth_error() -> OperationalError:
    return _op_error(
        Exception(
            'connection failed: connection to server at "db.example.com", port 5432 '
            'failed: FATAL:  password authentication failed for user "app"'
        )
    )


def _mock_engine(connect_side_effect, dialect: str = "postgresql") -> MagicMock:
    engine = MagicMock()
    engine.dialect.name = dialect
    engine.connect.side_effect = connect_side_effect
    return engine


def _ok_connection(rows=None) -> MagicMock:
    conn = MagicMock()
    conn.__enter__.return_value.execute.return_value = rows if rows is not None else MagicMock()
    return conn


# ------------------------------------------------------------- classification


@pytest.mark.parametrize(
    "exc",
    [
        socket.gaierror(-2, "Name or service not known"),
        Exception("failed to resolve host 'ep-xyz.aws.neon.tech'"),
        Exception("[Errno 8] nodename nor servname provided, or not known"),
        Exception("Temporary failure in name resolution"),
        ConnectionResetError(104, "Connection reset by peer"),
        ConnectionRefusedError(111, "Connection refused"),
        TimeoutError("timed out"),
        Exception("connection to server at \"h\", port 5432 failed: Connection timed out"),
        Exception("server closed the connection unexpectedly"),
        Exception("SSL connection has been closed unexpectedly"),
        Exception("the database system is starting up"),
        _dns_error(),
    ],
)
def test_transient_errors(exc):
    assert is_transient_connection_error(exc) is True


@pytest.mark.parametrize(
    "exc",
    [
        _auth_error(),
        Exception('connection to server at "h" failed: FATAL: database "nope" does not exist'),
        Exception('FATAL: role "nope" does not exist'),
        Exception("permission denied for database app"),
        Exception("invalid connection string: missing \"=\" after \"foo\""),
        ValueError("Could not parse SQLAlchemy URL from string 'postgresql://x'"),
        Exception("connection to server at \"h\" failed: SSL error: certificate verify failed"),
        Exception("self-signed certificate in certificate chain"),
        # Ordinary query errors are not connection failures.
        _op_error(Exception('relation "stocks" does not exist')),
        _op_error(Exception("canceling statement due to statement timeout")),
        _op_error(Exception("could not serialize access due to concurrent update")),
        RuntimeError("boom"),
    ],
)
def test_non_transient_errors(exc):
    assert is_transient_connection_error(exc) is False


def test_transient_via_cause_chain():
    try:
        try:
            raise socket.gaierror(-2, "Name or service not known")
        except socket.gaierror as err:
            raise RuntimeError("connect failed") from err
    except RuntimeError as exc:
        assert is_transient_connection_error(exc) is True


# ------------------------------------------------------------ ensure_connection


def test_ensure_retries_transient_then_succeeds(capsys):
    engine = _mock_engine([_dns_error(), _dns_error(), _ok_connection()])
    sleeps: list[float] = []

    ensure_connection(engine, sleep=sleeps.append)

    assert engine.connect.call_count == 3
    assert sleeps == [2, 5]  # default backoff schedule
    out = capsys.readouterr().out
    assert "connection attempt 1 failed" in out
    assert "retrying in 2s" in out
    assert "retrying in 5s" in out


def test_ensure_exhausts_attempts():
    engine = _mock_engine([_dns_error()] * 4)
    sleeps: list[float] = []

    with pytest.raises(DatabaseConnectionError, match="after 4 attempts"):
        ensure_connection(engine, sleep=sleeps.append)

    assert engine.connect.call_count == 4
    assert sleeps == [2, 5, 10]


def test_ensure_reuses_last_delay_when_schedule_short():
    engine = _mock_engine([_dns_error(), _dns_error(), _ok_connection()])
    sleeps: list[float] = []

    ensure_connection(engine, attempts=3, delays=(1,), sleep=sleeps.append)

    assert sleeps == [1, 1]


def test_ensure_auth_failure_no_retry():
    engine = _mock_engine([_auth_error()])
    sleeps: list[float] = []

    with pytest.raises(DatabaseConnectionError, match="password authentication failed"):
        ensure_connection(engine, sleep=sleeps.append)

    assert engine.connect.call_count == 1
    assert sleeps == []


def test_ensure_unrelated_error_propagates():
    engine = _mock_engine([RuntimeError("boom")])

    with pytest.raises(RuntimeError, match="boom"):
        ensure_connection(engine, sleep=lambda _: None)

    assert engine.connect.call_count == 1


def test_ensure_sqlite_single_attempt_no_delay():
    engine = _mock_engine([_dns_error()], dialect="sqlite")
    sleeps: list[float] = []

    with pytest.raises(DatabaseConnectionError):
        ensure_connection(engine, sleep=sleeps.append)

    assert engine.connect.call_count == 1
    assert sleeps == []


def test_ensure_sqlite_real_engine_ok_and_bad_path():
    ensure_connection(create_engine("sqlite://"), sleep=lambda _: pytest.fail("slept"))

    bad = create_engine("sqlite:////nonexistent-dir-xyz/alphadesk.db")
    sleeps: list[float] = []
    with pytest.raises(DatabaseConnectionError, match="could not connect to database"):
        ensure_connection(bad, sleep=sleeps.append)
    assert sleeps == []


def test_ensure_error_message_redacts_credentials():
    engine = _mock_engine(
        [ValueError("Could not parse SQLAlchemy URL from string "
                    "'postgresql://app:s3cret@host/db'")]
    )

    with pytest.raises(DatabaseConnectionError) as err:
        ensure_connection(engine, sleep=lambda _: None)

    assert "s3cret" not in str(err.value)
    assert "***" in str(err.value)


# ----------------------------------------------------------------- init_schema


def test_init_schema_connection_failure_never_creates(monkeypatch):
    create_all = MagicMock()
    monkeypatch.setattr(db.Base.metadata, "create_all", create_all)
    engine = _mock_engine([_auth_error(), _auth_error()])

    with pytest.raises(DatabaseConnectionError):
        init_schema(engine)
    with pytest.raises(DatabaseConnectionError):
        init_schema(engine, force=True)

    create_all.assert_not_called()


def test_init_schema_transient_failure_exhausts_without_creating(monkeypatch):
    create_all = MagicMock()
    monkeypatch.setattr(db.Base.metadata, "create_all", create_all)
    sleeps: list[float] = []
    real_ensure = db.ensure_connection
    monkeypatch.setattr(
        db, "ensure_connection", lambda eng: real_ensure(eng, sleep=sleeps.append)
    )
    engine = _mock_engine([_dns_error()] * 4)

    with pytest.raises(DatabaseConnectionError, match="after 4 attempts"):
        init_schema(engine, force=True)

    assert sleeps == [2, 5, 10]
    create_all.assert_not_called()


def test_init_schema_recovers_from_transient_dns(monkeypatch):
    """DNS fails once, then connection + probe succeed: schema present, no DDL."""
    create_all = MagicMock()
    monkeypatch.setattr(db.Base.metadata, "create_all", create_all)
    sleeps: list[float] = []
    real_ensure = db.ensure_connection
    monkeypatch.setattr(
        db, "ensure_connection", lambda eng: real_ensure(eng, sleep=sleeps.append)
    )
    probe_rows = [("table", name) for name in db.Base.metadata.tables] + [
        ("column", f"{table}.{col}")
        for table, cols in db._ADDITIVE_COLUMNS.items()
        for col, _ in cols
    ]
    engine = _mock_engine([_dns_error(), _ok_connection(), _ok_connection(probe_rows)])

    init_schema(engine)

    assert sleeps == [2]
    create_all.assert_not_called()


def test_init_schema_missing_schema_still_initializes():
    engine = create_engine("sqlite://")
    assert inspect(engine).get_table_names() == []

    init_schema(engine)

    assert set(db.Base.metadata.tables) <= set(inspect(engine).get_table_names())
    init_schema(engine)  # probe now passes; still fine
    init_schema(engine, force=True)


def test_schema_probe_query_error_returns_false_but_connection_error_raises():
    # Non-connection probe error -> caller runs full init.
    conn = MagicMock()
    conn.__enter__.return_value.execute.side_effect = RuntimeError("probe boom")
    assert db._schema_present(_mock_engine([conn], dialect="sqlite")) is False

    # Connection failure -> distinguishable, never a silent fall-through.
    with pytest.raises(DatabaseConnectionError):
        db._schema_present(_mock_engine([_dns_error()]))


# ------------------------------------------------------------------------ CLI


def test_cli_database_connection_error_is_concise(monkeypatch, capsys):
    def fail():
        raise DatabaseConnectionError(
            "could not connect to database after 4 attempts: "
            "[Errno -2] Name or service not known"
        )

    monkeypatch.setattr(cli, "_main", fail)

    with pytest.raises(SystemExit) as err:
        cli.main()

    assert err.value.code == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    lines = captured.err.strip().splitlines()
    assert len(lines) == 1
    assert lines[0].startswith("Error: could not connect to database after 4 attempts")
    assert "check network/DNS and DATABASE_URL" in lines[0]
    assert "Traceback" not in captured.err


def test_cli_transient_operational_error_is_concise(monkeypatch, capsys):
    monkeypatch.setattr(cli, "_main", MagicMock(side_effect=_dns_error()))

    with pytest.raises(SystemExit) as err:
        cli.main()

    assert err.value.code == 1
    err_text = capsys.readouterr().err
    assert err_text.startswith("Error: could not connect to database:")
    assert "check network/DNS and DATABASE_URL" in err_text
    assert "Traceback" not in err_text


def test_cli_query_operational_error_keeps_traceback(monkeypatch):
    query_error = _op_error(Exception("canceling statement due to statement timeout"))
    monkeypatch.setattr(cli, "_main", MagicMock(side_effect=query_error))

    with pytest.raises(OperationalError):
        cli.main()


def test_cli_other_exceptions_and_system_exit_pass_through(monkeypatch):
    monkeypatch.setattr(cli, "_main", MagicMock(side_effect=ValueError("nope")))
    with pytest.raises(ValueError, match="nope"):
        cli.main()

    monkeypatch.setattr(cli, "_main", MagicMock(side_effect=SystemExit(2)))
    with pytest.raises(SystemExit) as err:
        cli.main()
    assert err.value.code == 2


def test_cli_preflights_connection_before_command(monkeypatch, capsys):
    fake_engine = MagicMock()
    build_engine = MagicMock(return_value=fake_engine)
    ensure = MagicMock(
        side_effect=DatabaseConnectionError("could not connect to database: DNS down")
    )
    monkeypatch.setattr(db, "build_engine", build_engine)
    monkeypatch.setattr(db, "ensure_connection", ensure)
    monkeypatch.setattr(
        cli,
        "get_settings",
        lambda db_override=None: SimpleNamespace(
            require_database_url=lambda: "postgresql://app@host/db"
        ),
    )
    monkeypatch.setattr(sys, "argv", ["alphadesk", "health"])

    with pytest.raises(SystemExit) as err:
        cli.main()

    assert err.value.code == 1
    build_engine.assert_called_once_with("postgresql://app@host/db")
    ensure.assert_called_once_with(fake_engine)
    assert "Error: could not connect to database: DNS down" in capsys.readouterr().err


def test_cli_light_command_skips_db_preflight(monkeypatch):
    build_engine = MagicMock()
    ensure = MagicMock()
    monkeypatch.setattr(db, "build_engine", build_engine)
    monkeypatch.setattr(db, "ensure_connection", ensure)
    monkeypatch.setattr(cli, "get_settings", lambda db_override=None: SimpleNamespace())

    fake_revalidate = ModuleType("alphadesk.ops.revalidate")
    fake_revalidate.notify_web_revalidate = lambda settings, cmd: {"sent": True}
    monkeypatch.setitem(sys.modules, "alphadesk.ops.revalidate", fake_revalidate)
    monkeypatch.setattr(sys, "argv", ["alphadesk", "revalidate-web"])

    cli.main()  # returns normally

    build_engine.assert_not_called()
    ensure.assert_not_called()


# ------------------------------------------------------------- hostaddr pre-resolve

def _fake_getaddrinfo(monkeypatch, infos):
    monkeypatch.setattr(db.socket, "getaddrinfo", lambda *a, **k: infos)


def test_resolve_hostaddr_prefers_ipv4(monkeypatch):
    _fake_getaddrinfo(monkeypatch, [
        (socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("2406:da18::1", 5432, 0, 0)),
        (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("18.136.225.198", 5432)),
    ])
    url = "postgresql+psycopg://u:p@ep-x.c-5.ap-southeast-1.aws.neon.tech/db?sslmode=require"
    assert db._resolve_hostaddr(url) == "18.136.225.198"


def test_resolve_hostaddr_ipv6_only(monkeypatch):
    _fake_getaddrinfo(monkeypatch, [
        (socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("2406:da18::1", 5432, 0, 0)),
    ])
    assert db._resolve_hostaddr("postgresql://u:p@host.example/db") == "2406:da18::1"


def test_resolve_hostaddr_skips_ip_and_existing_hostaddr(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("getaddrinfo should not be called")
    monkeypatch.setattr(db.socket, "getaddrinfo", boom)
    assert db._resolve_hostaddr("postgresql://u:p@18.136.225.198/db") is None
    assert db._resolve_hostaddr("postgresql://u:p@host.example/db?hostaddr=1.2.3.4") is None


def test_resolve_hostaddr_dns_failure_falls_back(monkeypatch):
    def fail(*a, **k):
        raise socket.gaierror(8, "nodename nor servname provided")
    monkeypatch.setattr(db.socket, "getaddrinfo", fail)
    assert db._resolve_hostaddr("postgresql://u:p@host.example/db") is None
