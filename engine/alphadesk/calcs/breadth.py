"""Daily Market Breadth, Trade-Regime Checklist, Cap & Sector Breakdown (breadth_v1.0)."""

from __future__ import annotations

from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from alphadesk.config import BreadthConfig


def _safe_pct(num: int, denom: int) -> float | None:
    if denom <= 0:
        return None
    return round((num / denom) * 100.0, 2)


def _breadth_label(pct_50: float | None, cfg: BreadthConfig) -> str:
    if pct_50 is None:
        return "Mixed"
    if pct_50 < cfg.weak_50dma_threshold:
        return "Weak"
    if pct_50 >= cfg.strong_50dma_threshold:
        return "Strong"
    return "Mixed"


def compute_regime_checklist(
    day_row: dict[str, Any],
    idx_metrics: dict[str, dict[str, float | bool | None]],
    leader_pct_above_50: float | None,
) -> tuple[int, str, dict[str, Any]]:
    """Evaluate 10 transparent EOD Trend (5) + Breadth (5) checks.

    Returns (score_out_of_10, label, detail_dict).
    """
    mid = idx_metrics.get("NIFTY_MIDCAP_150", {})
    sml = idx_metrics.get("NIFTY_SMALLCAP_250", {})

    up_5d = int(day_row["up_20pct_5d"])
    dn_5d = int(day_row["down_20pct_5d"])
    up_10d = int(day_row["up_20pct_10d"])
    dn_10d = int(day_row["down_20pct_10d"])
    pct_50 = day_row.get("pct_above_50dma")

    ratio_5d_ok = (up_5d >= 2 * dn_5d and up_5d > 0) if dn_5d > 0 else up_5d > 0
    ratio_10d_ok = (up_10d >= 2 * dn_10d and up_10d > 0) if dn_10d > 0 else up_10d > 0

    trend_checks = [
        {
            "key": "midcap_above_20dma",
            "label": "Nifty Midcap 150 above 20 DMA",
            "passed": bool(mid.get("above_20dma")),
            "available": mid.get("above_20dma") is not None,
        },
        {
            "key": "midcap_20dma_rising",
            "label": "Nifty Midcap 150 20 DMA rising (vs 5D ago)",
            "passed": bool(mid.get("dma20_rising")),
            "available": mid.get("dma20_rising") is not None,
        },
        {
            "key": "smallcap_above_20dma",
            "label": "Nifty Smallcap 250 above 20 DMA",
            "passed": bool(sml.get("above_20dma")),
            "available": sml.get("above_20dma") is not None,
        },
        {
            "key": "smallcap_20dma_rising",
            "label": "Nifty Smallcap 250 20 DMA rising (vs 5D ago)",
            "passed": bool(sml.get("dma20_rising")),
            "available": sml.get("dma20_rising") is not None,
        },
        {
            "key": "leaders_above_50dma",
            "label": ">=50% of liquid RS leaders above 50 DMA",
            "passed": bool(leader_pct_above_50 is not None and leader_pct_above_50 >= 50.0),
            "available": leader_pct_above_50 is not None,
            "value": round(leader_pct_above_50, 1) if leader_pct_above_50 is not None else None,
        },
    ]

    breadth_checks = [
        {
            "key": "universe_above_50dma",
            "label": ">=50% of mainboard stocks above 50 DMA",
            "passed": bool(pct_50 is not None and pct_50 >= 50.0),
            "available": pct_50 is not None,
            "value": pct_50,
        },
        {
            "key": "thrust_5d_ratio",
            "label": "5-day +20% movers >= 2x -20% movers",
            "passed": bool(ratio_5d_ok),
            "available": True,
            "value": f"{up_5d} vs {dn_5d}",
        },
        {
            "key": "thrust_10d_ratio",
            "label": "10-day +20% movers >= 2x -20% movers",
            "passed": bool(ratio_10d_ok),
            "available": True,
            "value": f"{up_10d} vs {dn_10d}",
        },
        {
            "key": "net_1m_highs_positive",
            "label": "1-month new highs >= 1-month new lows",
            "passed": bool(day_row["nh_1m"] >= day_row["nl_1m"]),
            "available": day_row["n_elig_20dma"] > 0,
            "value": int(day_row["nh_1m"]) - int(day_row["nl_1m"]),
        },
        {
            "key": "daily_4p5_thrust_balance",
            "label": "Up 4.5%+ stocks >= Down 4.5%+ stocks",
            "passed": bool(day_row["up_4p5_pct"] >= day_row["down_4p5_pct"]),
            "available": True,
            "value": f"{day_row['up_4p5_pct']} vs {day_row['down_4p5_pct']}",
        },
    ]

    trend_score = sum(1 for c in trend_checks if c["passed"])
    breadth_score = sum(1 for c in breadth_checks if c["passed"])
    total = trend_score + breadth_score

    if total >= 8:
        label = "Size big"
    elif total >= 5:
        label = "Play small"
    else:
        label = "Stay in cash"

    detail = {
        "trend_score": trend_score,
        "breadth_score": breadth_score,
        "trend_checks": trend_checks,
        "breadth_checks": breadth_checks,
    }
    return total, label, detail


def build_index_regime_metrics(index_df: pd.DataFrame) -> dict[date, dict[str, dict[str, float | bool | None]]]:
    """Compute rolling 20 DMA & 5-session slope for Midcap 150 and Smallcap 250."""
    out: dict[date, dict[str, dict[str, float | bool | None]]] = {}
    if index_df.empty:
        return out
    for sym in ("NIFTY_MIDCAP_150", "NIFTY_SMALLCAP_250"):
        sub = index_df[index_df["symbol"] == sym].sort_values("trade_date").copy()
        if sub.empty:
            continue
        sub["sma20"] = sub["close"].rolling(20, min_periods=20).mean()
        sub["sma20_5d_ago"] = sub["sma20"].shift(5)
        for _, r in sub.iterrows():
            td = r["trade_date"]
            sma20 = r["sma20"]
            sma20_prev = r["sma20_5d_ago"]
            above = bool(r["close"] > sma20) if pd.notna(sma20) else None
            rising = bool(sma20 > sma20_prev) if pd.notna(sma20) and pd.notna(sma20_prev) else None
            out.setdefault(td, {})[sym] = {
                "close": float(r["close"]),
                "sma20": float(sma20) if pd.notna(sma20) else None,
                "above_20dma": above,
                "dma20_rising": rising,
            }
    return out


def compute_breadth_rows(
    ind_df: pd.DataFrame,
    stock_meta: pd.DataFrame,
    index_df: pd.DataFrame,
    cfg: BreadthConfig | None = None,
    universe: str = "NSE_MAIN",
) -> list[dict[str, Any]]:
    """Aggregate daily MarketBreadthDaily rows from indicator DataFrame + stock metadata.

    stock_meta columns: stock_id, amfi_category, cap_source, sector_name, is_etf_or_reit
    """
    cfg = cfg or BreadthConfig()
    if ind_df.empty:
        return []

    merged = ind_df.merge(stock_meta, on="stock_id", how="left")
    merged = merged[~merged["is_etf_or_reit"].fillna(False)].copy()
    if merged.empty:
        return []

    idx_regime_by_dt = build_index_regime_metrics(index_df)
    rows: list[dict[str, Any]] = []

    for td, grp in merged.groupby("trade_date", sort=True):
        r1d = grp["ret_1d"]
        advances = int((r1d > 0).sum())
        declines = int((r1d < 0).sum())
        unchanged = int((r1d == 0).sum())
        total = advances + declines + unchanged
        # A/D ratio is undefined when there are no declining stocks (display N/A, not a huge ratio)
        ad_ratio = round(advances / declines, 2) if declines > 0 else None

        elig_20 = grp[grp["sma_20"].notna()]
        abv_20 = int((elig_20["adj_close"] > elig_20["sma_20"]).sum())
        blw_20 = int((elig_20["adj_close"] <= elig_20["sma_20"]).sum())
        pct_20 = _safe_pct(abv_20, len(elig_20))

        elig_50 = grp[grp["sma_50"].notna()]
        abv_50 = int((elig_50["adj_close"] > elig_50["sma_50"]).sum())
        blw_50 = int((elig_50["adj_close"] <= elig_50["sma_50"]).sum())
        pct_50 = _safe_pct(abv_50, len(elig_50))

        elig_200 = grp[grp["sma_200"].notna()]
        abv_200 = int((elig_200["adj_close"] > elig_200["sma_200"]).sum())
        blw_200 = int((elig_200["adj_close"] <= elig_200["sma_200"]).sum())
        pct_200 = _safe_pct(abv_200, len(elig_200))

        up_4p5 = int((r1d >= cfg.big_move_pct).sum())
        dn_4p5 = int((r1d <= -cfg.big_move_pct).sum())
        up_5d = int((grp["ret_1w"] >= cfg.thrust_5d_pct).sum())
        dn_5d = int((grp["ret_1w"] <= -cfg.thrust_5d_pct).sum())
        up_10d = int((grp["ret_10d"] >= cfg.thrust_10d_pct).sum())
        dn_10d = int((grp["ret_10d"] <= -cfg.thrust_10d_pct).sum())

        nh_1m = int(grp["is_nh_1m"].sum())
        nl_1m = int(grp["is_nl_1m"].sum())
        nh_3m = int(grp["is_nh_3m"].sum())
        nl_3m = int(grp["is_nl_3m"].sum())
        nh_6m = int(grp["is_nh_6m"].sum())
        nl_6m = int(grp["is_nl_6m"].sum())
        nh_52w = int(grp["is_nh_52w"].sum())
        nl_52w = int(grp["is_nl_52w"].sum())

        stg = grp["stage"].value_counts()
        stg_bo = int(stg.get("Breakout", 0))
        stg_up = int(stg.get("Uptrend", 0))
        stg_pb = int(stg.get("Pullback", 0))
        stg_sw = int(stg.get("Sideways", 0))
        stg_dn = int(stg.get("Downtrend", 0))

        # Liquid RS leaders % above 50 DMA for regime check
        leaders = grp[(grp["rs_rank"] >= 80) & (grp["at20_cr"] >= cfg.liquid_turnover_cr) & grp["sma_50"].notna()]
        leader_pct_50 = (
            float((leaders["adj_close"] > leaders["sma_50"]).mean() * 100.0) if len(leaders) >= 10 else None
        )

        # Cap-tier breakdown (Large / Mid / Small / Micro)
        cap_breakdown: dict[str, Any] = {}
        grp_cap = grp.copy()
        grp_cap["cap_bucket"] = grp_cap["amfi_category"].fillna("Micro")
        has_amfi = bool((grp_cap["cap_source"] == "AMFI").any())
        cap_breakdown["cap_source"] = "AMFI" if has_amfi else "NSE_INDEX_PROXY"
        tiers: list[dict[str, Any]] = []
        for tier in ("Large", "Mid", "Small", "Micro"):
            sub = grp_cap[grp_cap["cap_bucket"] == tier]
            if sub.empty:
                continue
            s50 = sub[sub["sma_50"].notna()]
            s200 = sub[sub["sma_200"].notna()]
            tiers.append(
                {
                    "tier": tier,
                    "count": int(len(sub)),
                    "n_50dma": int(len(s50)),
                    "pct_above_50dma": _safe_pct(int((s50["adj_close"] > s50["sma_50"]).sum()), len(s50)),
                    "n_200dma": int(len(s200)),
                    "pct_above_200dma": _safe_pct(int((s200["adj_close"] > s200["sma_200"]).sum()), len(s200)),
                    "advances": int((sub["ret_1d"] > 0).sum()),
                    "declines": int((sub["ret_1d"] < 0).sum()),
                }
            )
        cap_breakdown["tiers"] = tiers

        # Sector breadth (only sectors with >= 5 stocks)
        sec_rows: list[dict[str, Any]] = []
        sec_grp = grp[grp["sector_name"].notna()]
        for sname, ssub in sec_grp.groupby("sector_name"):
            if len(ssub) < 5:
                continue
            s50 = ssub[ssub["sma_50"].notna()]
            s200 = ssub[ssub["sma_200"].notna()]
            pct_s50 = _safe_pct(int((s50["adj_close"] > s50["sma_50"]).sum()), len(s50))
            pct_s200 = _safe_pct(int((s200["adj_close"] > s200["sma_200"]).sum()), len(s200))
            sec_rows.append(
                {
                    "sector": str(sname),
                    "count": int(len(ssub)),
                    "advances": int((ssub["ret_1d"] > 0).sum()),
                    "declines": int((ssub["ret_1d"] < 0).sum()),
                    "pct_above_50dma": pct_s50,
                    "pct_above_200dma": pct_s200,
                    "avg_ret_1d": round(float(np.nanmean(ssub["ret_1d"])), 2) if ssub["ret_1d"].notna().any() else None,
                }
            )
        sec_rows.sort(key=lambda x: (x["pct_above_50dma"] if x["pct_above_50dma"] is not None else -1), reverse=True)

        base_row: dict[str, Any] = {
            "trade_date": td,
            "universe": universe,
            "advances": advances,
            "declines": declines,
            "unchanged": unchanged,
            "total_stocks": total,
            "ad_ratio": ad_ratio,
            "n_elig_20dma": int(len(elig_20)),
            "above_20dma": abv_20,
            "below_20dma": blw_20,
            "pct_above_20dma": pct_20,
            "n_elig_50dma": int(len(elig_50)),
            "above_50dma": abv_50,
            "below_50dma": blw_50,
            "pct_above_50dma": pct_50,
            "n_elig_200dma": int(len(elig_200)),
            "above_200dma": abv_200,
            "below_200dma": blw_200,
            "pct_above_200dma": pct_200,
            "up_4p5_pct": up_4p5,
            "down_4p5_pct": dn_4p5,
            "up_20pct_5d": up_5d,
            "down_20pct_5d": dn_5d,
            "up_20pct_10d": up_10d,
            "down_20pct_10d": dn_10d,
            "nh_1m": nh_1m,
            "nl_1m": nl_1m,
            "nh_3m": nh_3m,
            "nl_3m": nl_3m,
            "nh_6m": nh_6m,
            "nl_6m": nl_6m,
            "nh_52w": nh_52w,
            "nl_52w": nl_52w,
            "stage_breakout": stg_bo,
            "stage_uptrend": stg_up,
            "stage_pullback": stg_pb,
            "stage_sideways": stg_sw,
            "stage_downtrend": stg_dn,
            "breadth_label": _breadth_label(pct_50, cfg),
        }

        reg_score, reg_label, reg_detail = compute_regime_checklist(
            base_row, idx_regime_by_dt.get(td, {}), leader_pct_50
        )
        base_row["regime_score"] = reg_score
        base_row["regime_label"] = reg_label
        base_row["regime_json"] = reg_detail
        base_row["cap_breakdown_json"] = cap_breakdown
        base_row["sector_breadth_json"] = sec_rows
        base_row["formula_version"] = cfg.formula_version
        rows.append(base_row)

    return rows
