"""Vectorized daily technical indicators, swing setups & 5-stage classifier (ind_v1.1).

Everything is deterministic from split/bonus-adjusted prices. Formula summary (also in
DATA_AVAILABILITY.md and /methodology):

Returns
    ret_1d, ret_1w, ret_1m, ret_3m, ret_6m, ret_12m, ret_10d = pct change of adj_close over
    1, 5, 21, 63, 126, 252 and 10 sessions.
Averages
    sma_10/20/50/200 = simple moving average of adj_close (full window required).
    ema_10/20/21/50  = EMA of adj_close (span, min_periods = span).
RSI-14
    Wilder's smoothing (alpha = 1/14); flat windows → 50, only gains → 100.
RS rank (rs_rank)
    rs_raw = 0.4·ret_3m + 0.2·ret_6m + 0.2·ret_9m + 0.2·ret_12m.
    Cross-sectional percentile per trade_date: rank(pct=True) × 98 + 1 (1–99), only when at
    least 20 stocks have a valid score.
Turnover
    at20_cr = 20-session median traded value (₹ cr, min 5 sessions).
    vol_ratio_20 = volume / mean volume of the prior 20 sessions (min 10 prior sessions).
Highs & ranges
    is_nh_1m/3m/6m/52w = adj_high equals the rolling N-session high (inclusive, full window,
    range must be non-flat). pct_from_52wh = adj_close vs 52W (252-session) rolling high.
    pct_from_ath = adj_close vs expanding high of loaded history (min 20 sessions) — labelled
    "loaded-history high", NOT a lifetime high unless the full listing history is loaded.
    range_10d/30d/60d_pct = (rolling max adj_high − rolling min adj_low) / rolling mean
    adj_close × 100 over 10/30/60 sessions (base-tightness proxy).
    gap_pct = adj_open / prior adj_close − 1.

Daily swing setups (``setup_flags``; trend gate = close > SMA50 > SMA200)
    Tight base      trend gate, 10D range ≤ 8%, 30D range ≤ 15%, within 8% of 52W high
    Pullback 10 EMA trend gate, low ≤ 1.01×EMA10, close ≥ 0.985×EMA10, within 15% of 52W high
    Pullback 20 EMA trend gate, low ≤ 1.01×EMA20, close ≥ 0.985×EMA20, within 20% of 52W high
    Breakout        stage = Breakout and vol_ratio_20 ≥ 1.5
    Episodic pivot  (gap ≥ 4% or 1D return ≥ 7%), vol_ratio_20 ≥ 2.0, close in top 40% of the
                    day's range, close > SMA50

Weekly swing setups (``weekly_setup_flags``; Friday-anchored weekly bars from adjusted OHLCV,
the current partial week included; weekly trend gate = close > 30W SMA and 10W SMA > 30W SMA)
    Tight base      6-week range ≤ 12%, within 10% of loaded-history weekly high (min 26 weeks)
    Pullback 10 EMA low ≤ 1.02×EMA10(W), close ≥ 0.98×EMA10(W)
    Pullback 20 EMA low ≤ 1.02×EMA20(W), close ≥ 0.98×EMA20(W)
    Breakout        close ≥ prior 12-week high, volume ≥ 1.3× prior 10-week average, week up
    Episodic pivot  week ≥ +10%, volume ≥ 1.8× prior 10-week average, close > 30W SMA
    ``is_weekly_inside`` = latest weekly bar's high ≤ prior week's high AND low ≥ prior low.
Weekly flags are attached to the session that ends each week and carried forward inside the
following week until that week closes.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

SWING_SETUP_NAMES: tuple[str, ...] = (
    "Tight base",
    "Pullback 10 EMA",
    "Pullback 20 EMA",
    "Breakout",
    "Episodic pivot",
)



def _grouped(result: pd.Series) -> pd.Series:
    """Drop the group level from a groupby rolling/ewm/expanding result.

    ``groupby(...).rolling(...)`` (Cython) is several times faster than
    ``transform(lambda s: s.rolling(...))``, which rebuilds a Series per
    stock per indicator. Semantics are identical: windows are per-stock,
    row-based (missing sessions are simply absent rows), min_periods counts
    non-NaN values in the window.
    """
    return result.reset_index(level=0, drop=True)


def _shift_roll(
    series: pd.Series, keys: pd.Series, shift: int, win: int, min_periods: int, agg: str
) -> pd.Series:
    shifted = series.groupby(keys, sort=False).shift(shift)
    rolled = shifted.groupby(keys, sort=False).rolling(win, min_periods=min_periods)
    return _grouped(getattr(rolled, agg)())

def compute_wilder_rsi(close: pd.Series, period: int = 14) -> pd.Series:
    """Wilder's smoothed RSI-14, safely handling flat windows."""
    delta = close.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    avg_loss = loss.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()

    rsi = pd.Series(np.nan, index=close.index, dtype="float64")
    valid = avg_gain.notna() & avg_loss.notna()
    zero_loss = valid & (avg_loss == 0)
    pos_loss = valid & (avg_loss > 0)

    rs = avg_gain[pos_loss] / avg_loss[pos_loss]
    rsi.loc[pos_loss] = 100.0 - (100.0 / (1.0 + rs))
    rsi.loc[zero_loss & (avg_gain > 0)] = 100.0
    rsi.loc[zero_loss & (avg_gain == 0)] = 50.0
    return rsi


def classify_stage_vectorized(df: pd.DataFrame) -> pd.Series:
    """Classify each row (with >=200D history) into 5 deterministic trend stages.

    - Breakout: within 3% of 52W high, close > sma50 > sma200, positive day
    - Uptrend: close > sma50 > sma200 and close >= sma20
    - Pullback: sma50 > sma200 and close >= 0.95*sma200 (cooling off inside uptrend)
    - Downtrend: close < sma50 and (sma50 < sma200 or close < sma200)
    - Sideways: remaining rows with valid 200 DMA
    """
    stage = pd.Series(None, index=df.index, dtype="object")
    has_200 = df["sma_200"].notna() & df["sma_50"].notna() & df["sma_20"].notna()
    if not has_200.any():
        return stage

    c = df["adj_close"]
    s20 = df["sma_20"]
    s50 = df["sma_50"]
    s200 = df["sma_200"]
    pct_52wh = df["pct_from_52wh"]
    r1d = df["ret_1d"].fillna(0.0)

    stage.loc[has_200] = "Sideways"

    downtrend = has_200 & (c < s50) & ((s50 < s200) | (c < s200))
    stage.loc[downtrend] = "Downtrend"

    pullback = has_200 & (s50 > s200) & (c <= s50) & (c >= 0.95 * s200)
    stage.loc[pullback] = "Pullback"

    uptrend = has_200 & (c > s50) & (s50 > s200) & (c >= s20)
    stage.loc[uptrend] = "Uptrend"

    breakout = (
        has_200
        & pct_52wh.notna()
        & (pct_52wh >= -3.0)
        & (c > s50)
        & (s50 > s200)
        & (r1d > 0)
    )
    stage.loc[breakout] = "Breakout"
    return stage


def _flags_from_masks(index: pd.Index, items: list[tuple[str, pd.Series | np.ndarray]]) -> pd.Series:
    """Turn named boolean masks into a Series of lists (None where no setup holds)."""
    masks = [(name, np.asarray(mask.fillna(False) if isinstance(mask, pd.Series) else mask, dtype=bool)) for name, mask in items]
    n = len(index)
    any_mask = np.zeros(n, dtype=bool)
    for _, m in masks:
        any_mask |= m
    out = np.empty(n, dtype=object)
    out[:] = None
    hit_rows = np.flatnonzero(any_mask)
    if len(hit_rows):
        built = {int(i): [name for name, m in masks if m[i]] for i in hit_rows}
        for i in hit_rows:
            out[i] = built[int(i)]
    return pd.Series(out, index=index, dtype="object")


def _compute_daily_setup_flags(df: pd.DataFrame) -> pd.Series:
    c = df["adj_close"]
    low = df["adj_low"]
    high = df["adj_high"]
    s50 = df["sma_50"]
    s200 = df["sma_200"]
    e10 = df["ema_10"]
    e20 = df["ema_20"]
    pct52 = df["pct_from_52wh"]

    trend = (s50.notna()) & (s200.notna()) & (c > s50) & (s50 > s200)
    tight_base = trend & (df["range_10d_pct"] <= 8.0) & (df["range_30d_pct"] <= 15.0) & (pct52 >= -8.0)
    pull_10 = trend & (low <= e10 * 1.01) & (c >= e10 * 0.985) & (pct52 >= -15.0)
    pull_20 = trend & (low <= e20 * 1.01) & (c >= e20 * 0.985) & (pct52 >= -20.0)
    breakout = (df["stage"] == "Breakout") & (df["vol_ratio_20"] >= 1.5)
    day_range = (high - low).where((high - low) > 0)
    upper_ok = c >= (low + 0.6 * (high - low))
    episodic = (
        ((df["gap_pct"] >= 4.0) | (df["ret_1d"] >= 7.0))
        & (df["vol_ratio_20"] >= 2.0)
        & upper_ok
        & (s50.notna())
        & (c > s50)
    )
    # A zero-range day (high == low) still qualifies if the move/volume tests pass.
    episodic = episodic & (upper_ok | day_range.isna())
    return _flags_from_masks(
        df.index,
        [
            ("Tight base", tight_base),
            ("Pullback 10 EMA", pull_10),
            ("Pullback 20 EMA", pull_20),
            ("Breakout", breakout),
            ("Episodic pivot", episodic),
        ],
    )


def _compute_weekly_series(
    df: pd.DataFrame,
    weekly_seed: dict[int, tuple[float, int]] | None = None,
) -> pd.DataFrame:
    """Aggregate daily adjusted bars into Friday-anchored weekly bars per stock."""
    tmp = pd.DataFrame(
        {
            "stock_id": df["stock_id"].to_numpy(),
            "dt": pd.to_datetime(df["trade_date"]).to_numpy(),
            "adj_open": df["adj_open"].to_numpy(),
            "adj_high": df["adj_high"].to_numpy(),
            "adj_low": df["adj_low"].to_numpy(),
            "adj_close": df["adj_close"].to_numpy(),
            "volume": df["volume"].fillna(0).to_numpy(),
        }
    )
    tmp["week"] = tmp["dt"].dt.to_period("W-FRI")
    w = (
        tmp.groupby(["stock_id", "week"], sort=True)
        .agg(
            week_end=("dt", "max"),
            open=("adj_open", "first"),
            high=("adj_high", "max"),
            low=("adj_low", "min"),
            close=("adj_close", "last"),
            volume=("volume", "sum"),
        )
        .reset_index()
        .sort_values(["stock_id", "week"])
        .reset_index(drop=True)
    )
    g = w.groupby("stock_id", sort=False)
    w["sma_10"] = _grouped(g["close"].rolling(10, min_periods=10).mean())
    w["sma_30"] = _grouped(g["close"].rolling(30, min_periods=30).mean())
    w["ema_10"] = _grouped(g["close"].ewm(span=10, adjust=False, min_periods=10).mean())
    w["ema_20"] = _grouped(g["close"].ewm(span=20, adjust=False, min_periods=20).mean())
    prior_high_12 = _shift_roll(w["high"], w["stock_id"], 1, 12, 12, "max")
    avg_vol_10 = _shift_roll(w["volume"], w["stock_id"], 1, 10, 5, "mean")
    r_high_6 = _grouped(g["high"].rolling(6, min_periods=6).max())
    r_low_6 = _grouped(g["low"].rolling(6, min_periods=6).min())
    r_mean_6 = _grouped(g["close"].rolling(6, min_periods=6).mean())
    # Expanding weekly high, optionally seeded with the pre-window all-time high
    # (incremental recompute loads a trailing window; the seed keeps the
    # "loaded-history high" identical to a full-history computation).
    _exp_high = _grouped(g["high"].expanding().max())
    _week_no = g.cumcount() + 1
    if weekly_seed:
        _seed_high = w["stock_id"].map({k: v[0] for k, v in weekly_seed.items()})
        _seed_weeks = w["stock_id"].map({k: v[1] for k, v in weekly_seed.items()}).fillna(0)
        _exp_high = np.maximum(_exp_high, _seed_high.fillna(-np.inf))
        _week_no = _week_no + _seed_weeks.astype(int)
    high_since = _exp_high.where(_week_no >= 26)
    prior_high = g["high"].shift(1)
    prior_low = g["low"].shift(1)
    week_ret = g["close"].pct_change() * 100.0

    c = w["close"]
    high = w["high"]
    low = w["low"]
    s30 = w["sma_30"]
    e10 = w["ema_10"]
    e20 = w["ema_20"]
    vol_ratio = w["volume"] / avg_vol_10.where(avg_vol_10 > 0)
    range_6w = (r_high_6 - r_low_6) / r_mean_6.where(r_mean_6 > 0) * 100.0
    pct_high = (c / high_since.where(high_since > 0) - 1.0) * 100.0

    trend = (s30.notna()) & (w["sma_10"] > s30) & (c > s30)
    tight = trend & (range_6w <= 12.0) & (pct_high >= -10.0)
    pull_10 = trend & (low <= e10 * 1.02) & (c >= e10 * 0.98)
    pull_20 = trend & (low <= e20 * 1.02) & (c >= e20 * 0.98)
    breakout = trend & (c >= prior_high_12) & (vol_ratio >= 1.3) & (week_ret > 0)
    episodic = (week_ret >= 10.0) & (vol_ratio >= 1.8) & s30.notna() & (c > s30)
    w["weekly_setup_flags"] = _flags_from_masks(
        w.index,
        [
            ("Tight base", tight),
            ("Pullback 10 EMA", pull_10),
            ("Pullback 20 EMA", pull_20),
            ("Breakout", breakout),
            ("Episodic pivot", episodic),
        ],
    )
    inside = (high <= prior_high) & (low >= prior_low) & prior_high.notna() & prior_low.notna()
    w["is_weekly_inside"] = inside.fillna(False).astype(bool)
    return w[["stock_id", "week_end", "weekly_setup_flags", "is_weekly_inside"]]


def _attach_weekly_flags(
    df: pd.DataFrame,
    weekly_seed: dict[int, tuple[float, int]] | None = None,
) -> pd.DataFrame:
    """Map weekly flags onto daily rows (completed week + current partial week forward-filled)."""
    w = _compute_weekly_series(df, weekly_seed=weekly_seed)
    w = w.rename(columns={"week_end": "_dt"})
    # Sentinel () marks a completed week with no setups so ffill does not leak prior flags.
    w["weekly_setup_flags"] = w["weekly_setup_flags"].apply(lambda v: list(v) if v is not None else ())
    left = pd.DataFrame(
        {
            "_row": np.arange(len(df)),
            "stock_id": df["stock_id"].to_numpy(),
            "_dt": pd.to_datetime(df["trade_date"]).to_numpy(),
        }
    )
    merged = left.merge(w, on=["stock_id", "_dt"], how="left")
    merged = merged.sort_values(["stock_id", "_dt", "_row"], kind="mergesort")
    grp = merged.groupby("stock_id", sort=False)
    merged["weekly_setup_flags"] = grp["weekly_setup_flags"].ffill()
    merged["is_weekly_inside"] = grp["is_weekly_inside"].ffill()
    merged = merged.sort_values("_row", kind="mergesort")

    def _fix(v: object) -> object:
        if v is None or (isinstance(v, float) and np.isnan(v)):
            return None
        lst = list(v) if not isinstance(v, list) else v
        return lst if lst else None

    flags_out = merged["weekly_setup_flags"].map(_fix).to_numpy()
    inside_out = merged["is_weekly_inside"].to_numpy()
    out = df.copy()
    out["weekly_setup_flags"] = pd.Series(flags_out, index=df.index, dtype="object")
    out["is_weekly_inside"] = [
        None if (v is None or (isinstance(v, float) and np.isnan(v))) else bool(v) for v in inside_out
    ]
    return out


def compute_indicators_frame(
    prices_df: pd.DataFrame,
    ath_seed: dict[int, tuple[float, int, int]] | None = None,
) -> pd.DataFrame:
    """Compute adjusted indicators, swing setups and breadth helper flags for a panel of prices.

    Input columns required:
        stock_id, trade_date, open, high, low, close, prev_close, volume, traded_value_cr, adj_factor

    ``ath_seed`` optionally maps stock_id -> (all-time adj high before this frame,
    sessions before this frame, weeks before this frame). Incremental recompute
    loads only a trailing per-stock window; the seed keeps ``pct_from_ath`` and
    the weekly loaded-history high identical to a full-history computation.
    """
    if prices_df.empty:
        return pd.DataFrame()

    # The recompute price load is already ORDER BY stock_id, trade_date;
    # sorting 900k rows again is wasted work. Cheap monotonic check first.
    _sid = prices_df["stock_id"].to_numpy()
    _sorted = bool(
        len(_sid) < 2
        or (
            (_sid[1:] >= _sid[:-1]).all()
            and (
                pd.to_datetime(prices_df["trade_date"]).to_numpy()[1:]
                >= pd.to_datetime(prices_df["trade_date"]).to_numpy()[:-1]
            )[_sid[1:] == _sid[:-1]].all()
        )
    )
    df = (
        prices_df.reset_index(drop=True).copy()
        if _sorted
        else prices_df.sort_values(["stock_id", "trade_date"]).reset_index(drop=True).copy()
    )
    df["adj_factor"] = df["adj_factor"].fillna(1.0).astype("float64")
    df["adj_close"] = df["close"].astype("float64") * df["adj_factor"]
    df["adj_open"] = df["open"].astype("float64") * df["adj_factor"]
    df["adj_high"] = df["high"].astype("float64") * df["adj_factor"]
    df["adj_low"] = df["low"].astype("float64") * df["adj_factor"]

    # Use split/bonus-adjusted close for 1-day returns. NSE UDiFF PrvsClsgPric is the raw
    # prior close (NOT adjusted for splits/bonuses), so preferring it would report a -80%
    # crash on ex-dates. Exchange prev_close is only a fallback for a stock's first row.
    prv = df["prev_close"].astype("float64")
    raw_c = df["close"].astype("float64")
    g = df.groupby("stock_id", sort=False)

    adj_ret_1d = g["adj_close"].pct_change(1) * 100.0
    exch_ret_1d = np.where((prv.notna()) & (prv > 0), ((raw_c / prv) - 1.0) * 100.0, np.nan)
    df["ret_1d"] = adj_ret_1d.where(adj_ret_1d.notna(), exch_ret_1d)

    # Multi-day returns on adjusted close
    for label, win in (("ret_1w", 5), ("ret_1m", 21), ("ret_3m", 63), ("ret_6m", 126), ("ret_9m", 189), ("ret_12m", 252)):
        df[label] = g["adj_close"].pct_change(win) * 100.0

    # Also 10-day return for momentum thrust breadth
    df["ret_10d"] = g["adj_close"].pct_change(10) * 100.0

    # Gap %: adjusted open vs prior adjusted close
    df["gap_pct"] = (df["adj_open"] / g["adj_close"].shift(1) - 1.0) * 100.0

    # SMAs (require full window!)
    for win in (10, 20, 50, 200):
        df[f"sma_{win}"] = _grouped(g["adj_close"].rolling(win, min_periods=win).mean())

    # EMAs
    for span in (10, 20, 21, 50):
        df[f"ema_{span}"] = _grouped(
            g["adj_close"].ewm(span=span, adjust=False, min_periods=span).mean()
        )

    # Wilder RSI-14 (grouped EWM of gains/losses; identical seeding to
    # compute_wilder_rsi applied per stock)
    _delta = g["adj_close"].diff()
    _gain = _delta.clip(lower=0.0)
    _loss = (-_delta).clip(lower=0.0)
    _avg_gain = _grouped(
        _gain.groupby(df["stock_id"], sort=False)
        .ewm(alpha=1.0 / 14, adjust=False, min_periods=14)
        .mean()
    )
    _avg_loss = _grouped(
        _loss.groupby(df["stock_id"], sort=False)
        .ewm(alpha=1.0 / 14, adjust=False, min_periods=14)
        .mean()
    )
    _rsi = pd.Series(np.nan, index=df.index, dtype="float64")
    _valid = _avg_gain.notna() & _avg_loss.notna()
    _pos = _valid & (_avg_loss > 0)
    _rsi.loc[_pos] = 100.0 - (100.0 / (1.0 + _avg_gain[_pos] / _avg_loss[_pos]))
    _rsi.loc[_valid & (_avg_loss == 0) & (_avg_gain > 0)] = 100.0
    _rsi.loc[_valid & (_avg_loss == 0) & (_avg_gain == 0)] = 50.0
    df["rsi_14"] = _rsi

    # 20-day median turnover (₹ cr)
    df["at20_cr"] = _grouped(g["traded_value_cr"].rolling(20, min_periods=5).median())

    # Volume vs prior 20-session average (today excluded from the baseline)
    avg_vol_20 = _shift_roll(df["volume"], df["stock_id"], 1, 20, 10, "mean")
    df["vol_ratio_20"] = df["volume"] / avg_vol_20.where(avg_vol_20 > 0)

    # Rolling highs / lows (inclusive basis on adj_high / adj_low, requiring full window)
    # Require r_high > r_low so completely flat/suspended stocks never count as BOTH NH and NL.
    for label, win in (("1m", 21), ("3m", 63), ("6m", 126), ("52w", 252)):
        r_high = _grouped(g["adj_high"].rolling(win, min_periods=win).max())
        r_low = _grouped(g["adj_low"].rolling(win, min_periods=win).min())
        has_range = r_high.notna() & r_low.notna() & (r_high > r_low)
        df[f"is_nh_{label}"] = has_range & (df["adj_high"] >= r_high)
        df[f"is_nl_{label}"] = has_range & (df["adj_low"] <= r_low)
        if label == "52w":
            df["pct_from_52wh"] = np.where(
                r_high.notna() & (r_high > 0), ((df["adj_close"] / r_high) - 1.0) * 100.0, np.nan
            )

    # Loaded-history high (expanding max of adjusted highs, min 20 sessions). This is the
    # highest price since the start of loaded prices, NOT necessarily a lifetime high.
    _exp_ath = _grouped(g["adj_high"].expanding().max())
    _sess_no = g.cumcount() + 1
    if ath_seed:
        _seed_high = df["stock_id"].map({k: v[0] for k, v in ath_seed.items()})
        _seed_sess = df["stock_id"].map({k: v[1] for k, v in ath_seed.items()}).fillna(0)
        _exp_ath = np.maximum(_exp_ath, _seed_high.fillna(-np.inf))
        _sess_no = _sess_no + _seed_sess.astype(int)
    ath = _exp_ath.where(_sess_no >= 20)
    df["pct_from_ath"] = np.where(ath.notna() & (ath > 0), ((df["adj_close"] / ath) - 1.0) * 100.0, np.nan)

    # Base-tightness proxies: (N-session high − low) / N-session mean close × 100
    for win in (10, 30, 60):
        r_high = _grouped(g["adj_high"].rolling(win, min_periods=win).max())
        r_low = _grouped(g["adj_low"].rolling(win, min_periods=win).min())
        r_mean = _grouped(g["adj_close"].rolling(win, min_periods=win).mean())
        df[f"range_{win}d_pct"] = (r_high - r_low) / r_mean.where(r_mean > 0) * 100.0

    # Cross-sectional RS rank (1–99 percentile) using IBD-style weighted returns
    df["rs_raw"] = (
        0.4 * df["ret_3m"] + 0.2 * df["ret_6m"] + 0.2 * df["ret_9m"] + 0.2 * df["ret_12m"]
    )
    _rs_grouped = df.groupby("trade_date")["rs_raw"]
    df["rs_rank"] = np.where(
        _rs_grouped.transform("count") >= 20,
        (_rs_grouped.rank(pct=True) * 98.0 + 1.0).round(1),
        np.nan,
    )

    df["stage"] = classify_stage_vectorized(df)
    df["setup_flags"] = _compute_daily_setup_flags(df)
    weekly_seed = {k: (v[0], v[2]) for k, v in ath_seed.items()} if ath_seed else None
    df = _attach_weekly_flags(df, weekly_seed=weekly_seed)
    return df
