"""Sector composites, strength ranks and RRG approximation (sector_v1.0).

Everything here is deterministic and price/index based. Formula summary (also in
DATA_AVAILABILITY.md / /methodology):

- Stock-sector composite: equal-weight daily return of active mapped member stocks, chained
  from 100. Adjusted closes (split/bonus verified) are used; a suspended stock-day is carried
  at its last price (0% return). Stock-days flagged as unverified ANOMALY_REVIEW are excluded
  from the composite return, advances/declines and strongest-stock pick until verified.
- ``ret_1d`` = composite 1-session return in %. ``ret_4w`` = 20-session composite return in %.
- ``pct_above_50dma`` = share of members with a valid 50-session SMA and close above it, in %.
- RRG (open approximation, NOT the proprietary RRG® formula):
    RS            = 100 × (entity_close / benchmark_close)
    RS-Ratio      = EMA_smooth(100 × RS / SMA_slow(RS))
    RS-Momentum   = EMA_smooth(100 × RS-Ratio[t] / RS-Ratio[t-1])
    Daily:  slow = 50 sessions, smooth = 15 sessions
    Weekly: slow = 10 weeks,    smooth = 3 weeks
    Leading (>=100, >=100) · Weakening (>=100, <100) · Lagging (<100, <100) ·
    Improving (<100, >=100)
- ``rank_pos`` ranks sectors (1 = strongest) by RS-Ratio within the same
  (trade_date, benchmark, timeframe). ``rank_change_15d`` = rank 15 daily sessions earlier minus
  current rank (positive = moved up); null for weekly rows.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from datetime import date
import math
from typing import Any

import numpy as np
import pandas as pd

SECTOR_FORMULA_VERSION = "sector_v1.0"
SECTOR_RET_4W_SESSIONS = 20
RANK_CHANGE_SESSIONS = 15
THIN_SECTOR_MEMBERS = 5
TIMEFRAMES: tuple[str, ...] = ("daily", "weekly")
RRG_WINDOWS: dict[str, tuple[int, int]] = {"daily": (50, 15), "weekly": (10, 3)}
RRG_QUADRANTS: tuple[str, ...] = ("Leading", "Weakening", "Lagging", "Improving")

# NSE industry sector code -> the closest official Nifty sectoral index, only where a clear
# one-to-one match exists in the tracked/backfilled set. Sectors without an exact index stay NULL.
SECTOR_INDEX_LINKS: dict[str, str] = {
    "AUTOMOBILE_AND_AUTO_COMPONENTS": "NIFTY_AUTO",
    "CHEMICALS": "NIFTY_CHEMICALS",
    "CONSUMER_DURABLES": "NIFTY_CONSUMER_DURABLES",
    "FINANCIAL_SERVICES": "NIFTY_FINANCIAL_SERVICES",
    "FAST_MOVING_CONSUMER_GOODS": "NIFTY_FMCG",
    "HEALTHCARE": "NIFTY_HEALTHCARE_INDEX",
    "INFORMATION_TECHNOLOGY": "NIFTY_IT",
    "MEDIA_ENTERTAINMENT_PUBLICATION": "NIFTY_MEDIA",
    "METALS_MINING": "NIFTY_METAL",
    "OIL_GAS_CONSUMABLE_FUELS": "NIFTY_OIL_GAS",
    "REALTY": "NIFTY_REALTY",
}


def _clean_day(val: Any) -> date:
    if isinstance(val, date) and not isinstance(val, pd.Timestamp):
        return val
    if isinstance(val, pd.Timestamp):
        return val.date()
    return pd.Timestamp(val).date()


def _safe_float(val: Any, digits: int = 4) -> float | None:
    if val is None:
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, digits)


def _safe_int(val: Any) -> int | None:
    if val is None:
        return None
    if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
        return None
    if pd.isna(val):
        return None
    return int(val)


def classify_rrg_quadrants(rs_ratio: pd.Series, rs_momentum: pd.Series) -> pd.Series:
    """Map RRG coordinates to Leading / Weakening / Lagging / Improving (NaN -> None)."""
    ratio = pd.to_numeric(rs_ratio, errors="coerce")
    momentum = pd.to_numeric(rs_momentum, errors="coerce")
    out = pd.Series(None, index=ratio.index, dtype="object")
    ok = ratio.notna() & momentum.notna()
    out.loc[ok & (ratio >= 100.0) & (momentum >= 100.0)] = "Leading"
    out.loc[ok & (ratio >= 100.0) & (momentum < 100.0)] = "Weakening"
    out.loc[ok & (ratio < 100.0) & (momentum < 100.0)] = "Lagging"
    out.loc[ok & (ratio < 100.0) & (momentum >= 100.0)] = "Improving"
    return out


def compute_sector_composites(
    prices_df: pd.DataFrame,
    members_df: pd.DataFrame,
    calendar: Iterable[date],
    excluded_stock_dates: Iterable[tuple[int, date]] | None = None,
    ret_4w_sessions: int = SECTOR_RET_4W_SESSIONS,
) -> pd.DataFrame:
    """Build equal-weight sector composites and daily breadth metrics from stock prices.

    prices_df: columns ``stock_id, trade_date, adj_close``.
    members_df: active mapped stocks with columns ``stock_id, sector_id, symbol``.
    calendar: ordered trading dates (e.g. NIFTY_500 index dates).
    excluded_stock_dates: (stock_id, trade_date) pairs flagged unverified ANOMALY_REVIEW.

    Returns one row per (sector_id, trade_date) with columns:
      sector_id, trade_date, close, ret_1d, ret_4w, advances, declines, unchanged,
      pct_above_50dma, eligible_50dma, members, strongest_symbol, strongest_ret_1d
    """
    empty_cols = [
        "sector_id", "trade_date", "close", "ret_1d", "ret_4w", "advances", "declines",
        "unchanged", "pct_above_50dma", "eligible_50dma", "members", "strongest_symbol",
        "strongest_ret_1d",
    ]
    if prices_df is None or prices_df.empty or members_df is None or members_df.empty:
        return pd.DataFrame(columns=empty_cols)

    cal_idx = pd.DatetimeIndex(sorted({pd.Timestamp(d).normalize() for d in calendar}), name="trade_date")
    if len(cal_idx) == 0:
        return pd.DataFrame(columns=empty_cols)

    members = (
        members_df[["stock_id", "sector_id", "symbol"]]
        .dropna(subset=["stock_id", "sector_id"])
        .drop_duplicates("stock_id")
        .copy()
    )
    members["stock_id"] = members["stock_id"].astype(int)
    members["sector_id"] = members["sector_id"].astype(int)

    prices = prices_df[["stock_id", "trade_date", "adj_close"]].copy()
    prices["stock_id"] = prices["stock_id"].astype(int)
    prices["trade_date"] = pd.to_datetime(prices["trade_date"]).dt.normalize()
    prices["adj_close"] = pd.to_numeric(prices["adj_close"], errors="coerce")
    prices = prices.dropna(subset=["adj_close"])

    excluded_by_stock: dict[int, list[pd.Timestamp]] = {}
    for sid, dt in excluded_stock_dates or ():
        excluded_by_stock.setdefault(int(sid), []).append(pd.Timestamp(dt).normalize())

    frames: list[pd.DataFrame] = []
    price_groups = {int(k): g for k, g in prices.groupby("stock_id", sort=False)}

    for sector_id, sec_members in members.groupby("sector_id", sort=True):
        ids = [int(x) for x in sec_members["stock_id"].tolist()]
        symbols = {int(r.stock_id): str(r.symbol) for r in sec_members.itertuples(index=False)}
        panels = []
        for sid in ids:
            g = price_groups.get(sid)
            if g is None or g.empty:
                panels.append(pd.Series(np.nan, index=cal_idx, name=sid, dtype="float64"))
                continue
            s = g.groupby("trade_date")["adj_close"].last().reindex(cal_idx).astype("float64")
            s.name = sid
            panels.append(s)
        raw = pd.concat(panels, axis=1)
        raw = raw.reindex(columns=ids)
        traded = raw.notna()
        filled = raw.ffill()
        returns = filled.pct_change(fill_method=None)

        # Exclude unverified anomaly stock-days from all calculations for that day.
        for sid in ids:
            bad = excluded_by_stock.get(sid)
            if not bad:
                continue
            bad_idx = [d for d in bad if d in returns.index]
            if bad_idx and sid in returns.columns:
                returns.loc[bad_idx, sid] = np.nan

        any_ret = returns.notna().any(axis=1)
        comp_ret = returns.mean(axis=1, skipna=True).where(any_ret, np.nan)
        comp_close = 100.0 * (1.0 + comp_ret.fillna(0.0)).cumprod()
        ret_1d = comp_ret * 100.0
        ret_4w = (comp_close / comp_close.shift(ret_4w_sessions) - 1.0) * 100.0

        traded_ret = returns.where(traded)
        advances = (traded_ret > 0).sum(axis=1).astype(int)
        declines = (traded_ret < 0).sum(axis=1).astype(int)
        unchanged = (traded_ret == 0).sum(axis=1).astype(int)

        sma_50 = filled.rolling(50, min_periods=50).mean()
        eligible_mask = sma_50.notna() & filled.notna()
        eligible_50dma = eligible_mask.sum(axis=1).astype(int)
        above_50 = ((filled > sma_50) & eligible_mask).sum(axis=1).astype(int)
        pct_above_50dma = np.where(
            eligible_50dma > 0,
            (above_50 / eligible_50dma.replace(0, np.nan)) * 100.0,
            np.nan,
        )

        has_traded = traded_ret.notna().any(axis=1)
        max_ret = traded_ret.max(axis=1, skipna=True)
        strongest_id = pd.Series(None, index=cal_idx, dtype="object")
        if has_traded.any():
            idx = traded_ret.loc[has_traded].idxmax(axis=1, skipna=True)
            strongest_id.loc[has_traded] = idx.map(symbols)
        strongest_ret = max_ret * 100.0

        frames.append(
            pd.DataFrame(
                {
                    "sector_id": sector_id,
                    "trade_date": [ts.date() for ts in cal_idx],
                    "close": comp_close.round(4).to_numpy(),
                    "ret_1d": ret_1d.round(4).to_numpy(),
                    "ret_4w": ret_4w.round(4).to_numpy(),
                    "advances": advances.to_numpy(),
                    "declines": declines.to_numpy(),
                    "unchanged": unchanged.to_numpy(),
                    "pct_above_50dma": pd.Series(pct_above_50dma, index=cal_idx).round(4).to_numpy(),
                    "eligible_50dma": eligible_50dma.to_numpy(),
                    "members": len(ids),
                    "strongest_symbol": strongest_id.to_numpy(),
                    "strongest_ret_1d": strongest_ret.round(4).to_numpy(),
                }
            )
        )

    if not frames:
        return pd.DataFrame(columns=empty_cols)
    out = pd.concat(frames, ignore_index=True)
    # Normalise NaN to None-friendly object values only where needed by callers.
    return out


def compute_rrg_series(
    entity_close: pd.Series,
    benchmark_close: pd.Series,
    timeframe: str = "daily",
) -> pd.DataFrame:
    """Compute the AlphaDesk RRG approximation series for one entity vs one benchmark.

    Input series are indexed by trade date. Weekly mode resamples to the last common trading
    session of each W-FRI week before applying the 10-week SMA + 3-week EMA windows. Daily mode
    uses the 50-session SMA + 15-session EMA windows on daily closes.

    Returns a DataFrame indexed by the actual trade date of each bar (Timestamp) with columns
    ``rs, rs_ratio, rs_momentum, quadrant``. Warm-up rows are NaN/None rather than back-filled.
    """
    if timeframe not in RRG_WINDOWS:
        raise ValueError(f"Unsupported RRG timeframe: {timeframe!r}")

    e = pd.Series(entity_close).copy()
    b = pd.Series(benchmark_close).copy()
    if e.empty or b.empty:
        return pd.DataFrame(columns=["rs", "rs_ratio", "rs_momentum", "quadrant"])
    e.index = pd.to_datetime(e.index).normalize()
    b.index = pd.to_datetime(b.index).normalize()
    e = pd.to_numeric(e, errors="coerce").dropna()
    b = pd.to_numeric(b, errors="coerce").dropna()
    e = e[~e.index.duplicated(keep="last")].sort_index()
    b = b[~b.index.duplicated(keep="last")].sort_index()

    df = pd.DataFrame({"entity": e, "benchmark": b}).dropna()
    if df.empty:
        return pd.DataFrame(columns=["rs", "rs_ratio", "rs_momentum", "quadrant"])
    df = df[df["benchmark"] > 0].sort_index()
    if df.empty:
        return pd.DataFrame(columns=["rs", "rs_ratio", "rs_momentum", "quadrant"])

    if timeframe == "weekly":
        week = df.index.to_period("W-FRI")
        df = df.groupby(week, sort=True).tail(1).sort_index()
        df = df[~df.index.duplicated(keep="last")]

    slow, smooth = RRG_WINDOWS[timeframe]
    rs = 100.0 * df["entity"] / df["benchmark"]
    sma = rs.rolling(slow, min_periods=slow).mean()
    normalized = 100.0 * rs / sma
    rs_ratio = normalized.ewm(span=smooth, adjust=False, min_periods=smooth).mean()
    momentum_raw = 100.0 * rs_ratio / rs_ratio.shift(1)
    rs_momentum = momentum_raw.ewm(span=smooth, adjust=False, min_periods=smooth).mean()

    out = pd.DataFrame(
        {
            "rs": rs.round(4),
            "rs_ratio": rs_ratio.round(4),
            "rs_momentum": rs_momentum.round(4),
        },
        index=df.index,
    )
    out["quadrant"] = classify_rrg_quadrants(out["rs_ratio"], out["rs_momentum"])
    out.index.name = "trade_date"
    return out


def add_rank_positions_and_shift(
    rows: pd.DataFrame,
    rank_change_sessions: int = RANK_CHANGE_SESSIONS,
) -> pd.DataFrame:
    """Add ``rank_pos`` and ``rank_change_15d`` to long sector metric rows.

    Required columns: sector_id, trade_date, benchmark_index_id, timeframe, rs_ratio.
    rank_pos = 1 for the highest RS-Ratio in the same (trade_date, benchmark, timeframe);
    ties share the best rank (method='min'). rank_change_15d = rank 15 daily rows earlier
    minus current rank (positive = improved); null for weekly rows or warm-up.
    """
    df = rows.copy()
    if df.empty:
        df["rank_pos"] = pd.Series(dtype="Int64")
        df["rank_change_15d"] = pd.Series(dtype="Int64")
        return df

    df["trade_date"] = pd.to_datetime(df["trade_date"]).dt.normalize()
    df["rs_ratio"] = pd.to_numeric(df["rs_ratio"], errors="coerce")
    df["rank_pos"] = pd.Series(pd.NA, index=df.index, dtype="Int64")

    for _, group in df.groupby(["trade_date", "benchmark_index_id", "timeframe"], sort=False):
        valid = group["rs_ratio"].notna()
        if not valid.any():
            continue
        ranks = group.loc[valid, "rs_ratio"].rank(ascending=False, method="min").astype("int64")
        df.loc[ranks.index, "rank_pos"] = ranks.astype("Int64")

    df = df.sort_values(["sector_id", "benchmark_index_id", "timeframe", "trade_date"]).copy()
    grouped = df.groupby(["sector_id", "benchmark_index_id", "timeframe"], sort=False)
    prev_rank = grouped["rank_pos"].shift(rank_change_sessions)
    change = (prev_rank.astype("Float64") - df["rank_pos"].astype("Float64")).round(0)
    is_daily = df["timeframe"] == "daily"
    df["rank_change_15d"] = change.where(is_daily & prev_rank.notna() & df["rank_pos"].notna())
    df["rank_change_15d"] = df["rank_change_15d"].astype("Int64")
    df["trade_date"] = pd.to_datetime(df["trade_date"]).dt.date
    return df


def to_db_record(row: Mapping[str, Any], int_cols: tuple[str, ...], float_cols: tuple[str, ...]) -> dict[str, Any]:
    """Convert a pandas row mapping into DB-safe primitives (None instead of NaN/NA)."""
    rec: dict[str, Any] = {}
    for k, v in row.items():
        if k in int_cols:
            rec[k] = _safe_int(v)
        elif k in float_cols:
            rec[k] = _safe_float(v)
        elif isinstance(v, (pd.Timestamp,)):
            rec[k] = v.date()
        elif v is None or (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
            rec[k] = None
        elif v is pd.NA:
            rec[k] = None
        else:
            rec[k] = v
    return rec
