"""Parity/behavior tests for sector compute, Yahoo parallelism, CA overlap."""

from __future__ import annotations

import threading
import time
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd
import pytest

from alphadesk.calcs.sectors import (
    compute_rrg_batch,
    compute_rrg_series,
    compute_sector_composites,
)
from alphadesk.pipeline import _ca_post_move_overlap, _yahoo_fetch_stream


def _panel(seed=11, n_stocks=60, n_days=160, n_sectors=4):
    rng = np.random.default_rng(seed)
    cal = pd.bdate_range("2026-01-05", periods=n_days)
    members = pd.DataFrame(
        {
            "stock_id": range(1, n_stocks + 1),
            "sector_id": [1 + (i % n_sectors) for i in range(n_stocks)],
            "symbol": [f"S{i}" for i in range(n_stocks)],
        }
    )
    rets = rng.normal(0, 0.02, (n_days, n_stocks))
    px = 100 * np.exp(np.cumsum(rets, axis=0))
    # split-like drop, suspensions (missing rows), late listing
    px[100:, 0] /= 5.0
    mask = rng.random((n_days, n_stocks)) < 0.03
    mask[:80, 1] = True
    prices = pd.DataFrame(
        {
            "stock_id": np.repeat(np.arange(1, n_stocks + 1), n_days),
            "trade_date": np.tile(cal, n_stocks),
            "adj_close": px.T.ravel(),
        }
    )[~mask.T.ravel()]
    return prices, members, list(cal)


def _reference_composites(prices_df, members_df, calendar, excluded=()):
    """Pre-optimization per-sector panel implementation (reference)."""
    cal_idx = pd.DatetimeIndex(sorted({pd.Timestamp(d).normalize() for d in calendar}))
    members = members_df.drop_duplicates("stock_id").copy()
    prices = prices_df.copy()
    prices["trade_date"] = pd.to_datetime(prices["trade_date"]).dt.normalize()
    excluded_by_stock: dict[int, list] = {}
    for sid, dt in excluded:
        excluded_by_stock.setdefault(int(sid), []).append(pd.Timestamp(dt).normalize())
    price_groups = {int(k): g for k, g in prices.groupby("stock_id", sort=False)}
    frames = []
    for sector_id, sec_members in members.groupby("sector_id", sort=True):
        ids = [int(x) for x in sec_members["stock_id"]]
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
        raw = pd.concat(panels, axis=1).reindex(columns=ids)
        traded = raw.notna()
        filled = raw.ffill()
        returns = filled.pct_change(fill_method=None)
        for sid in ids:
            bad = [d for d in excluded_by_stock.get(sid, []) if d in returns.index]
            if bad:
                returns.loc[bad, sid] = np.nan
        any_ret = returns.notna().any(axis=1)
        comp_ret = returns.mean(axis=1, skipna=True).where(any_ret, np.nan)
        comp_close = 100.0 * (1.0 + comp_ret.fillna(0.0)).cumprod()
        traded_ret = returns.where(traded)
        sma_50 = filled.rolling(50, min_periods=50).mean()
        eligible_mask = sma_50.notna() & filled.notna()
        eligible = eligible_mask.sum(axis=1).astype(int)
        above = ((filled > sma_50) & eligible_mask).sum(axis=1).astype(int)
        pct = np.where(eligible > 0, (above / eligible.replace(0, np.nan)) * 100.0, np.nan)
        has_traded = traded_ret.notna().any(axis=1)
        strongest = pd.Series(None, index=cal_idx, dtype="object")
        if has_traded.any():
            strongest.loc[has_traded] = traded_ret.loc[has_traded].idxmax(axis=1).map(symbols)
        frames.append(
            pd.DataFrame(
                {
                    "sector_id": sector_id,
                    "trade_date": [ts.date() for ts in cal_idx],
                    "close": comp_close.round(4).to_numpy(),
                    "ret_1d": (comp_ret * 100).round(4).to_numpy(),
                    "ret_4w": ((comp_close / comp_close.shift(20) - 1) * 100).round(4).to_numpy(),
                    "advances": (traded_ret > 0).sum(axis=1).astype(int).to_numpy(),
                    "declines": (traded_ret < 0).sum(axis=1).astype(int).to_numpy(),
                    "unchanged": (traded_ret == 0).sum(axis=1).astype(int).to_numpy(),
                    "pct_above_50dma": pd.Series(pct, index=cal_idx).round(4).to_numpy(),
                    "eligible_50dma": eligible.to_numpy(),
                    "members": len(ids),
                    "strongest_symbol": strongest.to_numpy(),
                    "strongest_ret_1d": (traded_ret.max(axis=1) * 100).round(4).to_numpy(),
                }
            )
        )
    return pd.concat(frames, ignore_index=True)


def test_composites_parity_vs_reference():
    prices, members, cal = _panel()
    excluded = {(3, cal[50].date()), (7, cal[51].date())}
    got = compute_sector_composites(prices, members, cal, excluded_stock_dates=excluded)
    exp = _reference_composites(prices, members, cal, excluded)
    pd.testing.assert_frame_equal(
        got.reset_index(drop=True), exp.reset_index(drop=True), check_dtype=False
    )


@pytest.mark.parametrize("timeframe", ["daily", "weekly"])
def test_rrg_batch_parity_vs_series(timeframe):
    rng = np.random.default_rng(3)
    cal = pd.bdate_range(end="2026-12-29", periods=300)
    bench = pd.Series(
        100 * np.exp(np.cumsum(rng.normal(0, 0.01, 900))),
        index=pd.bdate_range(end=cal[-1], periods=900),
    )
    ents = pd.DataFrame(
        {i: 100 * np.exp(np.cumsum(rng.normal(0, 0.012, 300))) for i in range(12)},
        index=cal,
    )
    ents.loc[cal[100:106], 3] = np.nan  # gappy -> fallback path
    ents.loc[cal[:40], 4] = np.nan  # late start
    batch = compute_rrg_batch(ents, bench, timeframe)
    for col in ents.columns:
        single = compute_rrg_series(ents[col], bench, timeframe)
        part = batch[batch["entity_id"] == col].set_index("trade_date")
        exp = single.copy()
        exp.index = [d.date() for d in exp.index]
        joined = part.join(exp, suffixes=("", "_exp"), how="outer")
        for c in ("rs", "rs_ratio", "rs_momentum"):
            diff = (joined[c] - joined[f"{c}_exp"]).abs().max()
            assert pd.isna(diff) or diff == 0.0, (timeframe, col, c, diff)
        assert (joined["quadrant"].fillna("") == joined["quadrant_exp"].fillna("")).all()


def test_yahoo_stream_order_concurrency_and_spacing():
    syms = [f"S{i}" for i in range(12)]
    sym_map = {s: i + 1 for i, s in enumerate(syms)}
    starts: list[float] = []
    lock = threading.Lock()
    active = [0]
    peak = [0]

    def fake(sym, today=None):
        with lock:
            starts.append(time.monotonic())
            active[0] += 1
            peak[0] = max(peak[0], active[0])
        time.sleep(0.12)
        with lock:
            active[0] -= 1
        return {"quarters": [], "sym": sym}

    out = list(_yahoo_fetch_stream(syms, sym_map, fake, today=date(2026, 12, 30), pause=0.05))
    assert [r[1] for r in out] == syms
    assert all(r[4] is None and r[3]["sym"] == r[1] for r in out)
    assert peak[0] > 1  # actually parallel
    gaps = np.diff(sorted(starts))
    # Starts are scheduled pause apart by the limiter; assert on the span /
    # median rather than the min gap (thread wake jitter compresses single gaps).
    assert np.median(gaps) >= 0.04
    assert (max(starts) - min(starts)) >= 0.05 * (len(syms) - 1) * 0.8


def test_yahoo_stream_errors_unknown_and_abort_close():
    syms = ["A", "UNKNOWN", "B", "C", "D", "E"]
    sym_map = {s: i + 1 for i, s in enumerate(syms) if s != "UNKNOWN"}
    calls: list[str] = []

    def fake(sym, today=None):
        calls.append(sym)
        if sym in ("B", "C"):
            raise RuntimeError("rate limited")
        return {"quarters": []}

    stream = _yahoo_fetch_stream(syms, sym_map, fake, today=date(2026, 12, 30), pause=0)
    seen = []
    for row in stream:
        seen.append(row)
        if row[1] == "C":  # simulate abort-on-streak consumer closing early
            stream.close()
            break
    assert [r[1] for r in seen] == ["A", "UNKNOWN", "B", "C"]
    assert seen[1][2] is None  # unknown symbol, no fetch
    assert isinstance(seen[2][4], RuntimeError)


def test_ca_post_move_overlap():
    ex = date(2026, 11, 16)
    ca = {1: [ex], 2: [date(2026, 6, 1)]}
    assert _ca_post_move_overlap(ca, [(1, datetime(2026, 11, 20, 18, 0))])
    assert _ca_post_move_overlap(ca, [(1, date(2026, 11, 10))])
    assert not _ca_post_move_overlap(ca, [(1, datetime(2026, 8, 1, 18, 0))])
    assert not _ca_post_move_overlap(ca, [(3, datetime(2026, 11, 16, 18, 0))])
    assert not _ca_post_move_overlap({}, [(1, datetime(2026, 11, 16, 18, 0))])
    assert not _ca_post_move_overlap(ca, [(1, None)])
