"""Multibaggers study (study_v1.0): rolling 5-year 5x/10x episodes from the 20Y archive.

Method (deterministic, no look-ahead inside a window):

* Base dates are the first trading day of each calendar month for a stock.
* A *window* is 5 calendar years from its base date (close on the last trading day on or
  before the 5-year anniversary).  A window **qualifies** when ``exit close / base close
  ≥ 5`` (split-adjusted close, no dividends).
* **Episodes** are non-overlapping: after a qualifying window, base months up to and
  including its exit date are skipped for that stock.  ``peak_multiple`` is the highest
  close inside the window divided by the base close; ``years_to_5x`` / ``years_to_10x``
  are measured from the base date to the first close reaching those multiples.
* The **baseline** is every 5-year window of every stock in the archive (overlapping
  windows included).  Traits compare episodes (5–10x, 10x+) with that baseline.

Survivorship bias: the equity frame is the *current* active NSE mainboard list (delisted,
merged and renamed symbols are absent).  Descriptive study only; not investable advice.
"""

from __future__ import annotations

from collections import Counter
from datetime import date
from typing import Any

import numpy as np
import pandas as pd

MULTIBAGGER_THRESHOLD = 5.0
TENBAGGER_THRESHOLD = 10.0
MAX_ROWS = 250

TRAIT_DEFS: list[tuple[str, str]] = [
    ("share_above_200dma", "Trading above 200-DMA at entry"),
    ("share_within_20pct_high", "Within 20% of 52-week high at entry"),
    ("share_positive_12m", "Positive prior 12-month return"),
    ("share_volume_surge", "20-day volume > 1.2× 60-day average"),
    ("share_two_year_history", "At least 2 years of archive history"),
]


def _empty_result(as_of: date, caveat: str) -> dict[str, Any]:
    return {
        "study_type": "MULTIBAGGER",
        "as_of_date": str(as_of),
        "summary": {
            "universe_stocks": 0,
            "stocks_with_5y_window": 0,
            "windows": 0,
            "episodes_5x": 0,
            "episodes_10x": 0,
            "unique_stocks_5x": 0,
            "unique_stocks_10x": 0,
            "rows_truncated": False,
        },
        "rows": [],
        "caveats": caveat,
        "ready": False,
    }


def _mark_threshold_crossing(close: np.ndarray, start: int, end: int, threshold: float) -> int | None:
    target = close[start] * threshold
    hits = np.nonzero(close[start : end + 1] >= target)[0]
    if len(hits) == 0:
        return None
    return int(start + hits[0])


def _max_drawdown_in_window(close: np.ndarray, start: int, end: int) -> float:
    window = close[start : end + 1]
    if len(window) < 2:
        return 0.0
    peak = np.maximum.accumulate(window)
    dd = window / peak - 1.0
    return float(dd.min() * 100.0)


def compute_multibaggers(
    eq_df: pd.DataFrame,
    idx_df: pd.DataFrame,
    stock_meta: dict[str, dict[str, Any]],
    *,
    as_of: date,
    benchmark_symbol: str = "NIFTY_500",
    threshold: float = MULTIBAGGER_THRESHOLD,
    ten_threshold: float = TENBAGGER_THRESHOLD,
    max_rows: int = MAX_ROWS,
) -> dict[str, Any]:
    """Compute the Multibaggers study payload from archive frames."""
    caveat = (
        "Survivorship bias: only currently active NSE mainboard stocks are in the archive; "
        "delisted, merged and renamed companies are absent, which overstates historical "
        "multibagger counts. Returns use split/bonus-adjusted closes (dividends excluded), "
        "ignore transaction costs, taxes and liquidity. Window bases are month-start closes "
        "and exits are the close 5 calendar years later; peak multiples are intra-window "
        "highs, not investable returns. Current sector labels are used for all history. "
        "Descriptive research only — not investment advice."
    )
    if eq_df is None or eq_df.empty:
        return _empty_result(as_of, caveat)

    eq = eq_df[["symbol", "date", "close", "volume"]].copy()
    eq["date"] = pd.to_datetime(eq["date"])
    eq = eq.loc[eq["date"] <= pd.Timestamp(as_of)]
    eq["close"] = pd.to_numeric(eq["close"], errors="coerce")
    eq = eq.dropna(subset=["date", "close"])
    eq = eq.loc[eq["close"] > 0].sort_values(["symbol", "date"])
    if eq.empty:
        return _empty_result(as_of, caveat)

    asof = pd.Timestamp(as_of)
    archive_start = eq["date"].min()

    bench: pd.Series | None = None
    if idx_df is not None and not idx_df.empty and benchmark_symbol in set(idx_df["index_symbol"]):
        b = idx_df.loc[idx_df["index_symbol"] == benchmark_symbol, ["date", "close"]].copy()
        b["date"] = pd.to_datetime(b["date"])
        bench = b.drop_duplicates("date", keep="last").sort_values("date").set_index("date")["close"]
        bench = pd.to_numeric(bench, errors="coerce").dropna()
        bench = bench.loc[bench.index <= asof]

    episodes: list[dict[str, Any]] = []
    waves: dict[int, dict[str, int]] = {}
    sectors: dict[str, dict[str, Any]] = {}

    baseline_total = 0
    baseline_hits: dict[str, int] = {"5x": 0, "10x": 0}
    labeled_universe = sum(1 for s in eq["symbol"].unique() if (stock_meta.get(s) or {}).get("sector") not in (None, "", "Unclassified"))
    episodes_unclassified = 0
    baseline_trait_sum: dict[str, float] = {k: 0.0 for k, _ in TRAIT_DEFS}
    baseline_trait_n: dict[str, int] = {k: 0 for k, _ in TRAIT_DEFS}
    baseline_vol: list[float] = []
    baseline_dd: list[float] = []

    bucket_traits: dict[str, dict[str, float]] = {
        "5to10x": {k: 0.0 for k, _ in TRAIT_DEFS},
        "10xplus": {k: 0.0 for k, _ in TRAIT_DEFS},
    }
    bucket_n: dict[str, int] = {"5to10x": 0, "10xplus": 0}
    bucket_vol: dict[str, list[float]] = {"5to10x": [], "10xplus": []}
    bucket_dd: dict[str, list[float]] = {"5to10x": [], "10xplus": []}
    bucket_drawdown_path: dict[str, list[float]] = {"5to10x": [], "10xplus": []}

    stocks_with_window = 0
    five_years_offset = pd.DateOffset(years=5)

    for symbol, grp in eq.groupby("symbol", sort=False):
        grp = grp.drop_duplicates("date", keep="last").sort_values("date")
        if len(grp) < 300:
            continue
        dates = pd.DatetimeIndex(grp["date"].to_numpy())
        close = grp["close"].to_numpy(dtype=float)
        volume = pd.to_numeric(grp["volume"], errors="coerce").fillna(0).to_numpy(dtype=float)
        n = len(close)

        s_close = pd.Series(close)
        sma200 = s_close.rolling(200, min_periods=200).mean().to_numpy()
        high52 = s_close.rolling(252, min_periods=60).max().to_numpy()
        ret12 = (s_close / s_close.shift(252) - 1.0).to_numpy()
        vol20 = pd.Series(volume).rolling(20, min_periods=10).mean().to_numpy()
        vol60 = pd.Series(volume).rolling(60, min_periods=20).mean().to_numpy()
        with np.errstate(divide="ignore", invalid="ignore"):
            vol_ratio = np.where(vol60 > 0, vol20 / vol60, np.nan)
            annual_vol = s_close.pct_change().rolling(60, min_periods=40).std().to_numpy() * np.sqrt(252.0)
            dd_from_high = np.where(high52 > 0, close / high52 - 1.0, np.nan)

        # Month-start positions (first trading day of each calendar month).
        ym = dates.year * 100 + dates.month
        _, first_idx = np.unique(ym, return_index=True)
        month_positions = np.sort(first_idx)

        # Pre-compute monthly window endpoints (requires a full 5 calendar years ahead).
        base_dates = dates[month_positions]
        target_dates = base_dates + five_years_offset
        valid = target_dates <= dates[-1]
        if not valid.any():
            continue
        stocks_with_window += 1
        valid_mask = np.asarray(valid, dtype=bool)
        positions = month_positions[valid_mask]
        targets = target_dates[valid_mask]
        exits = dates.searchsorted(targets, side="right") - 1
        exits = np.minimum(exits, n - 1)

        # Traits at each month-start base (for baseline + episodes).
        trait_cols: dict[str, np.ndarray] = {
            "share_above_200dma": np.where(np.isnan(sma200[positions]), 0.0, (close[positions] > sma200[positions]).astype(float)),
            "share_within_20pct_high": np.where(
                np.isnan(dd_from_high[positions]), 0.0, (dd_from_high[positions] >= -0.20).astype(float)
            ),
            "share_positive_12m": np.where(np.isnan(ret12[positions]), 0.0, (ret12[positions] > 0).astype(float)),
            "share_volume_surge": np.where(np.isnan(vol_ratio[positions]), 0.0, (vol_ratio[positions] > 1.2).astype(float)),
            "share_two_year_history": (positions >= 502).astype(float),
        }
        entry_vol = annual_vol[positions]
        entry_dd = dd_from_high[positions]

        # Baseline accumulation (every monthly window, overlapping allowed).
        base_close = close[positions]
        exit_close = close[exits]
        multiples = exit_close / base_close
        baseline_total += len(positions)
        baseline_hits["5x"] += int((multiples >= threshold).sum())
        baseline_hits["10x"] += int((multiples >= ten_threshold).sum())
        for key, arr in trait_cols.items():
            fin = np.isfinite(arr)
            baseline_trait_sum[key] += float(arr[fin].sum())
            baseline_trait_n[key] += int(fin.sum())
        baseline_vol.extend(entry_vol[np.isfinite(entry_vol)].tolist())
        baseline_dd.extend(entry_dd[np.isfinite(entry_dd)].tolist())

        # Episode assembly: non-overlapping qualifying windows per stock.
        last_exit_pos = -1
        k = 0
        n_windows = len(positions)
        while k < n_windows:
            i = int(positions[k])
            j = int(exits[k])
            if i <= last_exit_pos:
                k += 1
                continue
            mult = float(close[j] / close[i])
            if mult < threshold:
                k += 1
                continue
            window = close[i : j + 1]
            peak_pos = int(np.argmax(window))
            peak_mult = float(window[peak_pos] / close[i])
            idx_5 = _mark_threshold_crossing(close, i, j, threshold)
            idx_10 = _mark_threshold_crossing(close, i, j, ten_threshold)
            path_dd = _max_drawdown_in_window(close, i, j)

            b_mult: float | None = None
            b_ret: float | None = None
            if bench is not None and len(bench) > 2:
                b0 = bench.loc[: dates[i]]
                b1 = bench.loc[: dates[j]]
                if not b0.empty and not b1.empty and b0.iloc[-1] > 0:
                    b_mult = float(b1.iloc[-1] / b0.iloc[-1])
                    b_ret = round((b_mult - 1.0) * 100.0, 2)

            bucket = "10xplus" if mult >= ten_threshold else "5to10x"
            meta = stock_meta.get(symbol) or {}
            sector = meta.get("sector") or "Unclassified"
            if sector == "Unclassified":
                episodes_unclassified += 1
            row = {
                "symbol": symbol,
                "company_name": meta.get("company_name") or symbol,
                "sector": sector,
                "entry_date": dates[i].strftime("%Y-%m-%d"),
                "exit_date": dates[j].strftime("%Y-%m-%d"),
                "years": 5,
                "entry_close": round(float(close[i]), 2),
                "exit_close": round(float(close[j]), 2),
                "multiple": round(mult, 2),
                "peak_multiple": round(peak_mult, 2),
                "peak_date": dates[i + peak_pos].strftime("%Y-%m-%d"),
                "max_drawdown_pct": round(path_dd, 1),
                "years_to_5x": round((dates[idx_5] - dates[i]).days / 365.25, 2) if idx_5 is not None else None,
                "years_to_10x": round((dates[idx_10] - dates[i]).days / 365.25, 2) if idx_10 is not None else None,
                "benchmark_return_pct": b_ret,
                "benchmark_multiple": round(b_mult, 2) if b_mult is not None else None,
                "sessions": int(j - i),
                "traits": {
                    "above_200dma": bool(close[i] > sma200[i]) if not np.isnan(sma200[i]) else None,
                    "within_20pct_high": bool(dd_from_high[i] >= -0.20) if not np.isnan(dd_from_high[i]) else None,
                    "positive_12m": bool(ret12[i] > 0) if not np.isnan(ret12[i]) else None,
                    "volume_surge": bool(vol_ratio[i] > 1.2) if not np.isnan(vol_ratio[i]) else None,
                    "volatility_60d_pct": round(float(annual_vol[i] * 100.0), 1) if np.isfinite(annual_vol[i]) else None,
                    "prior_drawdown_pct": round(float(dd_from_high[i] * 100.0), 1) if np.isfinite(dd_from_high[i]) else None,
                },
            }
            episodes.append(row)
            bucket_n[bucket] += 1
            for key, _ in TRAIT_DEFS:
                bucket_traits[bucket][key] += float(trait_cols[key][k])
            if np.isfinite(entry_vol[k]):
                bucket_vol[bucket].append(float(entry_vol[k]))
            if np.isfinite(entry_dd[k]):
                bucket_dd[bucket].append(float(entry_dd[k]))
            bucket_drawdown_path[bucket].append(path_dd)

            year = int(dates[i].year)
            w = waves.setdefault(year, {"episodes": 0, "episodes_10x": 0})
            w["episodes"] += 1
            if mult >= ten_threshold:
                w["episodes_10x"] += 1
            if sector != "Unclassified":
                sec = sectors.setdefault(sector, {"sector": sector, "episodes": 0, "stocks": set(), "episodes_10x": 0})
                sec["episodes"] += 1
                sec["stocks"].add(symbol)
                if mult >= ten_threshold:
                    sec["episodes_10x"] += 1

            last_exit_pos = j
            # Skip remaining base months that fall inside this window.
            k += 1
            while k < n_windows and int(positions[k]) <= last_exit_pos:
                k += 1

    episodes.sort(key=lambda r: (r["multiple"], r["peak_multiple"]), reverse=True)
    unique_5x = {e["symbol"] for e in episodes}
    unique_10x = {e["symbol"] for e in episodes if e["multiple"] >= ten_threshold}

    def _median(vals: list[float]) -> float | None:
        return round(float(np.median(vals)), 2) if vals else None

    def _trait_table() -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        b_total = max(baseline_total, 1)
        for key, label in TRAIT_DEFS:
            out.append(
                {
                    "key": key,
                    "label": label,
                    "format": "pct",
                    "baseline": round(baseline_trait_sum[key] / max(baseline_trait_n[key], 1) * 100.0, 1),
                    "five_to_ten": round(bucket_traits["5to10x"][key] / max(bucket_n["5to10x"], 1) * 100.0, 1),
                    "ten_plus": round(bucket_traits["10xplus"][key] / max(bucket_n["10xplus"], 1) * 100.0, 1),
                }
            )
        out.extend(
            [
                {
                    "key": "median_volatility_60d_pct",
                    "label": "Median 60-day annualised volatility at entry",
                    "format": "num",
                    "baseline": round(float(np.median(baseline_vol)) * 100.0, 1) if baseline_vol else None,
                    "five_to_ten": round(float(np.median(bucket_vol["5to10x"])) * 100.0, 1) if bucket_vol["5to10x"] else None,
                    "ten_plus": round(float(np.median(bucket_vol["10xplus"])) * 100.0, 1) if bucket_vol["10xplus"] else None,
                },
                {
                    "key": "median_prior_drawdown_pct",
                    "label": "Median drawdown from 52-week high at entry",
                    "format": "num",
                    "baseline": round(float(np.median(baseline_dd)) * 100.0, 1) if baseline_dd else None,
                    "five_to_ten": round(float(np.median(bucket_dd["5to10x"])) * 100.0, 1) if bucket_dd["5to10x"] else None,
                    "ten_plus": round(float(np.median(bucket_dd["10xplus"])) * 100.0, 1) if bucket_dd["10xplus"] else None,
                },
                {
                    "key": "median_max_drawdown_in_window_pct",
                    "label": "Median worst drawdown inside the 5-year window",
                    "format": "num",
                    "baseline": None,
                    "five_to_ten": round(float(np.median(bucket_drawdown_path["5to10x"])), 1) if bucket_drawdown_path["5to10x"] else None,
                    "ten_plus": round(float(np.median(bucket_drawdown_path["10xplus"])), 1) if bucket_drawdown_path["10xplus"] else None,
                },
            ]
        )
        out.append(
            {
                "key": "windows_observed",
                "label": "Windows / episodes observed",
                "format": "int",
                "baseline": baseline_total,
                "five_to_ten": bucket_n["5to10x"],
                "ten_plus": bucket_n["10xplus"],
            }
        )
        return out

    wave_items = [
        {"label": str(y), "episodes": v["episodes"], "episodes_10x": v["episodes_10x"]}
        for y, v in sorted(waves.items())
    ]
    sector_items = sorted(
        [
            {
                "sector": v["sector"],
                "episodes": v["episodes"],
                "episodes_10x": v["episodes_10x"],
                "stocks": len(v["stocks"]),
            }
            for v in sectors.values()
        ],
        key=lambda r: (r["episodes"], r["episodes_10x"]),
        reverse=True,
    )

    bench_trailing: dict[str, Any] = {}
    if bench is not None and len(bench) > 2:
        for label, offset in (("1y", pd.DateOffset(years=1)), ("3y", pd.DateOffset(years=3)), ("5y", pd.DateOffset(years=5))):
            target = asof - offset
            past = bench.loc[:target]
            if not past.empty and past.iloc[-1] > 0:
                bench_trailing[label] = round((bench.iloc[-1] / past.iloc[-1] - 1.0) * 100.0, 2)
            else:
                bench_trailing[label] = None

    summary = {
        "universe_stocks": int(eq["symbol"].nunique()),
        "archive_start": archive_start.strftime("%Y-%m-%d"),
        "archive_end": asof.strftime("%Y-%m-%d"),
        "stocks_with_5y_window": stocks_with_window,
        "windows": baseline_total,
        "windows_5x": baseline_hits["5x"],
        "windows_10x": baseline_hits["10x"],
        "base_rate_5x_pct": round(baseline_hits["5x"] / baseline_total * 100.0, 2) if baseline_total else None,
        "base_rate_10x_pct": round(baseline_hits["10x"] / baseline_total * 100.0, 2) if baseline_total else None,
        "episodes_5x": len(episodes),
        "episodes_10x": int(sum(1 for e in episodes if e["multiple"] >= ten_threshold)),
        "unique_stocks_5x": len(unique_5x),
        "unique_stocks_10x": len(unique_10x),
        "median_multiple": _median([e["multiple"] for e in episodes]),
        "median_peak_multiple": _median([e["peak_multiple"] for e in episodes]),
        "median_years_to_5x": _median([e["years_to_5x"] for e in episodes if e["years_to_5x"] is not None]),
        "median_max_drawdown_pct": _median([e["max_drawdown_pct"] for e in episodes]),
        "median_episode_benchmark_pct": _median(
            [e["benchmark_return_pct"] for e in episodes if e["benchmark_return_pct"] is not None]
        ),
        "benchmark_symbol": benchmark_symbol,
        "benchmark_trailing": bench_trailing,
        "threshold": threshold,
        "ten_threshold": ten_threshold,
        "window_years": 5,
        "wave": wave_items,
        "sectors": sector_items[:20],
        "sector_labeled_stocks": int(labeled_universe),
        "sector_coverage_pct": round(labeled_universe / max(int(eq["symbol"].nunique()), 1) * 100.0, 1),
        "episodes_classified": len(episodes) - episodes_unclassified,
        "episodes_unclassified": episodes_unclassified,
        "trait_table": _trait_table(),
        "rows_truncated": len(episodes) > max_rows,
        "rows_total": len(episodes),
        "formula": (
            "Base = first trading-day close of each month; exit = close on or before base + 5 years; "
            "multiple = exit/base; peak = max close in window/base; episodes non-overlapping per stock; "
            "baseline = all monthly 5-year windows"
        ),
    }
    return {
        "study_type": "MULTIBAGGER",
        "as_of_date": str(as_of),
        "summary": summary,
        "rows": episodes[:max_rows],
        "caveats": caveat,
        "ready": True,
    }
