"""Comebacks study (study_v1.0): ≥90% falls that became ≥5× rises with a Stage 2 reclaim.

Method (per stock, on split-adjusted closes inside the 20Y archive):

1. Walk the series with a running peak (highest close so far).  A day is a *deep-fall
   candidate* when ``close ≤ peak × (1 − 90%)``.
2. For every candidate day ``t`` the future high is the maximum close after ``t``
   (suffix maximum).  The candidate **qualifies** when future high / close[t] ≥ 5× **and**
   a Stage 2 reclaim exists after ``t``: close > 50-DMA, close > 200-DMA and 200-DMA above
   its level 20 sessions earlier.
3. Each stock contributes at most one row: its highest rise multiple (ties → earlier trough).
   ``peak`` is the running-peak close the fall is measured from, ``trough`` is the candidate
   day, ``reclaim`` is the first Stage 2 day after the trough, ``high`` is the first
   occurrence of the future maximum.  ``old_peak_status`` compares that high with the peak.

Survivorship bias: only currently active NSE mainboard stocks are in the archive, so
companies that fell and never recovered (or delisted) are largely absent.  Descriptive
study only; not investment advice.
"""

from __future__ import annotations

from datetime import date
from typing import Any

import numpy as np
import pandas as pd

DRAWDOWN_THRESHOLD = 0.90
RISE_MULTIPLE = 5.0
STAGE2_FAST = 50
STAGE2_SLOW = 200
STAGE2_SLOPE_LOOKBACK = 20
MAX_ROWS = 120
CASE_CARDS = 6
CASE_POINTS = 110


def _empty_result(as_of: date, caveat: str) -> dict[str, Any]:
    return {
        "study_type": "COMEBACK",
        "as_of_date": str(as_of),
        "summary": {
            "archive_stocks": 0,
            "stocks_with_90pct_fall": 0,
            "comebacks": 0,
            "case_cards": 0,
        },
        "rows": [],
        "cases": [],
        "caveats": caveat,
        "ready": False,
    }


def _downsample_indices(indices: list[int], max_points: int) -> list[int]:
    """Downsample while keeping the first/last and preserving order."""
    if len(indices) <= max_points:
        return indices
    arr = np.unique(np.linspace(0, len(indices) - 1, max_points).round().astype(int))
    return [indices[int(i)] for i in arr]


def _first_suffix_argmax(close: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """For each index i, maximum close in close[i:] and the earliest index attaining it."""
    n = len(close)
    val = np.empty(n, dtype=float)
    idx = np.empty(n, dtype=int)
    best = -np.inf
    best_i = n - 1
    for i in range(n - 1, -1, -1):
        if close[i] >= best:
            best = float(close[i])
            best_i = i
        val[i] = best
        idx[i] = best_i
    return val, idx


def _next_true(mask: np.ndarray, start: int) -> int | None:
    """First index ≥ start where mask is True, else None."""
    hits = np.nonzero(mask[start:])[0]
    if len(hits) == 0:
        return None
    return int(start + hits[0])


def compute_comebacks(
    eq_df: pd.DataFrame,
    stock_meta: dict[str, dict[str, Any]],
    *,
    as_of: date,
    drawdown_threshold: float = DRAWDOWN_THRESHOLD,
    rise_multiple: float = RISE_MULTIPLE,
    max_rows: int = MAX_ROWS,
    case_cards: int = CASE_CARDS,
) -> dict[str, Any]:
    """Compute the Comebacks study payload from the equity archive frame."""
    caveat = (
        "Survivorship bias is severe for this study: the archive holds only currently active "
        "NSE mainboard stocks, so the many companies that fell ≥90% and never recovered or "
        "were delisted are missing. Prices are split/bonus-adjusted closes (dividends "
        "excluded); a ≥90% fall followed by a ≥5× rise is a price move, not an investable "
        "return — transaction costs, taxes, liquidity, insolvency risk and long holding "
        "periods are excluded. Stage 2 reclaim uses a 50/200-DMA rule with a rising 200-DMA. "
        "Current sector labels are applied to all history. Historical description only — not "
        "a prediction or investment advice."
    )
    if eq_df is None or eq_df.empty:
        return _empty_result(as_of, caveat)

    eq = eq_df[["symbol", "date", "close"]].copy()
    eq["date"] = pd.to_datetime(eq["date"])
    eq = eq.loc[eq["date"] <= pd.Timestamp(as_of)]
    eq["close"] = pd.to_numeric(eq["close"], errors="coerce")
    eq = eq.dropna(subset=["date", "close"])
    eq = eq.loc[eq["close"] > 0].sort_values(["symbol", "date"])
    if eq.empty:
        return _empty_result(as_of, caveat)

    asof = pd.Timestamp(as_of)
    found: list[dict[str, Any]] = []
    case_paths: dict[str, dict[str, Any]] = {}
    stocks_with_fall: set[str] = set()
    archive_stocks = int(eq["symbol"].nunique())

    for symbol, grp in eq.groupby("symbol", sort=False):
        grp = grp.drop_duplicates("date", keep="last").sort_values("date")
        n = len(grp)
        if n < STAGE2_SLOW + STAGE2_SLOPE_LOOKBACK + 30:
            continue
        dates = pd.DatetimeIndex(grp["date"].to_numpy())
        close = grp["close"].to_numpy(dtype=float)
        s = pd.Series(close)
        sma50 = s.rolling(STAGE2_FAST, min_periods=STAGE2_FAST).mean().to_numpy()
        sma200 = s.rolling(STAGE2_SLOW, min_periods=STAGE2_SLOW).mean().to_numpy()
        sma200_prev = np.roll(sma200, STAGE2_SLOPE_LOOKBACK)
        sma200_prev[:STAGE2_SLOPE_LOOKBACK] = np.nan
        stage2 = (close > sma50) & (close > sma200) & (sma200 > sma200_prev) & np.isfinite(sma200)

        suffix_max, suffix_idx = _first_suffix_argmax(close)

        running_peak = -np.inf
        peak_idx = 0
        best: dict[str, Any] | None = None
        had_fall = False
        for i in range(n):
            if close[i] > running_peak:
                running_peak = float(close[i])
                peak_idx = i
            if running_peak <= 0 or close[i] > running_peak * (1.0 - drawdown_threshold):
                continue
            if peak_idx >= i:
                continue
            had_fall = True
            future_high = float(suffix_max[i])
            if close[i] <= 0 or future_high / close[i] < rise_multiple:
                continue
            reclaim = _next_true(stage2, i + 1)
            if reclaim is None:
                continue
            rise = future_high / close[i]
            if best is None or rise > best["rise_multiple"] + 1e-12 or (
                abs(rise - best["rise_multiple"]) <= 1e-12 and i < best["trough_i"]
            ):
                best = {
                    "trough_i": i,
                    "peak_i": peak_idx,
                    "reclaim_i": reclaim,
                    "high_i": int(suffix_idx[i]),
                    "rise_multiple": float(rise),
                }
        if had_fall:
            stocks_with_fall.add(symbol)
        if best is None:
            continue

        ti = best["trough_i"]
        pi = best["peak_i"]
        ri = best["reclaim_i"]
        hi = best["high_i"]
        peak_close = float(close[pi])
        trough_close = float(close[ti])
        high_close = float(close[hi])
        fall_pct = (trough_close / peak_close - 1.0) * 100.0
        meta = stock_meta.get(symbol) or {}
        latest_close = float(close[-1])
        reclaimed_old_peak = high_close >= peak_close - 1e-9
        status = "Reclaimed old peak" if reclaimed_old_peak else f"{high_close / peak_close * 100.0:.0f}% of old peak"

        row = {
            "symbol": symbol,
            "company_name": meta.get("company_name") or symbol,
            "sector": meta.get("sector") or "Unclassified",
            "peak_date": dates[pi].strftime("%Y-%m-%d"),
            "peak_close": round(peak_close, 2),
            "trough_date": dates[ti].strftime("%Y-%m-%d"),
            "trough_close": round(trough_close, 2),
            "fall_pct": round(fall_pct, 1),
            "fall_years": round((dates[ti] - dates[pi]).days / 365.25, 2),
            "reclaim_date": dates[ri].strftime("%Y-%m-%d"),
            "base_weeks": round((dates[ri] - dates[ti]).days / 7.0, 1),
            "reclaim_gain_pct": round((float(close[ri]) / trough_close - 1.0) * 100.0, 1),
            "rise_multiple": round(best["rise_multiple"], 2),
            "rise_pct": round((best["rise_multiple"] - 1.0) * 100.0, 1),
            "high_date": dates[hi].strftime("%Y-%m-%d"),
            "high_close": round(high_close, 2),
            "rise_years": round((dates[hi] - dates[ti]).days / 365.25, 2),
            "old_peak_status": status,
            "reclaimed_old_peak": bool(reclaimed_old_peak),
            "latest_date": dates[-1].strftime("%Y-%m-%d"),
            "latest_close": round(latest_close, 2),
            "off_high_pct": round((latest_close / high_close - 1.0) * 100.0, 1),
            "peak_at_archive_start": bool(pi <= 5),
            "sessions": int(n),
        }
        found.append(row)

        start_i = pi
        end_i = n - 1
        keep = {pi, ti, ri, hi, start_i, end_i}
        sampled = _downsample_indices(list(range(start_i, end_i + 1)), CASE_POINTS)
        merged = sorted(set(sampled) | {k for k in keep if start_i <= k <= end_i})
        case_paths[symbol] = {
            "points": [
                {"d": dates[k].strftime("%Y-%m-%d"), "c": round(float(close[k]), 2)} for k in merged
            ],
            "markers": {
                "peak": {"d": dates[pi].strftime("%Y-%m-%d"), "c": round(peak_close, 2)},
                "trough": {"d": dates[ti].strftime("%Y-%m-%d"), "c": round(trough_close, 2)},
                "reclaim": {"d": dates[ri].strftime("%Y-%m-%d"), "c": round(float(close[ri]), 2)},
                "high": {"d": dates[hi].strftime("%Y-%m-%d"), "c": round(high_close, 2)},
            },
            "as_of": asof.strftime("%Y-%m-%d"),
        }

    found.sort(key=lambda r: (r["rise_multiple"], -r["fall_pct"]), reverse=False)
    found.sort(key=lambda r: r["rise_multiple"], reverse=True)

    cases: list[dict[str, Any]] = []
    for r in found[:case_cards]:
        path = case_paths.get(r["symbol"]) or {"points": [], "markers": {}}
        narrative = (
            f"{r['company_name']} fell {abs(r['fall_pct']):.1f}% from ₹{r['peak_close']:,.2f} "
            f"({r['peak_date']}) to ₹{r['trough_close']:,.2f} ({r['trough_date']}), then rose "
            f"{r['rise_multiple']:.1f}× to ₹{r['high_close']:,.2f} ({r['high_date']}). "
            f"It reclaimed Stage 2 on {r['reclaim_date']}, {r['base_weeks']:.0f} weeks after the trough"
            + (f" (+{r['reclaim_gain_pct']:.0f}% from the low). " if r["reclaim_gain_pct"] >= 0 else ". ")
            + f"{r['old_peak_status']}; latest close ₹{r['latest_close']:,.2f} ({r['off_high_pct']:+.1f}% from the recovery high)."
        )
        cases.append(
            {
                **{
                    k: r[k]
                    for k in (
                        "symbol",
                        "company_name",
                        "sector",
                        "rise_multiple",
                        "fall_pct",
                        "base_weeks",
                        "old_peak_status",
                        "peak_date",
                        "trough_date",
                        "reclaim_date",
                        "high_date",
                        "peak_close",
                        "trough_close",
                        "high_close",
                        "latest_close",
                        "latest_date",
                        "off_high_pct",
                    )
                },
                "narrative": narrative,
                **path,
            }
        )

    def _median(vals: list[float]) -> float | None:
        return round(float(np.median(vals)), 2) if vals else None

    buckets = [
        {"label": "5–10×", "min": 5, "max": 10},
        {"label": "10–25×", "min": 10, "max": 25},
        {"label": "25×+", "min": 25, "max": None},
    ]
    rise_hist = [
        {
            "label": b["label"],
            "count": sum(
                1
                for r in found
                if r["rise_multiple"] >= b["min"] and (b["max"] is None or r["rise_multiple"] < b["max"])
            ),
        }
        for b in buckets
    ]
    sector_counts: dict[str, int] = {}
    for r in found:
        sector_counts[r["sector"]] = sector_counts.get(r["sector"], 0) + 1
    sector_items = sorted(
        [{"sector": k, "comebacks": v} for k, v in sector_counts.items()], key=lambda x: x["comebacks"], reverse=True
    )[:15]

    summary = {
        "archive_stocks": archive_stocks,
        "archive_start": eq["date"].min().strftime("%Y-%m-%d"),
        "archive_end": asof.strftime("%Y-%m-%d"),
        "stocks_with_90pct_fall": len(stocks_with_fall),
        "comebacks": len(found),
        "share_of_fallers_recovered_pct": round(len(found) / len(stocks_with_fall) * 100.0, 1) if stocks_with_fall else None,
        "median_fall_pct": _median([r["fall_pct"] for r in found]),
        "median_rise_multiple": _median([r["rise_multiple"] for r in found]),
        "median_base_weeks": _median([r["base_weeks"] for r in found]),
        "median_rise_years": _median([r["rise_years"] for r in found]),
        "reclaimed_old_peak_count": sum(1 for r in found if r["reclaimed_old_peak"]),
        "reclaimed_old_peak_pct": round(sum(1 for r in found if r["reclaimed_old_peak"]) / len(found) * 100.0, 1)
        if found
        else None,
        "rise_distribution": rise_hist,
        "sector_breakdown": sector_items,
        "drawdown_threshold_pct": round(drawdown_threshold * 100.0, 1),
        "rise_threshold": rise_multiple,
        "stage2_rule": "close > 50-DMA and close > 200-DMA and 200-DMA rising vs 20 sessions earlier",
        "rows_total": len(found),
        "rows_truncated": len(found) > max_rows,
        "formula": (
            "running-peak drawdown ≤ −90%; future high ≥ 5× trough close; first Stage 2 day after the "
            "trough is the reclaim; one best row per stock"
        ),
    }
    return {
        "study_type": "COMEBACK",
        "as_of_date": str(as_of),
        "summary": summary,
        "rows": found[:max_rows],
        "cases": cases,
        "caveats": caveat,
        "ready": True,
    }
