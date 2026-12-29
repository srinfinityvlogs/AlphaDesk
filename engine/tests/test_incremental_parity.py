"""Parity: incremental (windowed + seeded) recompute vs full-history recompute.

Batch B loads each stock's trailing 800 rows and upserts only the last N
sessions. These tests assert the written sessions' values are identical to a
full-history computation, including pct_from_ath / weekly loaded-history high
(seeded from pre-window aggregates) and a split restating adj_factor.
"""

from datetime import date, timedelta

import numpy as np
import pandas as pd

from alphadesk.calcs.breadth import compute_breadth_rows
from alphadesk.calcs.indicators import compute_indicators_frame
from alphadesk.calcs.sectors import compute_rrg_series, compute_sector_composites

WINDOW = 800
WRITE = 5
N_STOCKS = 60
N_SESSIONS = 900


def _panel() -> pd.DataFrame:
    rng = np.random.default_rng(42)
    days = []
    cur = date(2023, 1, 2)
    while len(days) < N_SESSIONS:
        if cur.weekday() < 5:
            days.append(cur)
        cur += timedelta(days=1)
    rows = []
    for sid in range(1, N_STOCKS + 1):
        drift = rng.normal(0.0004, 0.0006)
        rets = rng.normal(drift, 0.015, N_SESSIONS)
        adj = 100.0 * np.cumprod(1.0 + rets)
        # Stock 1: 5:1 split ex-date at session 850 — raw prices jump x5,
        # adj_factor 0.2 before ex-date keeps the adjusted series continuous.
        adj_factor = np.ones(N_SESSIONS)
        if sid == 1:
            adj_factor[:850] = 0.2
        raw_close = adj / adj_factor
        for i, d in enumerate(days):
            c = float(raw_close[i])
            rows.append(
                {
                    "stock_id": sid,
                    "trade_date": d,
                    "open": c * 0.999,
                    "high": c * 1.01,
                    "low": c * 0.99,
                    "close": c,
                    "prev_close": float(raw_close[i - 1]) if i else c,
                    "volume": float(rng.integers(10_000, 500_000)),
                    "traded_value_cr": float(rng.uniform(1, 50)),
                    "adj_factor": float(adj_factor[i]),
                }
            )
    return pd.DataFrame(rows)


def _window_and_seed(panel: pd.DataFrame):
    panel = panel.sort_values(["stock_id", "trade_date"]).copy()
    panel["rn"] = panel.groupby("stock_id").cumcount(ascending=False) + 1
    window = panel[panel["rn"] <= WINDOW].drop(columns="rn")
    pre = panel[panel["rn"] > WINDOW].copy()
    pre["adj_high"] = pre["high"] * pre["adj_factor"]
    seed = {
        int(sid): (float(g["adj_high"].max()), int(len(g)), min(26, int(len(g)) // 5))
        for sid, g in pre.groupby("stock_id")
    }
    return window, seed


NUMERIC_COLS = [
    "adj_close", "ret_1d", "ret_1w", "ret_1m", "ret_3m", "ret_6m", "ret_12m",
    "ret_10d", "sma_10", "sma_20", "sma_50", "sma_200", "ema_10", "ema_20",
    "ema_21", "ema_50", "rsi_14", "rs_rank", "at20_cr", "pct_from_52wh",
    "pct_from_ath", "vol_ratio_20", "gap_pct", "range_10d_pct",
    "range_30d_pct", "range_60d_pct",
]


def test_indicator_parity_last_write_sessions():
    panel = _panel()
    full = compute_indicators_frame(panel)
    window, seed = _window_and_seed(panel)
    incr = compute_indicators_frame(window, ath_seed=seed)

    last_dates = sorted(full["trade_date"].unique())[-WRITE:]
    f = full[full["trade_date"].isin(last_dates)].sort_values(["stock_id", "trade_date"]).reset_index(drop=True)
    i = incr[incr["trade_date"].isin(last_dates)].sort_values(["stock_id", "trade_date"]).reset_index(drop=True)
    assert len(f) == len(i) == N_STOCKS * WRITE
    for col in NUMERIC_COLS:
        np.testing.assert_allclose(
            i[col].to_numpy(dtype=float), f[col].to_numpy(dtype=float),
            rtol=1e-6, atol=1e-6, equal_nan=True, err_msg=col,
        )
    assert (i["stage"] == f["stage"]).all()
    assert (i["is_nh_52w"] == f["is_nh_52w"]).all()
    def _norm(v):
        # DB record builder maps None/NaN/empty to NULL; compare at that level.
        if v is None or (isinstance(v, float) and np.isnan(v)):
            return None
        return tuple(v) if isinstance(v, (list, tuple)) else v

    for col in ("setup_flags", "weekly_setup_flags", "is_weekly_inside"):
        assert [_norm(v) for v in i[col]] == [_norm(v) for v in f[col]], col


def test_breadth_parity_last_write_sessions():
    panel = _panel()
    full = compute_indicators_frame(panel)
    window, seed = _window_and_seed(panel)
    incr = compute_indicators_frame(window, ath_seed=seed)
    meta = pd.DataFrame(
        {
            "stock_id": range(1, N_STOCKS + 1),
            "amfi_category": ["Large"] * N_STOCKS,
            "cap_source": ["AMFI"] * N_STOCKS,
            "sector_name": ["Test"] * N_STOCKS,
            "is_etf_or_reit": [False] * N_STOCKS,
        }
    )
    last_dates = sorted(full["trade_date"].unique())[-WRITE:]
    empty_idx = pd.DataFrame(columns=["symbol", "trade_date", "close"])
    f_rows = compute_breadth_rows(full[full["trade_date"].isin(last_dates)], meta, empty_idx)
    i_rows = compute_breadth_rows(incr[incr["trade_date"].isin(last_dates)], meta, empty_idx)
    assert len(f_rows) == len(i_rows) == WRITE
    for fr, ir in zip(f_rows, i_rows):
        for key, val in fr.items():
            if isinstance(val, float):
                assert ir[key] == val or abs(ir[key] - val) < 1e-6, key
            else:
                assert ir[key] == val, key


def test_sector_composite_and_rrg_parity_with_rescale():
    panel = _panel()
    panel["adj_close"] = panel["close"] * panel["adj_factor"]
    members = pd.DataFrame(
        {
            "stock_id": range(1, N_STOCKS + 1),
            "sector_id": [1 + (s % 3) for s in range(1, N_STOCKS + 1)],
            "symbol": [f"S{s}" for s in range(1, N_STOCKS + 1)],
        }
    )
    all_dates = sorted(panel["trade_date"].unique())
    full_comp = compute_sector_composites(panel, members, all_dates)
    window_dates = all_dates[-WINDOW:]
    win_panel = panel[panel["trade_date"].isin(window_dates)]
    win_comp = compute_sector_composites(win_panel, members, window_dates)

    # Benchmark: synthetic index over all dates.
    rng = np.random.default_rng(7)
    bench = pd.Series(
        1000.0 * np.cumprod(1.0 + rng.normal(0.0003, 0.008, len(all_dates))),
        index=pd.DatetimeIndex(all_dates),
    )

    for sid in (1, 2, 3):
        f = full_comp[full_comp["sector_id"] == sid].set_index(pd.to_datetime(full_comp.loc[full_comp["sector_id"] == sid, "trade_date"]))
        w = win_comp[win_comp["sector_id"] == sid].set_index(pd.to_datetime(win_comp.loc[win_comp["sector_id"] == sid, "trade_date"]))
        last = pd.DatetimeIndex(all_dates[-WRITE:])
        for col in ("ret_1d", "ret_4w", "pct_above_50dma", "advances", "declines"):
            np.testing.assert_allclose(
                w.loc[last, col].to_numpy(dtype=float),
                f.loc[last, col].to_numpy(dtype=float),
                rtol=1e-6, atol=1e-6, equal_nan=True, err_msg=f"sector {sid} {col}",
            )
        # Rescale windowed composite to full level via stored-RS anchor
        # (~100 sessions before write window), as pipeline does.
        anchor = pd.Timestamp(all_dates[-WRITE - 100])
        stored_rs = 100.0 * float(f.loc[anchor, "close"]) / float(bench.loc[anchor])
        scale = (stored_rs * float(bench.loc[anchor]) / 100.0) / float(w.loc[anchor, "close"])
        w_close = w["close"].astype(float) * scale
        f_rrg = compute_rrg_series(f["close"].astype(float), bench, "daily")
        w_rrg = compute_rrg_series(w_close, bench.loc[pd.Timestamp(window_dates[0]):], "daily")
        for col in ("rs", "rs_ratio", "rs_momentum"):
            np.testing.assert_allclose(
                w_rrg.loc[last, col].to_numpy(dtype=float),
                f_rrg.loc[last, col].to_numpy(dtype=float),
                rtol=1e-4, atol=1e-4, equal_nan=True, err_msg=f"sector {sid} rrg {col}",
            )
        assert (w_rrg.loc[last, "quadrant"] == f_rrg.loc[last, "quadrant"]).all()
