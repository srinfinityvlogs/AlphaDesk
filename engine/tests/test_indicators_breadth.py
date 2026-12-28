"""Unit tests verifying SMA/EMA/RSI/52W/Stage and Market Breadth formulas against hand-calculated samples."""

from datetime import date, timedelta

import numpy as np
import pandas as pd

from alphadesk.calcs.breadth import compute_breadth_rows, compute_regime_checklist
from alphadesk.calcs.indicators import compute_indicators_frame, compute_wilder_rsi


def _make_price_panel(n_days: int = 260) -> pd.DataFrame:
    start = date(2025, 6, 1)
    days = []
    cur = start
    while len(days) < n_days:
        if cur.weekday() < 5:
            days.append(cur)
        cur += timedelta(days=1)

    rows = []
    # Stock 1: steady linear uptrend (+1% per day -> all SMAs below close, RSI=100, Breakout/Uptrend)
    p1 = 100.0
    # Stock 2: steady linear downtrend (-0.5% per day -> all SMAs above close, Downtrend)
    p2 = 200.0
    # Stock 3: flat at 50 (RSI=50, unchanged)
    for idx, d in enumerate(days):
        prev1 = p1
        p1 = round(p1 * (1.05 if idx == n_days - 1 else 1.005), 4)
        rows.append(
            {"stock_id": 1, "trade_date": d, "open": p1, "high": p1 * 1.01, "low": p1 * 0.99, "close": p1, "prev_close": prev1 if idx > 0 else p1, "volume": 10000, "traded_value_cr": 10.0, "adj_factor": 1.0}
        )
        prev2 = p2
        p2 = round(p2 * (0.95 if idx == n_days - 1 else 0.997), 4)
        rows.append(
            {"stock_id": 2, "trade_date": d, "open": p2, "high": p2 * 1.01, "low": p2 * 0.99, "close": p2, "prev_close": prev2 if idx > 0 else p2, "volume": 10000, "traded_value_cr": 8.0, "adj_factor": 1.0}
        )
        rows.append(
            {"stock_id": 3, "trade_date": d, "open": 50.0, "high": 50.0, "low": 50.0, "close": 50.0, "prev_close": 50.0, "volume": 5000, "traded_value_cr": 6.0, "adj_factor": 1.0}
        )
    return pd.DataFrame(rows)


def test_wilder_rsi_edge_cases() -> None:
    up = pd.Series([float(i) for i in range(1, 30)])
    assert compute_wilder_rsi(up, 14).iloc[-1] == 100.0
    flat = pd.Series([100.0] * 30)
    assert compute_wilder_rsi(flat, 14).iloc[-1] == 50.0
    down = pd.Series([float(100 - i) for i in range(30)])
    assert compute_wilder_rsi(down, 14).iloc[-1] == 0.0


def test_indicators_and_breadth_hand_check() -> None:
    panel = _make_price_panel(260)
    ind = compute_indicators_frame(panel)
    last_dt = panel["trade_date"].max()
    last = ind[ind["trade_date"] == last_dt].set_index("stock_id")

    # Verify Stock 1 (strict uptrend + +5% final day)
    assert last.loc[1, "ret_1d"] > 4.5
    assert last.loc[1, "adj_close"] > last.loc[1, "sma_20"] > last.loc[1, "sma_50"] > last.loc[1, "sma_200"]
    assert last.loc[1, "stage"] == "Breakout"
    assert bool(last.loc[1, "is_nh_52w"]) is True

    # Verify Stock 2 (strict downtrend + -5% final day)
    assert last.loc[2, "ret_1d"] < -4.5
    assert last.loc[2, "stage"] == "Downtrend"
    assert bool(last.loc[2, "is_nl_52w"]) is True

    # Verify Stock 3 (flat)
    assert last.loc[3, "ret_1d"] == 0.0
    assert np.isclose(last.loc[3, "sma_200"], 50.0)

    # Verify Breadth aggregation on final day
    meta = pd.DataFrame(
        [
            {"stock_id": 1, "amfi_category": "Large", "cap_source": "AMFI", "is_etf_or_reit": False, "sector_name": "IT"},
            {"stock_id": 2, "amfi_category": "Mid", "cap_source": "AMFI", "is_etf_or_reit": False, "sector_name": "Bank"},
            {"stock_id": 3, "amfi_category": "Small", "cap_source": "AMFI", "is_etf_or_reit": False, "sector_name": "IT"},
        ]
    )
    b_rows = compute_breadth_rows(ind, meta, pd.DataFrame(columns=["symbol", "trade_date", "close"]))
    final_b = b_rows[-1]
    assert final_b["advances"] == 1
    assert final_b["declines"] == 1
    assert final_b["unchanged"] == 1
    assert final_b["ad_ratio"] == 1.0
    assert final_b["up_4p5_pct"] == 1
    assert final_b["down_4p5_pct"] == 1
    assert final_b["nh_52w"] == 1
    assert final_b["nl_52w"] == 1
    assert final_b["pct_above_50dma"] == round(1 / 3 * 100, 2)
    assert final_b["breadth_label"] == "Weak"
    assert final_b["cap_breakdown_json"]["cap_source"] == "AMFI"


def test_regime_checklist_thresholds() -> None:
    day = {
        "up_20pct_5d": 10,
        "down_20pct_5d": 2,
        "up_20pct_10d": 20,
        "down_20pct_10d": 5,
        "pct_above_50dma": 65.0,
        "nh_1m": 120,
        "nl_1m": 30,
        "up_4p5_pct": 150,
        "down_4p5_pct": 40,
        "n_elig_20dma": 2000,
    }
    idx_m = {
        "NIFTY_MIDCAP_150": {"above_20dma": True, "dma20_rising": True},
        "NIFTY_SMALLCAP_250": {"above_20dma": True, "dma20_rising": True},
    }
    score, label, detail = compute_regime_checklist(day, idx_m, leader_pct_above_50=72.0)
    assert score == 10
    assert label == "Size big"
    assert detail["trend_score"] == 5 and detail["breadth_score"] == 5
