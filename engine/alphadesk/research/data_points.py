"""Rule-generated Daily Data Points (study_v1.0) — 4–7 SVG chart stories per session.

Every card is deterministic and built from the 20-year local archive (official Nifty Indices
OHLC for indices; Yahoo split-adjusted closes for the current Nifty 50 membership).  No LLM
text, no headline scraping, no estimates: an insight is shown only when its inputs exist.
"""

from __future__ import annotations

from datetime import date
from typing import Any

import numpy as np
import pandas as pd

SECTORAL_INDEX_LABELS: dict[str, str] = {
    "NIFTY_AUTO": "Auto",
    "NIFTY_BANK": "Bank",
    "NIFTY_FINANCIAL_SERVICES": "Financial Services",
    "NIFTY_FMCG": "FMCG",
    "NIFTY_IT": "IT",
    "NIFTY_MEDIA": "Media",
    "NIFTY_METAL": "Metal",
    "NIFTY_PHARMA": "Pharma",
    "NIFTY_PSU_BANK": "PSU Bank",
    "NIFTY_REALTY": "Realty",
    "NIFTY_HEALTHCARE_INDEX": "Healthcare",
    "NIFTY_CONSUMER_DURABLES": "Consumer Durables",
    "NIFTY_CHEMICALS": "Chemicals",
    "NIFTY_CEMENT": "Cement",
    "NIFTY_OIL_GAS": "Oil & Gas",
}


def _pct(v: float, digits: int = 1) -> str:
    return f"{v:+.{digits}f}%"


def _num(v: float, digits: int = 2) -> str:
    return f"{v:,.{digits}f}"


def _date_str(ts: Any) -> str:
    return pd.Timestamp(ts).strftime("%Y-%m-%d")


def _downsample_points(points: list[dict[str, Any]], step: int) -> list[dict[str, Any]]:
    if step <= 1 or len(points) <= 20:
        return points
    out = points[::step]
    if out[-1] != points[-1]:
        out.append(points[-1])
    return out


def _year_end_return(series: pd.Series, as_of: pd.Timestamp) -> float | None:
    s = series.loc[:as_of].dropna()
    if len(s) < 2:
        return None
    ref = s.loc[: pd.Timestamp(year=as_of.year - 1, month=12, day=31)]
    if ref.empty:
        return None
    return float((s.iloc[-1] / ref.iloc[-1] - 1.0) * 100.0)


def _build_drawdown(piv: pd.DataFrame, as_of: pd.Timestamp) -> dict[str, Any] | None:
    if "NIFTY_50" not in piv.columns:
        return None
    s = piv["NIFTY_50"].loc[:as_of].dropna()
    if len(s) < 60:
        return None
    peak = s.cummax()
    dd = (s / peak - 1.0) * 100.0
    window = dd.iloc[-750:]
    ath_idx = s.loc[:as_of].idxmax()
    max_idx = window.idxmin()
    pts = [{"d": _date_str(d), "v": round(float(v), 2)} for d, v in window.items()]
    pts = _downsample_points(pts, 5)
    current = float(dd.iloc[-1])
    return {
        "id": "drawdown_zone",
        "kind": "drawdown_zone",
        "rule": "DP-1 · always",
        "title": "Nifty 50 drawdown map",
        "subtitle": "Distance from the running all-time high · last ~3 years",
        "insight": (
            f"Nifty 50 is {abs(current):.1f}% {'below' if current < 0 else 'at'} its all-time high "
            f"({_date_str(ath_idx)}). Deepest drawdown in the window: {abs(float(dd.loc[window.index].min())):.1f}% "
            f"on {_date_str(max_idx)}."
        ),
        "source_label": "Calculated",
        "formula": "close / running_max − 1 · Nifty 50 official OHLC",
        "data": {
            "points": pts,
            "zones": [-10, -20],
            "current_pct": round(current, 2),
            "max_drawdown_pct": round(float(window.min()), 2),
            "max_drawdown_date": _date_str(max_idx),
            "ath_date": _date_str(ath_idx),
        },
    }


def _build_ytd_movers(n50_piv: pd.DataFrame, as_of: pd.Timestamp) -> dict[str, Any] | None:
    if n50_piv.empty or len(n50_piv.columns) < 10:
        return None
    cur = n50_piv.loc[:as_of]
    if cur.empty:
        return None
    ref_slice = cur.loc[: pd.Timestamp(year=as_of.year - 1, month=12, day=31)]
    if ref_slice.empty:
        return None
    ref = ref_slice.ffill().iloc[-1]
    last = cur.ffill().iloc[-1]
    last_dates = cur.apply(lambda col: col.last_valid_index())
    fresh = [c for c in cur.columns if last_dates[c] is not None and (as_of - last_dates[c]).days <= 21]
    rets: list[tuple[str, float]] = []
    for sym in fresh:
        a, b = ref.get(sym), last.get(sym)
        if pd.isna(a) or pd.isna(b) or a <= 0:
            continue
        rets.append((sym, float((b / a - 1.0) * 100.0)))
    if len(rets) < 10:
        return None
    rets.sort(key=lambda x: x[1], reverse=True)
    top = rets[:5]
    bottom = list(reversed(rets[-5:]))
    items = [{"label": s, "value": round(v, 2)} for s, v in top + bottom]
    up = sum(1 for _, v in rets if v > 0)
    return {
        "id": "ytd_movers",
        "kind": "hbar",
        "rule": "DP-2 · needs ≥10 current Nifty 50 members",
        "title": "Nifty 50 YTD leaders & laggards",
        "subtitle": f"Price return from 31 Dec {as_of.year - 1} · current Nifty 50 membership",
        "insight": (
            f"{up} of {len(rets)} current Nifty 50 members are positive in {as_of.year}. "
            f"Leader {top[0][0]} {_pct(top[0][1])}; laggard {bottom[0][0]} {_pct(bottom[0][1])}."
        ),
        "source_label": "Calculated",
        "formula": "close[as_of] / close[prior year-end] − 1 · split-adjusted closes",
        "data": {"items": items, "unit": "%", "positive_negative": True, "breadth_up": up, "total": len(rets)},
    }


def _build_seasonality(piv: pd.DataFrame, as_of: pd.Timestamp) -> dict[str, Any] | None:
    if "NIFTY_50" not in piv.columns:
        return None
    s = piv["NIFTY_50"].loc[:as_of].dropna()
    if len(s) < 252 * 5:
        return None
    monthly = s.resample("ME").last().pct_change() * 100.0
    monthly = monthly.dropna()
    if len(monthly) < 24:
        return None
    month_names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    g = monthly.groupby(monthly.index.month)
    stats = g.agg(["mean", "median", lambda x: (x > 0).mean() * 100.0, "count"])
    stats.columns = ["mean", "median", "win_rate", "count"]
    items = [
        {
            "label": month_names[int(m) - 1],
            "value": round(float(row["mean"]), 2),
            "win_rate_pct": round(float(row["win_rate"]), 1),
            "count": int(row["count"]),
        }
        for m, row in stats.iterrows()
    ]
    cur_month = as_of.month
    cur_row = stats.loc[cur_month]
    best_m = int(stats["mean"].idxmax())
    worst_m = int(stats["mean"].idxmin())
    return {
        "id": "seasonality",
        "kind": "column",
        "rule": "DP-3 · needs ≥5 years of monthly history",
        "title": "Monthly seasonality · Nifty 50",
        "subtitle": "Average calendar-month price return since the archive start",
        "insight": (
            f"{month_names[cur_month - 1]} has averaged {_pct(float(cur_row['mean']))} "
            f"({float(cur_row['win_rate']):.0f}% positive, {int(cur_row['count'])} observations). "
            f"Best month: {month_names[best_m - 1]} {_pct(float(stats.loc[best_m, 'mean']))}; "
            f"weakest: {month_names[worst_m - 1]} {_pct(float(stats.loc[worst_m, 'mean']))}."
        ),
        "source_label": "Calculated",
        "formula": "mean of monthly Nifty 50 price returns grouped by calendar month",
        "data": {"items": items, "unit": "%", "highlight": month_names[cur_month - 1]},
    }


def _build_dma_regime(piv: pd.DataFrame, as_of: pd.Timestamp) -> dict[str, Any] | None:
    if "NIFTY_500" not in piv.columns:
        return None
    s = piv["NIFTY_500"].loc[:as_of].dropna()
    if len(s) < 260:
        return None
    dma = s.rolling(200, min_periods=200).mean()
    valid = pd.DataFrame({"index": s, "dma": dma}).dropna().iloc[-750:]
    if len(valid) < 60:
        return None
    above = (valid["index"] > valid["dma"]).mean() * 100.0
    last_above = bool(valid["index"].iloc[-1] > valid["dma"].iloc[-1])
    gap = (valid["index"].iloc[-1] / valid["dma"].iloc[-1] - 1.0) * 100.0
    pts = [
        {"d": _date_str(d), "index": round(float(r["index"]), 2), "dma": round(float(r["dma"]), 2)}
        for d, r in valid.iterrows()
    ]
    pts = _downsample_points(pts, 5)
    return {
        "id": "dma_regime",
        "kind": "dma_line",
        "rule": "DP-4 · always (after 200 sessions)",
        "title": "Nifty 500 vs 200-day average",
        "subtitle": "Index level and 200-session SMA · last ~3 years",
        "insight": (
            f"Nifty 500 is {abs(gap):.1f}% {'above' if gap >= 0 else 'below'} its 200-DMA "
            f"({'uptrend' if last_above else 'below trend'}); it has traded above the 200-DMA on "
            f"{above:.0f}% of sessions in the window."
        ),
        "source_label": "Calculated",
        "formula": "Nifty 500 close vs 200-session simple moving average",
        "data": {
            "points": pts,
            "pct_above": round(above, 1),
            "latest_above": last_above,
            "gap_pct": round(gap, 2),
        },
    }


def _build_ratio(piv: pd.DataFrame, as_of: pd.Timestamp) -> dict[str, Any] | None:
    need = ["NIFTY_SMALLCAP_250", "NIFTY_100"]
    if any(c not in piv.columns for c in need):
        return None
    df = piv[need].loc[:as_of].dropna()
    if len(df) < 300:
        return None
    ratio = df["NIFTY_SMALLCAP_250"] / df["NIFTY_100"]
    window = ratio.iloc[-1260:]
    rebased = window / window.iloc[0] * 100.0
    pctile = float((window <= window.iloc[-1]).mean() * 100.0)
    chg = (rebased.iloc[-1] / 100.0 - 1.0) * 100.0
    pts = [{"d": _date_str(d), "v": round(float(v), 2)} for d, v in rebased.items()]
    pts = _downsample_points(pts, 6)
    return {
        "id": "ratio_small_large",
        "kind": "ratio_line",
        "rule": "DP-5 · needs both indices",
        "title": "Smallcap vs largecap relative strength",
        "subtitle": "Nifty Smallcap 250 / Nifty 100 · last ~5 years, rebased to 100",
        "insight": (
            f"The smallcap/largecap ratio is {_pct(chg)} over the window and sits at the "
            f"{pctile:.0f}th percentile of its 5-year range."
        ),
        "source_label": "Calculated",
        "formula": "NIFTY_SMALLCAP_250 / NIFTY_100, rebased to 100 at window start",
        "data": {"points": pts, "percentile": round(pctile, 1), "change_pct": round(chg, 2)},
    }


def _build_calendar_years(piv: pd.DataFrame, as_of: pd.Timestamp) -> dict[str, Any] | None:
    if "NIFTY_50" not in piv.columns:
        return None
    s = piv["NIFTY_50"].loc[:as_of].dropna()
    if len(s) < 500:
        return None
    ye = s.groupby(s.index.year).last()
    yrs = (ye.pct_change() * 100.0).dropna()
    if len(yrs) < 5:
        return None
    items = [
        {"label": str(int(y)), "value": round(float(v), 2), "partial": int(y) == as_of.year}
        for y, v in yrs.items()
    ]
    best_y = int(yrs.idxmax())
    worst_y = int(yrs.idxmin())
    negatives = int((yrs < 0).sum())
    cur_val = float(yrs.loc[as_of.year]) if as_of.year in yrs.index else None
    return {
        "id": "calendar_year_returns",
        "kind": "column",
        "rule": "DP-6 · needs ≥5 calendar years",
        "title": "Nifty 50 calendar-year returns",
        "subtitle": "Year-end close vs prior year-end · current year is YTD",
        "insight": (
            (f"{as_of.year} YTD: {_pct(cur_val)}. " if cur_val is not None else "")
            + f"Best year: {best_y} {_pct(float(yrs.loc[best_y]))}; weakest: {worst_y} "
            f"{_pct(float(yrs.loc[worst_y]))}. Negative years: {negatives} of {len(yrs)}."
        ),
        "source_label": "Calculated",
        "formula": "last close of year / prior year last close − 1",
        "data": {"items": items, "unit": "%", "positive_negative": True},
    }


def _build_sector_ytd(piv: pd.DataFrame, as_of: pd.Timestamp) -> dict[str, Any] | None:
    rows: list[tuple[str, float]] = []
    for sym, label in SECTORAL_INDEX_LABELS.items():
        if sym not in piv.columns:
            continue
        r = _year_end_return(piv[sym], as_of)
        if r is not None:
            rows.append((label, float(r)))
    if len(rows) < 8:
        return None
    rows.sort(key=lambda x: x[1], reverse=True)
    items = [{"label": lbl, "value": round(v, 2)} for lbl, v in rows]
    up = sum(1 for _, v in rows if v > 0)
    return {
        "id": "sector_ytd",
        "kind": "hbar",
        "rule": "DP-7 · needs ≥8 sectoral indices",
        "title": "Sectoral indices · YTD price return",
        "subtitle": f"Official Nifty sectoral indices · from 31 Dec {as_of.year - 1}",
        "insight": (
            f"{up} of {len(rows)} sectoral indices are positive YTD. Strongest: {rows[0][0]} "
            f"{_pct(rows[0][1])}; weakest: {rows[-1][0]} {_pct(rows[-1][1])}."
        ),
        "source_label": "Calculated",
        "formula": "index close[as_of] / prior year-end close − 1 · Nifty Indices official OHLC",
        "data": {"items": items, "unit": "%", "positive_negative": True, "breadth_up": up, "total": len(rows)},
    }


def build_data_points_for_dates(
    index_df: pd.DataFrame,
    nifty50_eq: pd.DataFrame,
    dates: list[date],
) -> list[dict[str, Any]]:
    """Generate deterministic card payloads for each requested trading date.

    Returns one dict per date: ``{as_of_date, cards}`` (4–7 cards guaranteed when the
    archive has Nifty 50 history; fewer only if the archive itself is incomplete).
    """
    idx = index_df.copy()
    idx["date"] = pd.to_datetime(idx["date"])
    piv = idx.pivot_table(index="date", columns="index_symbol", values="close", aggfunc="last").sort_index()

    n50_piv = pd.DataFrame()
    if not nifty50_eq.empty:
        eq = nifty50_eq.copy()
        eq["date"] = pd.to_datetime(eq["date"])
        n50_piv = eq.pivot_table(index="date", columns="symbol", values="close", aggfunc="last").sort_index()

    out: list[dict[str, Any]] = []
    for d in dates:
        as_of = pd.Timestamp(d)
        cards: list[dict[str, Any]] = []
        for builder in (
            lambda: _build_drawdown(piv, as_of),
            lambda: _build_ytd_movers(n50_piv, as_of),
            lambda: _build_seasonality(piv, as_of),
            lambda: _build_dma_regime(piv, as_of),
            lambda: _build_ratio(piv, as_of),
            lambda: _build_calendar_years(piv, as_of),
            lambda: _build_sector_ytd(piv, as_of),
        ):
            card = builder()
            if card is not None:
                cards.append(card)
        out.append({"as_of_date": d, "cards": cards})
    return out


def latest_trading_dates(index_df: pd.DataFrame, n: int, as_of: date | None = None) -> list[date]:
    """Return up to ``n`` most recent Nifty 50 trading dates in the archive (oldest → newest)."""
    if index_df.empty:
        return []
    d = pd.to_datetime(index_df.loc[index_df["index_symbol"] == "NIFTY_50", "date"])
    if as_of is not None:
        d = d[d <= pd.Timestamp(as_of)]
    uniq = sorted(set(d.dt.date.tolist()))
    return uniq[-n:]
