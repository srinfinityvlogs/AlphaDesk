"""Portable local backups and restores for AlphaDesk (ops_v1.0).

The archive is a single gzip-compressed JSON Lines file written to ``data/backups/``:

* first line  ``{"_header": {"format": "alphadesk-jsonl-v1", "created_at": ..., "tables": [...]}}``
* data lines  ``{"t": "<table>", "r": [<values in header column order>]}`` written table by table
  in foreign-key-safe order (parents first)
* last line   ``{"_footer": {"row_counts": {...}, "total_rows": N, ...}}``

Restores stream the file back inside one transaction, convert dates/datetimes by column type,
insert with ``ON CONFLICT DO NOTHING`` (or delete existing rows first with ``replace=True``)
and reset Postgres serial sequences. The archive excludes nothing from the database schema:
it is a complete logical snapshot, independent of the local PostgreSQL client version.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import logging
import math
import os
import time
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable, Iterator

from sqlalchemy import JSON, Date, DateTime, Integer, inspect, select, text
from sqlalchemy.engine import Engine

from alphadesk.calendar_seed import now_ist
from alphadesk.config import IST, Settings
from alphadesk.db import init_schema, upsert_rows
from alphadesk.models import Base, DataSource
from alphadesk.pipeline import _log_run_end, _log_run_start, _update_freshness

logger = logging.getLogger(__name__)

LogFn = Callable[[str], None] | None
BACKUP_FORMAT = "alphadesk-jsonl-v1"
BACKUP_PREFIX = "alphadesk-backup-"
BACKUP_SUFFIX = ".jsonl.gz"
BACKUP_KEY = "ops_backups"
OPS_VERSION = "ops_v1.0"
OPS_SOURCE_CODE = "ALPHADESK_OPS"
_MAX_BIND_PARAMS = 30000


def _log(log: LogFn, msg: str) -> None:
    logger.info(msg)
    if log is not None:
        log(msg)


def backup_dir(settings: Settings) -> Path:
    return settings.data_dir / "backups"


def _json_default(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).hex()
    return str(value)


def _row_for_json(values: tuple[Any, ...]) -> list[Any]:
    out: list[Any] = []
    for v in values:
        if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
            out.append(None)
        elif isinstance(v, (datetime, date)):
            out.append(v.isoformat())
        else:
            out.append(v)
    return out


def _probe_columns(engine: Engine, table_name: str) -> list[str]:
    with engine.connect() as conn:
        res = conn.exec_driver_sql(f'SELECT * FROM "{table_name}" LIMIT 0')
        return list(res.keys())


def _stream_table(engine: Engine, table_name: str, batch_size: int = 5000) -> Iterator[tuple[Any, ...]]:
    """Stream every row of a table without buffering the whole result in memory."""
    if engine.dialect.name == "postgresql":
        raw = engine.raw_connection()
        try:
            pg = raw.driver_connection
            cur = pg.cursor(name=f"alphadesk_backup_{table_name}")
            try:
                cur.itersize = batch_size
                cur.execute(f'SELECT * FROM "{table_name}"')
                for rec in cur:
                    yield tuple(rec)
            finally:
                cur.close()
                pg.rollback()
        finally:
            raw.close()
        return

    with engine.connect() as conn:
        res = conn.exec_driver_sql(f'SELECT * FROM "{table_name}"')
        for row in res:
            yield tuple(row)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def backup_database(
    engine: Engine,
    settings: Settings,
    *,
    out_dir: Path | str | None = None,
    keep: int | None = None,
    tables: list[str] | None = None,
    log: LogFn = None,
) -> dict[str, Any]:
    """Write a gzipped JSONL archive of the database, prune old archives and record ops state."""
    t0 = time.monotonic()
    ts = now_ist()
    ops = settings.ops
    out = Path(out_dir) if out_dir is not None else backup_dir(settings)
    out.mkdir(parents=True, exist_ok=True)
    keep_n = int(ops.backup_keep if keep is None else keep)

    all_existing = set(inspect(engine).get_table_names())
    ordered = [t for t in Base.metadata.sorted_tables if t.name in all_existing]
    if tables:
        wanted = {t.strip() for t in tables if t.strip()}
        unknown = sorted(wanted - {t.name for t in ordered})
        if unknown:
            raise ValueError(f"Unknown or missing table(s): {', '.join(unknown)}")
        ordered = [t for t in ordered if t.name in wanted]
    if not ordered:
        raise RuntimeError("No AlphaDesk tables exist to back up. Run `alphadesk init-db` first.")

    stem = f"{BACKUP_PREFIX}{ts.strftime('%Y%m%d-%H%M%S')}"
    filename = f"{stem}{BACKUP_SUFFIX}"
    n = 2
    while (out / filename).exists():
        filename = f"{stem}-{n}{BACKUP_SUFFIX}"
        n += 1
    target = out / filename
    tmp = out / f".{filename}.tmp"

    # Probe physical column order once (SELECT * order may differ after additive ALTERs).
    table_cols: dict[str, list[str]] = {t.name: _probe_columns(engine, t.name) for t in ordered}

    # Log run start (separate short transaction so a failed backup still leaves a FAILED run).
    def _ops_source_id(conn: Any) -> int | None:
        return conn.execute(select(DataSource.source_id).where(DataSource.code == OPS_SOURCE_CODE)).scalar_one_or_none()

    with engine.begin() as conn:
        src_id = _ops_source_id(conn)
        run_id = _log_run_start(conn, src_id, "backup", ts.date())

    counts: dict[str, int] = {}
    total_rows = 0
    try:
        with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=6, newline="\n") as fh:
            header = {
                "_header": {
                    "format": BACKUP_FORMAT,
                    "created_at": ts.isoformat(),
                    "app": settings.app_name,
                    "dialect": engine.dialect.name,
                    "tables": [{"name": t.name, "columns": table_cols[t.name]} for t in ordered],
                }
            }
            fh.write(json.dumps(header, ensure_ascii=False, separators=(",", ":"), default=_json_default) + "\n")
            is_sqlite = engine.dialect.name == "sqlite"
            for table in ordered:
                cols = table_cols[table.name]
                # Raw SQLite reads return JSON columns as TEXT; decode them so the archive stores
                # real JSON values (Postgres drivers already return parsed JSON).
                json_idx = (
                    [i for i, c in enumerate(cols) if isinstance(table.c[c].type, JSON)] if is_sqlite else []
                )
                n = 0
                for row in _stream_table(engine, table.name):
                    if len(row) != len(cols):
                        raise RuntimeError(
                            f"Column count mismatch on {table.name}: expected {len(cols)}, got {len(row)}"
                        )
                    values = _row_for_json(row)
                    for i in json_idx:
                        if isinstance(values[i], str):
                            try:
                                values[i] = json.loads(values[i])
                            except ValueError:
                                pass
                    line = json.dumps(
                        {"t": table.name, "r": values},
                        ensure_ascii=False,
                        separators=(",", ":"),
                        default=_json_default,
                    )
                    fh.write(line + "\n")
                    n += 1
                counts[table.name] = n
                total_rows += n
                _log(log, f"backup: {table.name} → {n:,} row(s)")
            footer = {
                "_footer": {
                    "row_counts": counts,
                    "total_rows": total_rows,
                    "table_count": len(ordered),
                    "duration_ms": int((time.monotonic() - t0) * 1000),
                    "created_at": ts.isoformat(),
                }
            }
            fh.write(json.dumps(footer, ensure_ascii=False, separators=(",", ":")) + "\n")
        os.replace(tmp, target)
    except Exception as exc:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        try:
            with engine.begin() as conn:
                _log_run_end(conn, run_id, t0, "FAILED", error_message=f"{type(exc).__name__}: {exc}")
        except Exception:  # noqa: BLE001
            logger.exception("Could not record failed backup run")
        raise

    size_bytes = target.stat().st_size
    digest = _sha256_file(target)

    # Retention: keep the newest N archives in this directory (ordered by mtime, then name).
    def _archives() -> list[Path]:
        return sorted(
            (p for p in out.glob(f"{BACKUP_PREFIX}*{BACKUP_SUFFIX}") if p.is_file()),
            key=lambda p: (p.stat().st_mtime_ns, p.name),
        )

    archives = _archives()
    removed: list[str] = []
    if keep_n > 0 and len(archives) > keep_n:
        for old in archives[: len(archives) - keep_n]:
            try:
                old.unlink()
                removed.append(old.name)
            except OSError:
                logger.warning("Could not prune old backup %s", old)
    kept = [p.name for p in _archives()]

    duration_s = round(time.monotonic() - t0, 3)
    details: dict[str, Any] = {
        "formula_version": OPS_VERSION,
        "format": BACKUP_FORMAT,
        "latest_backup_at": ts.isoformat(),
        "file": filename,
        "size_bytes": size_bytes,
        "size_mb": round(size_bytes / 1048576.0, 2),
        "total_rows": total_rows,
        "table_count": len(ordered),
        "row_counts": counts,
        "sha256": digest,
        "duration_s": duration_s,
        "kept_archives": kept,
        "retention_keep": keep_n,
        "remote_sync": False,
        "restore_command": f"alphadesk restore data/backups/{filename} --replace --yes",
        "note": (
            "Portable gzipped JSONL logical backup stored in data/backups/ on the configured "
            "runner (local Mac or instabox box; gitignored, never uploaded). Remote sync is "
            "not configured."
        ),
    }

    with engine.begin() as conn:
        src_id = _ops_source_id(conn)
        _log_run_end(conn, run_id, t0, "SUCCESS", rows_in=total_rows)
        _update_freshness(
            conn,
            BACKUP_KEY,
            "Ops · Local Backups (ops_v1.0)",
            src_id,
            "Current",
            "Weekly (Cloudflare Worker → instabox weekly task: alphadesk backup)",
            latest_data_date=ts.date(),
            row_count=total_rows,
            warning_count=0,
            details=details,
            succeeded=True,
        )

    return {
        "file": filename,
        "path": str(target),
        "size_bytes": size_bytes,
        "sha256": digest,
        "total_rows": total_rows,
        "row_counts": counts,
        "kept": kept,
        "removed": removed,
        "duration_s": duration_s,
        "run_id": run_id,
    }


# ---------------------------------------------------------------------------
# Restore
# ---------------------------------------------------------------------------


def _convert_value(column: Any, value: Any) -> Any:
    if value is None:
        return None
    ctype = column.type
    if isinstance(ctype, DateTime):
        if isinstance(value, str):
            dt = datetime.fromisoformat(value)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=IST)
            return dt
        return value
    if isinstance(ctype, Date):
        if isinstance(value, str):
            return date.fromisoformat(value[:10])
        return value
    return value


def _reset_postgres_sequences(conn: Any, tables: list[Any]) -> list[str]:
    reset: list[str] = []
    for table in tables:
        pk_cols = list(table.primary_key.columns)
        if len(pk_cols) != 1:
            continue
        col = pk_cols[0]
        if not isinstance(col.type, Integer):
            continue
        seq = conn.execute(
            text("SELECT pg_get_serial_sequence(:t, :c)"), {"t": table.name, "c": col.name}
        ).scalar_one_or_none()
        if not seq:
            continue
        conn.execute(
            text(
                f'SELECT setval(:seq, COALESCE((SELECT MAX("{col.name}") FROM "{table.name}"), 1), '
                f'(SELECT MAX("{col.name}") FROM "{table.name}") IS NOT NULL)'
            ),
            {"seq": seq},
        )
        reset.append(f"{table.name}.{col.name}")
    return reset


def restore_backup(
    engine: Engine,
    archive_path: Path | str,
    *,
    replace: bool = False,
    log: LogFn = None,
) -> dict[str, Any]:
    """Restore an archive written by ``backup_database`` into the engine's database.

    With ``replace=True`` rows of every table present in the archive are deleted first (children
    before parents) inside the same transaction as the inserts. Default mode is additive and
    ignores primary-key conflicts, so it can top up a fresh or partially restored database.
    """
    t0 = time.monotonic()
    path = Path(archive_path)
    if not path.exists():
        raise FileNotFoundError(f"Backup archive not found: {path}")

    init_schema(engine)

    with gzip.open(path, "rt", encoding="utf-8") as fh:
        first = fh.readline()
        try:
            header_obj = json.loads(first)
        except json.JSONDecodeError as exc:
            raise ValueError("Not an AlphaDesk backup archive (invalid header line).") from exc
        header = header_obj.get("_header") if isinstance(header_obj, dict) else None
        if not isinstance(header, dict) or header.get("format") != BACKUP_FORMAT:
            raise ValueError(f"Unsupported backup format: {header.get('format') if isinstance(header, dict) else 'missing'}")
        entries = header.get("tables")
        if not isinstance(entries, list) or not entries:
            raise ValueError("Backup header does not list any tables.")

        plan: list[dict[str, Any]] = []
        for entry in entries:
            name = entry.get("name")
            cols = entry.get("columns")
            if not isinstance(name, str) or not isinstance(cols, list) or not cols:
                raise ValueError("Malformed table entry in backup header.")
            table = Base.metadata.tables.get(name)
            if table is None:
                raise ValueError(f"Unknown AlphaDesk table in backup: {name}")
            missing_cols = [c for c in cols if c not in table.c]
            if missing_cols:
                raise ValueError(f"Archive columns missing from current schema for {name}: {', '.join(missing_cols)}")
            pk_cols = [c.name for c in table.primary_key.columns]
            chunk = max(25, min(1000, _MAX_BIND_PARAMS // max(1, len(cols))))
            plan.append(
                {
                    "name": name,
                    "cols": cols,
                    "table": table,
                    "pk": pk_cols,
                    "chunk": chunk,
                }
            )

        by_name = {p["name"]: p for p in plan}
        row_counts: dict[str, int] = {p["name"]: 0 for p in plan}
        footer: dict[str, Any] | None = None
        pending: list[dict[str, Any]] = []
        pending_table: dict[str, Any] | None = None
        total = 0

        def flush(conn: Any) -> None:
            nonlocal pending
            if not pending or pending_table is None:
                pending = []
                return
            table = pending_table["table"]
            if pending_table["pk"]:
                upsert_rows(
                    conn,
                    table,
                    pending,
                    conflict_cols=pending_table["pk"],
                    update_cols=[],
                    chunk_size=pending_table["chunk"],
                )
            else:
                conn.execute(table.insert(), pending)
            pending = []

        with engine.begin() as conn:
            if replace:
                for p in reversed(plan):
                    conn.execute(p["table"].delete())
                _log(log, f"restore: cleared {len(plan)} table(s) before loading")
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                obj = json.loads(line)
                if "_footer" in obj:
                    footer = obj["_footer"]
                    continue
                if "_header" in obj:
                    raise ValueError("Archive contains more than one header line.")
                tname = obj.get("t")
                values = obj.get("r")
                p = by_name.get(tname)
                if p is None or not isinstance(values, list):
                    raise ValueError(f"Unexpected record in archive: {str(line)[:120]}")
                if len(values) != len(p["cols"]):
                    raise ValueError(
                        f"Column count mismatch for {tname}: archive header has {len(p['cols'])}, row has {len(values)}"
                    )
                if pending_table is not p:
                    flush(conn)
                    pending_table = p
                columns = p["table"].c
                row = {
                    col: _convert_value(columns[col], val)
                    for col, val in zip(p["cols"], values, strict=True)
                }
                pending.append(row)
                row_counts[tname] += 1
                total += 1
                if len(pending) >= p["chunk"]:
                    flush(conn)
                    _log(log, f"restore: {tname} → {row_counts[tname]:,} row(s) read")
            flush(conn)

            if footer is None:
                raise ValueError("Backup archive is incomplete (missing footer line).")
            expected_total = int(footer.get("total_rows", total))
            footer_counts = footer.get("row_counts") or {}
            if total != expected_total or any(
                int(footer_counts.get(name, -1)) != cnt for name, cnt in row_counts.items()
            ):
                raise ValueError(
                    f"Backup archive is incomplete or corrupt: read {total} rows, footer expects {expected_total}."
                )

            sequences: list[str] = []
            if engine.dialect.name == "postgresql":
                sequences = _reset_postgres_sequences(conn, [p["table"] for p in plan])

    duration_s = round(time.monotonic() - t0, 3)
    _log(log, f"restore: loaded {total:,} row(s) across {len(plan)} table(s) in {duration_s}s (replace={replace})")
    return {
        "path": str(path),
        "tables": len(plan),
        "rows_read": total,
        "row_counts": row_counts,
        "replaced": replace,
        "sequences_reset": sequences,
        "duration_s": duration_s,
    }
