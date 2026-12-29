"""Parity for fast indicator paths + lean price loading.

The indicator rewrite replaced ``groupby.transform(lambda s: s.rolling(...))``
with Cython ``groupby.rolling/ewm/expanding``. These tests recompute key
columns with the original transform-lambda formulation on a panel with gaps
(suspensions), NaNs, a split, flat prices and short histories, and assert
identical values. Windows must stay per-stock row-based, not calendar-based.
"""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest
from sqlalchemy import create_engine

from alphadesk import pipeline
from alphadesk.calcs.indicators import compute_indicators_frame, compute_wilder_rsi
from alphadesk.collectors import report_feeds
from alphadesk.models import Base, DailyPrice


def _panel() -> pd.DataFrame:
    rng = np.random.default_rng(7)
    days = []
    cur = date(2023, 1, 2)
    while len(days) < 600:
        if cur.weekday() < 5:
            days.append(cur)
        cur += timedelta(days=1)
    frames = []
    for sid in range(1, 81):
        start = int(rng.integers(0, 300)) if sid % 5 == 0 else 0
        idx = np.arange(start, 600)
        if sid % 3 == 0:  # suspensions: rows simply absent
            idx = idx[rng.random(len(idx)) > 0.05]
        n = len(idx)
        close = 50.0 * np.exp(np.cumsum(rng.normal(0, 0.02, n)))
        adj = np.ones(n)
        if sid == 3:  # split: raw drops, adj_factor restates earlier rows
            close[400:] *= 0.2
            adj[:400] = 0.2
        if sid == 4:
            close[:] = 100.0  # flat
        volume = rng.integers(0, 1_000_000, n).astype(float)
        volume[rng.random(n) < 0.02] = np.nan
        traded = rng.uniform(0, 50, n)
        traded[rng.random(n) < 0.02] = np.nan
        frames.append(
            pd.DataFrame(
                {
                    "stock_id": sid,
                    "trade_date": [days[i] for i in idx],
                    "open": close,
                    "high": close * 1.01,
                    "low": close * 0.99,
                    "close": close,
                    "prev_close": np.r_[np.nan, close[:-1]],
                    "volume": volume,
                    "traded_value_cr": traded,
                    "adj_factor": adj,
                }
            )
        )
    return pd.concat(frames, ignore_index=True)


def test_fast_indicators_match_transform_reference() -> None:
    df = _panel().sample(frac=1, random_state=1)  # shuffled input order
    out = compute_indicators_frame(df.copy(), ath_seed={3: (999.0, 500, 100)})

    ref = out.sort_values(["stock_id", "trade_date"]).reset_index(drop=True)
    g = ref.groupby("stock_id", sort=False)
    checks = {
        "sma_10": g["adj_close"].transform(lambda s: s.rolling(10, min_periods=10).mean()),
        "sma_200": g["adj_close"].transform(lambda s: s.rolling(200, min_periods=200).mean()),
        "ema_21": g["adj_close"].transform(
            lambda s: s.ewm(span=21, adjust=False, min_periods=21).mean()
        ),
        "rsi_14": g["adj_close"].transform(lambda s: compute_wilder_rsi(s, 14)),
        "at20_cr": g["traded_value_cr"].transform(
            lambda s: s.rolling(20, min_periods=5).median()
        ),
        "range_30d_pct": (
            g["adj_high"].transform(lambda s: s.rolling(30, min_periods=30).max())
            - g["adj_low"].transform(lambda s: s.rolling(30, min_periods=30).min())
        )
        / g["adj_close"].transform(lambda s: s.rolling(30, min_periods=30).mean()).where(
            lambda s: s > 0
        )
        * 100.0,
    }
    for col, expected in checks.items():
        np.testing.assert_allclose(
            ref[col].to_numpy(dtype=float),
            expected.to_numpy(dtype=float),
            rtol=1e-9,
            atol=1e-9,
            equal_nan=True,
            err_msg=col,
        )

    r_high = g["adj_high"].transform(lambda s: s.rolling(252, min_periods=252).max())
    r_low = g["adj_low"].transform(lambda s: s.rolling(252, min_periods=252).min())
    has_range = r_high.notna() & r_low.notna() & (r_high > r_low)
    assert (ref["is_nh_52w"] == (has_range & (ref["adj_high"] >= r_high))).all()
    assert (ref["is_nl_52w"] == (has_range & (ref["adj_low"] <= r_low))).all()

    exp_ath = g["adj_high"].transform(lambda s: s.expanding().max())
    seed_high = ref["stock_id"].map({3: 999.0})
    exp_ath = np.maximum(exp_ath, seed_high.fillna(-np.inf))
    sess_no = g.cumcount() + 1 + ref["stock_id"].map({3: 500}).fillna(0).astype(int)
    ath = exp_ath.where(sess_no >= 20)
    expected_ath = np.where(
        ath.notna() & (ath > 0), ((ref["adj_close"] / ath) - 1.0) * 100.0, np.nan
    )
    np.testing.assert_allclose(
        ref["pct_from_ath"].to_numpy(dtype=float), expected_ath, rtol=1e-9, equal_nan=True
    )

    expected_rank = ref.groupby("trade_date")["rs_raw"].transform(
        lambda s: (s.rank(pct=True) * 98.0 + 1.0).round(1) if s.notna().sum() >= 20 else np.nan
    )
    np.testing.assert_allclose(
        ref["rs_rank"].to_numpy(dtype=float),
        expected_rank.to_numpy(dtype=float),
        rtol=1e-9,
        equal_nan=True,
    )


def _seed_prices(engine, sessions: int) -> None:
    Base.metadata.create_all(engine)
    days = []
    cur = date(2025, 1, 6)
    while len(days) < sessions:
        if cur.weekday() < 5:
            days.append(cur)
        cur += timedelta(days=1)
    rows = [
        {
            "stock_id": sid,
            "trade_date": d,
            "series": "EQ",
            "open": 100.0,
            "high": 101.0,
            "low": 99.0,
            "close": 100.0 + i,
            "prev_close": 100.0,
            "volume": 1000,
            "traded_value_cr": 1.0,
            "adj_factor": 1.0,
        }
        for sid in (2, 1)  # inserted out of order on purpose
        for i, d in enumerate(days)
    ]
    with engine.begin() as conn:
        conn.execute(DailyPrice.__table__.insert(), rows)


def test_load_prices_frame_ordered_and_seed_skipped_when_history_fits() -> None:
    engine = create_engine("sqlite://")
    _seed_prices(engine, sessions=30)
    with engine.connect() as conn:
        df, ath_seed = pipeline._load_prices_frame(conn, full=False)
    assert ath_seed == {}
    assert list(df.columns) == list(pipeline._PRICE_COLS)
    assert df["stock_id"].tolist() == sorted(df["stock_id"].tolist())
    assert len(df) == 60


def test_load_prices_frame_windows_and_seeds_when_history_exceeds_window(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(pipeline, "INCREMENTAL_WINDOW_SESSIONS", 10)
    engine = create_engine("sqlite://")
    _seed_prices(engine, sessions=30)
    with engine.connect() as conn:
        df, ath_seed = pipeline._load_prices_frame(conn, full=False)
    assert len(df) == 20  # trailing 10 sessions x 2 stocks
    assert set(ath_seed) == {1, 2}
    assert ath_seed[1][1] == 20  # pre-window sessions


def test_yf_download_serializes_and_sets_tz_cache_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []

    class FakeYf:
        @staticmethod
        def set_tz_cache_location(path: str) -> None:
            calls.append(f"tz:{path}")

        @staticmethod
        def download(symbols, **kwargs):
            calls.append(f"dl:{symbols}")
            return "frame"

    monkeypatch.setattr(report_feeds, "_YF_TZ_CACHE_SET", False)
    assert report_feeds._yf_download(FakeYf, ["^GDAXI"], threads=True) == "frame"
    assert report_feeds._yf_download(FakeYf, ["^NSEI"], threads=True) == "frame"
    assert calls[0].startswith("tz:")
    assert calls[1:] == ["dl:['^GDAXI']", "dl:['^NSEI']"]
