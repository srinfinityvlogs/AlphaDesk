"""One-time 20-year cold-archive backfill (ZSTD Parquet) for Phase 6 studies.

Sources
-------
* **Indices:** official Nifty Indices historical-data API (price OHLC for 33 core indices).
* **Equities:** Yahoo Finance daily history via ``yfinance`` for the *current* active NSE
  mainboard universe stored in ``stocks``.  ``Close`` is split/bonus adjusted; ``Adj Close``
  also adjusts for dividends.  Delisted, merged and renamed symbols are missing — this is the
  survivorship-bias limitation disclosed on every study.

The archive lives under ``data/parquet/`` (git-ignored, local only).  Raw API batch responses
are cached under ``data/raw/`` so an interrupted backfill resumes without re-downloading.
"""

from __future__ import annotations

import json
import logging
import math
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Callable

import pandas as pd
import yfinance as yf
from sqlalchemy import select
from sqlalchemy.engine import Engine

from alphadesk.collectors.nse_indices import (
    NIFTY_HISTORY_BACKFILL_NAMES,
    _fetch_nifty_history_json,
    _slug,
    parse_nifty_history_json,
)
from alphadesk.calendar_seed import now_ist
from alphadesk.config import Settings
from alphadesk.models import Stock

logger = logging.getLogger(__name__)

EQUITY_PARQUET = "equity_prices_20y.parquet"
INDEX_PARQUET = "index_history_20y.parquet"
MANIFEST_FILE = "research_manifest.json"

EQUITY_COLUMNS = ["symbol", "date", "open", "high", "low", "close", "adj_close", "volume"]
INDEX_COLUMNS = ["index_symbol", "index_name", "date", "open", "high", "low", "close"]

LogFn = Callable[[str], None] | None


def _log(log: LogFn, msg: str) -> None:
    logger.info(msg)
    if log is not None:
        log(msg)


def _zstd_write(df: pd.DataFrame, path: Path) -> None:
    """Atomically write a ZSTD Parquet file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    df.to_parquet(tmp, index=False, compression="zstd", engine="pyarrow")
    tmp.replace(path)


def _sha256(path: Path) -> str:
    import hashlib

    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def archive_paths(settings: Settings) -> dict[str, Path]:
    base = settings.parquet_dir
    return {
        "equity": base / EQUITY_PARQUET,
        "index": base / INDEX_PARQUET,
        "manifest": base / MANIFEST_FILE,
    }


def load_manifest(settings: Settings) -> dict[str, Any] | None:
    p = archive_paths(settings)["manifest"]
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text())
    except (ValueError, OSError):
        return None


def archive_ready(settings: Settings) -> bool:
    paths = archive_paths(settings)
    return paths["equity"].exists() and paths["index"].exists() and paths["manifest"].exists()


# ---------------------------------------------------------------------------
# Official Nifty Indices 20Y history
# ---------------------------------------------------------------------------


def build_index_archive(
    settings: Settings,
    start: date,
    end: date,
    *,
    log: LogFn = None,
) -> dict[str, Any]:
    """Fetch official Nifty Indices OHLC history for the 33 core indices and write Parquet."""
    raw_dir = settings.raw_dir
    frames: list[pd.DataFrame] = []
    ok: list[str] = []
    failed: dict[str, str] = {}
    for i, name in enumerate(NIFTY_HISTORY_BACKFILL_NAMES, 1):
        symbol = _slug(name)
        try:
            raw, cached = _fetch_nifty_history_json(name, start, end, raw_dir)
            rows = parse_nifty_history_json(raw)
            if not rows:
                raise ValueError("no usable rows")
            df = pd.DataFrame(rows).rename(columns={"trade_date": "date"})
            df["index_symbol"] = symbol
            df["index_name"] = name
            frames.append(df[INDEX_COLUMNS])
            ok.append(name)
            if i % 8 == 0 or i == len(NIFTY_HISTORY_BACKFILL_NAMES):
                _log(log, f"indices [{i}/{len(NIFTY_HISTORY_BACKFILL_NAMES)}] fetched (cache={cached})")
        except Exception as exc:  # noqa: BLE001 - one bad index must not fail the archive
            failed[name] = str(exc)[:200]
            _log(log, f"indices FAILED {name}: {str(exc)[:140]}")
        time.sleep(0.1)

    if not frames:
        raise RuntimeError("No index history could be downloaded")
    all_df = pd.concat(frames, ignore_index=True)
    all_df["date"] = pd.to_datetime(all_df["date"]).dt.date
    for col in ("open", "high", "low", "close"):
        all_df[col] = pd.to_numeric(all_df[col], errors="coerce")
    all_df = (
        all_df.dropna(subset=["date", "close"])
        .loc[lambda d: d["close"] > 0]
        .drop_duplicates(["index_symbol", "date"], keep="last")
        .sort_values(["index_symbol", "date"])
        .reset_index(drop=True)
    )
    path = archive_paths(settings)["index"]
    _zstd_write(all_df, path)
    return {
        "rows": int(len(all_df)),
        "indices": int(all_df["index_symbol"].nunique()),
        "start": str(all_df["date"].min()),
        "end": str(all_df["date"].max()),
        "failed": failed,
        "ok": len(ok),
        "path": str(path),
        "bytes": int(path.stat().st_size),
        "sha256": _sha256(path),
    }


# ---------------------------------------------------------------------------
# Yahoo Finance 20Y equity history (current active universe)
# ---------------------------------------------------------------------------


def _parse_yf_wide(df: pd.DataFrame, requested: list[str], batch_symbols: list[str]) -> tuple[pd.DataFrame, list[str], list[str]]:
    """Convert a yfinance ``group_by='ticker'`` frame into long rows for NSE symbols."""
    out: list[pd.DataFrame] = []
    fetched: list[str] = []
    failed: list[str] = []
    if df is None or len(df) == 0:
        return pd.DataFrame(columns=EQUITY_COLUMNS), fetched, list(batch_symbols)
    level0 = set(df.columns.get_level_values(0)) if isinstance(df.columns, pd.MultiIndex) else set()
    for nse_sym in requested:
        yf_sym = f"{nse_sym}.NS"
        if yf_sym not in level0:
            failed.append(nse_sym)
            continue
        sub = df[yf_sym].copy()
        if not isinstance(sub, pd.DataFrame) or sub.empty or "Close" not in sub.columns:
            failed.append(nse_sym)
            continue
        sub = sub.dropna(subset=["Close"])
        if sub.empty:
            failed.append(nse_sym)
            continue
        close = pd.to_numeric(sub["Close"], errors="coerce")
        sub = sub.loc[close.notna() & (close > 0)]
        if sub.empty:
            failed.append(nse_sym)
            continue
        dates = pd.to_datetime(sub.index, errors="coerce")
        if getattr(dates, "tz", None) is not None:
            dates = dates.tz_convert("Asia/Kolkata").tz_localize(None)
        rec = pd.DataFrame(
            {
                "symbol": nse_sym,
                "date": dates.date,
                "open": pd.to_numeric(sub.get("Open"), errors="coerce"),
                "high": pd.to_numeric(sub.get("High"), errors="coerce"),
                "low": pd.to_numeric(sub.get("Low"), errors="coerce"),
                "close": close.reindex(sub.index),
                "adj_close": pd.to_numeric(sub.get("Adj Close", sub["Close"]), errors="coerce"),
                "volume": pd.to_numeric(sub.get("Volume", 0), errors="coerce").fillna(0),
            }
        )
        rec = rec.dropna(subset=["close"])
        if rec.empty:
            failed.append(nse_sym)
            continue
        out.append(rec)
        fetched.append(nse_sym)
    if not out:
        return pd.DataFrame(columns=EQUITY_COLUMNS), fetched, failed
    return pd.concat(out, ignore_index=True), fetched, failed


def _normalise_batch(df: pd.DataFrame) -> pd.DataFrame:
    if df.empty:
        return pd.DataFrame(columns=EQUITY_COLUMNS)
    df = df.copy()
    df["date"] = pd.to_datetime(df["date"]).dt.date
    for col in ("open", "high", "low", "close", "adj_close", "volume"):
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df = df.dropna(subset=["symbol", "date", "close"])
    df = df.loc[df["close"] > 0]
    return df[EQUITY_COLUMNS].drop_duplicates(["symbol", "date"], keep="last")


def _download_batch(symbols: list[str], start: date, end: date) -> tuple[pd.DataFrame, list[str], list[str]]:
    yf_syms = [f"{s}.NS" for s in symbols]
    df = yf.download(
        yf_syms,
        start=start.isoformat(),
        end=(end + timedelta(days=1)).isoformat(),
        interval="1d",
        auto_adjust=False,
        actions=False,
        progress=False,
        threads=True,
        group_by="ticker",
    )
    return _parse_yf_wide(df, symbols, symbols)


def _fetch_cached_batches(
    symbols: list[str],
    start: date,
    end: date,
    raw_root: Path,
    prefix: str,
    batch_size: int,
    refresh: bool,
    log: LogFn,
) -> tuple[list[pd.DataFrame], list[str], int, int]:
    """Fetch symbols in cached batches; returns frames, missing symbols, calls, cache hits."""
    frames: list[pd.DataFrame] = []
    missing: list[str] = []
    calls = 0
    hits = 0
    total_batches = math.ceil(len(symbols) / batch_size) if symbols else 0
    for i in range(total_batches):
        batch = symbols[i * batch_size : (i + 1) * batch_size]
        p = raw_root / f"{prefix}_{i:03d}.parquet"
        meta_p = raw_root / f"{prefix}_{i:03d}.json"
        if p.exists() and meta_p.exists() and not refresh:
            try:
                df = pd.read_parquet(p)
                df = _normalise_batch(df)
                meta = json.loads(meta_p.read_text())
                got = set(df["symbol"].unique()) if not df.empty else set()
                frames.append(df)
                missing.extend([s for s in meta.get("requested", batch) if s not in got])
                hits += 1
                continue
            except Exception:  # noqa: BLE001 - corrupt cache: refetch
                logger.warning("Cache unreadable for %s; refetching", p)
        if refresh and p.exists():
            # Reuse our on-disk copy to avoid a total re-download; caller explicitly refreshes
            # only when needed. ``refresh`` here forces a new network call.
            pass
        df, fetched, failed = _download_batch(batch, start, end)
        calls += 1
        _zstd_write(df, p)
        meta_p.write_text(
            json.dumps(
                {
                    "requested": batch,
                    "fetched": fetched,
                    "failed": failed,
                    "fetched_at": now_ist().isoformat(),
                },
                indent=1,
            )
        )
        frames.append(df)
        missing.extend(failed)
        if (i + 1) % 5 == 0 or i + 1 == total_batches:
            _log(
                log,
                f"equities batches [{i + 1}/{total_batches}] · got {len(fetched)}/{len(batch)} · missing so far {len(missing)}",
            )
        time.sleep(0.15)
    return frames, missing, calls, hits


def build_equity_archive(
    engine: Engine,
    settings: Settings,
    start: date,
    end: date,
    *,
    batch_size: int | None = None,
    limit: int | None = None,
    refresh: bool = False,
    retry_missing: bool = True,
    log: LogFn = None,
) -> dict[str, Any]:
    """Backfill 20Y yfinance history for currently active NSE mainboard stocks -> Parquet."""
    bs = batch_size or settings.research.yahoo_batch_size
    with engine.connect() as conn:
        rows = conn.execute(
            select(Stock.symbol)
            .where(Stock.is_active.is_(True))
            .order_by(Stock.stock_id)
        ).all()
    symbols = [r.symbol for r in rows if r.symbol]
    if limit:
        symbols = symbols[:limit]
    if not symbols:
        raise RuntimeError("No active stocks in the database to backfill")

    raw_root = settings.raw_dir / "yahoo_history" / "batches"
    raw_root.mkdir(parents=True, exist_ok=True)
    _log(log, f"equity backfill: {len(symbols)} active symbols, {start} → {end}, batch={bs}")

    frames, missing, calls, hits = _fetch_cached_batches(
        symbols, start, end, raw_root, "batch", bs, refresh, log
    )

    if retry_missing and missing:
        _log(log, f"retrying {len(missing)} missing symbols in smaller batches")
        retry_root = settings.raw_dir / "yahoo_history" / "retry"
        retry_root.mkdir(parents=True, exist_ok=True)
        rf, still_missing, r_calls, r_hits = _fetch_cached_batches(
            missing, start, end, retry_root, "retry", max(8, bs // 4), refresh, log
        )
        frames.extend(rf)
        calls += r_calls
        hits += r_hits
        missing = still_missing

    if not frames:
        raise RuntimeError("No equity history could be fetched from Yahoo Finance")

    all_df = pd.concat(frames, ignore_index=True)
    all_df = _normalise_batch(all_df)
    all_df = all_df.loc[(all_df["date"] >= start) & (all_df["date"] <= end)]
    all_df = all_df.sort_values(["symbol", "date"]).reset_index(drop=True)
    path = archive_paths(settings)["equity"]
    _zstd_write(all_df, path)

    # Optional sanity check: how many last closes match stored hot DB close (same session)?
    coverage = all_df.groupby("symbol")["date"].agg(["min", "max", "count"])
    stats = {
        "rows": int(len(all_df)),
        "symbols": int(all_df["symbol"].nunique()),
        "requested": len(symbols),
        "missing": sorted(missing),
        "missing_count": len(missing),
        "start": str(all_df["date"].min()),
        "end": str(all_df["date"].max()),
        "network_calls": calls,
        "cache_hits": hits,
        "path": str(path),
        "bytes": int(path.stat().st_size),
        "sha256": _sha256(path),
        "median_sessions_per_symbol": float(coverage["count"].median()) if len(coverage) else 0,
        "symbols_with_3y_plus": int((coverage["count"] >= 750).sum()),
    }
    _log(
        log,
        f"equity archive written: {stats['rows']:,} rows · {stats['symbols']}/{stats['requested']} symbols · "
        f"{stats['start']} → {stats['end']} · {stats['bytes'] / 1e6:.1f} MB",
    )
    return stats


def backfill_history(
    engine: Engine,
    settings: Settings,
    *,
    years: int | None = None,
    as_of: date | None = None,
    limit: int | None = None,
    batch_size: int | None = None,
    refresh: bool = False,
    skip_indices: bool = False,
    skip_equities: bool = False,
    log: LogFn = None,
) -> dict[str, Any]:
    """Build (or refresh) the local 20Y ZSTD Parquet archive and manifest."""
    end = as_of or now_ist().date()
    n_years = years or settings.research.history_years
    try:
        start = end.replace(year=end.year - n_years)
    except ValueError:  # 29 Feb
        start = end.replace(year=end.year - n_years, day=28)
    paths = archive_paths(settings)
    paths["manifest"].parent.mkdir(parents=True, exist_ok=True)
    previous = load_manifest(settings) or {}

    out: dict[str, Any] = {"start": str(start), "end": str(end), "built_at": now_ist().isoformat()}
    if not skip_indices:
        idx = build_index_archive(settings, start, end, log=log)
        out["indices"] = idx
    else:
        out["indices"] = previous.get("indices")
    if not skip_equities:
        eq = build_equity_archive(
            engine,
            settings,
            start,
            end,
            batch_size=batch_size,
            limit=limit,
            refresh=refresh,
            log=log,
        )
        out["equities"] = eq
    else:
        out["equities"] = previous.get("equities")

    out["source_notes"] = {
        "indices": "Nifty Indices historical-data API (official OHLC, price index)",
        "equities": "Yahoo Finance via yfinance (Close split-adjusted; Adj Close dividend-adjusted)",
        "survivorship": (
            "Equity universe is the current active NSE mainboard list; delisted, merged and renamed "
            "symbols are absent. Studies are survivorship-biased and not investable."
        ),
        "archive_format": "Parquet + ZSTD (pyarrow), local only; summaries are persisted in Postgres",
    }
    out["formula_version"] = settings.research.formula_version
    paths["manifest"].write_text(json.dumps(out, indent=2, default=str))
    return out
