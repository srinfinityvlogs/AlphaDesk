"""Quarterly financial results maths, manual file parsing and sector aggregates (fund_v1.0).

All values are ₹ crore except EPS (₹ per share). Everything here is deterministic and
documented in DATA_AVAILABILITY.md and /methodology:

- ``fy_label`` uses the Indian fiscal year: Q1 = Jun, Q2 = Sep, Q3 = Dec, Q4 = Mar.
- OPM % = operating profit / revenue × 100 (when both are present and revenue > 0).
- Sales YoY % = (revenue / same-quarter-last-year revenue − 1) × 100 (both must be > 0).
- Profit YoY % = (net profit / same-quarter-last-year net profit − 1) × 100 when both are
  positive. Loss-making bases are never shown as a misleading percentage: instead
  ``profit_turn_flag`` is one of TURNAROUND (loss → profit), SWING_TO_LOSS (profit → loss),
  LOSS_NARROWED or LOSS_WIDENED, and profit YoY is ``NULL`` (displayed as NM).
- Post-result move %: requires a precise filing timestamp (``filed_at``). A result filed at
  or before the 15:30 IST close on a trading day is measured from the prior session close to
  that session's close; a result filed after 15:30 IST, or on a non-trading day, is measured
  on the next trading session (close vs prior close, split/bonus adjusted).
- Sector Revenue & Profit (``fund_v1.0``): for each sector and quarter, one result per company
  is used (CONSOLIDATED preferred over STANDALONE), giving equal-company-weight medians,
  ₹ cr totals, profit-up/down counts and filing progress (reported / active mapped members).
  ``blended_score`` (0–100, rank 1 = strongest) is a size-adjusted percentile blend of
  median profit YoY (40%), median sales YoY (30%) and profit-up breadth (30%), re-normalised
  over available components, with YoY winsorised at ±200%. Only sectors with at least two
  reported companies are ranked.
"""

from __future__ import annotations

import math
import re
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

try:  # IST tz; zoneinfo is in the stdlib (Python 3.9+)
    from zoneinfo import ZoneInfo

    IST = ZoneInfo("Asia/Kolkata")
except Exception:  # pragma: no cover
    IST = None

BASIS_ORDER = {"CONSOLIDATED": 0, "STANDALONE": 1}
CUTOFF_IST = time(15, 30)
NUMERIC_FIELDS = ("revenue_cr", "op_profit_cr", "net_profit_cr", "eps")

COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "symbol": ("symbol", "ticker", "nse_symbol", "scrip", "stock", "stock_symbol"),
    "period_end": ("period_end", "quarter_end", "quarter_ending", "period", "quarter"),
    "basis": ("basis", "consolidated_standalone"),
    "revenue_cr": ("revenue_cr", "sales_cr", "revenue", "sales", "total_revenue_cr", "total_revenue"),
    "op_profit_cr": (
        "op_profit_cr",
        "operating_profit_cr",
        "operating_profit",
        "op_profit",
        "operating_income_cr",
        "operating_income",
    ),
    "net_profit_cr": ("net_profit_cr", "net_profit", "pat_cr", "profit_cr", "net_income_cr", "net_income"),
    "eps": ("eps", "eps_rs", "diluted_eps", "basic_eps"),
    "filed_at": ("filed_at", "released_at", "result_time", "filing_timestamp"),
    "filed_date": ("filed_date", "result_date", "announcement_date", "board_meeting_date"),
}


def fy_quarter_info(period_end: date) -> tuple[int, int, str]:
    """Return (quarter 1–4, fiscal_year, 'Q2 FY27') for an Indian fiscal period end."""
    m = period_end.month
    fiscal_year = period_end.year + 1 if m >= 4 else period_end.year
    quarter = ((m - 4) % 12) // 3 + 1
    return quarter, fiscal_year, f"Q{quarter} FY{str(fiscal_year)[-2:]}"


def _round(v: float | None, digits: int = 2) -> float | None:
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, digits)


def compute_opm(op_profit_cr: float | None, revenue_cr: float | None) -> float | None:
    if op_profit_cr is None or revenue_cr is None or revenue_cr <= 0:
        return None
    return _round(op_profit_cr / revenue_cr * 100.0)


def compute_sales_yoy(cur_rev: float | None, prev_rev: float | None) -> float | None:
    if cur_rev is None or prev_rev is None or cur_rev <= 0 or prev_rev <= 0:
        return None
    return _round((cur_rev / prev_rev - 1.0) * 100.0)


def profit_yoy_and_flag(
    cur: float | None, prev: float | None
) -> tuple[float | None, str | None]:
    """Profit YoY % with honest NM flags when either quarter is loss-making."""
    if cur is None or prev is None:
        return None, None
    if abs(cur) < 1e-9 or abs(prev) < 1e-9:
        return None, None
    if prev > 0 and cur > 0:
        return _round((cur / prev - 1.0) * 100.0), None
    if prev < 0 and cur > 0:
        return None, "TURNAROUND"
    if prev > 0 and cur < 0:
        return None, "SWING_TO_LOSS"
    if prev < 0 and cur < 0:
        return None, ("LOSS_NARROWED" if cur > prev else "LOSS_WIDENED")
    return None, None


def compute_post_move(
    filed_at: datetime | None,
    session_dates: list[date],
    adj_closes: list[float],
) -> float | None:
    """Next-session (or same-session if filed ≤ 15:30 IST) move % after a result timestamp."""
    if filed_at is None or not session_dates:
        return None
    if filed_at.tzinfo is None:
        ts = filed_at.replace(tzinfo=IST) if IST else filed_at
    else:
        ts = filed_at.astimezone(IST) if IST else filed_at
    f_date = ts.date()
    f_time = ts.timetz().replace(tzinfo=None) if hasattr(ts, "timetz") else ts.time()
    idx: int | None = None
    for i, d in enumerate(session_dates):
        if d > f_date or (d == f_date and f_time <= CUTOFF_IST):
            idx = i
            break
    if idx is None or idx == 0:
        return None
    prev = adj_closes[idx - 1]
    cur = adj_closes[idx]
    if not prev or prev <= 0 or cur is None or (isinstance(cur, float) and math.isnan(cur)):
        return None
    return _round((cur / prev - 1.0) * 100.0)


# --- Manual CSV / Excel parsing ---------------------------------------------------------


def _norm_header(h: Any) -> str:
    s = str(h).strip().lower()
    s = re.sub(r"[^a-z0-9]+", "_", s).strip("_")
    return s


def _parse_number(val: Any) -> tuple[float | None, bool]:
    """Return (value, ok). Blank / dash / NA → (None, True); unparseable text → (None, False)."""
    if val is None:
        return None, True
    if isinstance(val, (int, float, np.integer, np.floating)):
        if isinstance(val, (float, np.floating)) and math.isnan(float(val)):
            return None, True
        return float(val), True
    s = str(val).strip()
    if s == "" or s.lower() in {"na", "n/a", "nm", "-", "—", "null", "none", "nan"}:
        return None, True
    neg = s.startswith("(") and s.endswith(")")
    if neg:
        s = s[1:-1]
    s = s.replace("₹", "").replace(",", "").replace("%", "").replace("cr", "").replace("CR", "").strip()
    try:
        f = float(s)
    except ValueError:
        return None, False
    return (-f if neg else f), True


def _parse_date(val: Any) -> date | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    if isinstance(val, pd.Timestamp):
        return None if pd.isna(val) else val.date()
    s = str(val).strip()
    if not s or s.lower() in {"nan", "nat", "none"}:
        return None
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d-%b-%Y", "%d %b %Y", "%b %d, %Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(s[:11].strip() if fmt == "%d-%b-%Y" else s, fmt).date()
        except ValueError:
            continue
    # Fallback to pandas (handles ISO timestamps and Excel serial strings)
    try:
        ts = pd.to_datetime(s, dayfirst=("/" in s and s.split("/")[0].isdigit() and len(s.split("/")[0]) <= 2))
        if pd.isna(ts):
            return None
        return ts.date()
    except Exception:
        return None


def _parse_timestamp(val: Any) -> datetime | None:
    if val is None:
        return None
    if isinstance(val, pd.Timestamp):
        if pd.isna(val):
            return None
        ts = val.to_pydatetime()
        return ts.tz_localize(IST) if (ts.tzinfo is None and IST) else ts
    if isinstance(val, datetime):
        return val.replace(tzinfo=IST) if (val.tzinfo is None and IST) else val
    if isinstance(val, date):
        return None  # date-only carries no filing time
    s = str(val).strip()
    if not s or s.lower() in {"nan", "nat", "none", "-"}:
        return None
    if len(s) <= 10 and ("-" in s or "/" in s):
        return None  # date-only
    try:
        ts = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        try:
            ts = pd.to_datetime(s, dayfirst=True).to_pydatetime()
        except Exception:
            return None
    if ts.tzinfo is None and IST:
        ts = ts.replace(tzinfo=IST)
    return ts


def _map_columns(columns: list[Any]) -> dict[str, str]:
    norm = {_norm_header(c): str(c) for c in columns}
    mapped: dict[str, str] = {}
    for field, aliases in COLUMN_ALIASES.items():
        for a in aliases:
            if a in norm:
                mapped[field] = norm[a]
                break
    return mapped


def read_results_file(file_path: str | Path) -> dict[str, Any]:
    """Parse a manual financial-results CSV or Excel upload.

    Required columns: ``symbol``, ``period_end`` (plus at least one of revenue_cr,
    op_profit_cr, net_profit_cr, eps). Optional: basis (default CONSOLIDATED), filed_at
    (ISO timestamp, assumed IST when naive), filed_date. Returns ``{"rows": [...],
    "errors": [...]}``; rows are normalised dicts without stock_ids.
    """
    p = Path(file_path)
    if not p.exists():
        raise FileNotFoundError(f"Results file not found: {p}")
    suffix = p.suffix.lower()
    if suffix in {".xlsx", ".xlsm"}:
        df = pd.read_excel(p, dtype=object, engine="openpyxl")
    elif suffix == ".csv":
        df = pd.read_csv(p, dtype=object)
    else:
        raise ValueError("Unsupported file type. Upload a .csv, .xlsx or .xlsm file.")
    if df.empty:
        return {"rows": [], "errors": ["The file has no data rows."]}

    mapping = _map_columns(list(df.columns))
    missing = [f for f in ("symbol", "period_end") if f not in mapping]
    if missing:
        raise ValueError(
            f"Missing required column(s): {', '.join(missing)}. Expected headers: symbol, period_end, "
            "basis, revenue_cr, op_profit_cr, net_profit_cr, eps, filed_at (or filed_date)."
        )
    if not any(f in mapping for f in NUMERIC_FIELDS):
        raise ValueError(
            "At least one numeric column is required: revenue_cr, op_profit_cr, net_profit_cr or eps."
        )

    rows: list[dict[str, Any]] = []
    errors: list[str] = []
    for pos, (_, raw) in enumerate(df.iterrows(), start=2):
        symbol = str(raw.get(mapping["symbol"], "") or "").strip().upper()
        if not symbol or symbol == "NAN":
            # Skip fully blank lines silently
            if all(_is_blank(v) for v in raw.values):
                continue
            errors.append(f"Row {pos}: missing symbol")
            continue
        period_end = _parse_date(raw.get(mapping["period_end"]))
        if period_end is None:
            errors.append(f"Row {pos} ({symbol}): could not parse period_end")
            continue
        basis = str(raw.get(mapping["basis"], "") or "").strip().upper() if "basis" in mapping else ""
        if not basis or basis == "NAN":
            basis = "CONSOLIDATED"
        if basis not in {"CONSOLIDATED", "STANDALONE"}:
            errors.append(f"Row {pos} ({symbol}): basis must be CONSOLIDATED or STANDALONE")
            continue
        nums: dict[str, float | None] = {}
        bad = False
        for f in NUMERIC_FIELDS:
            val, ok = _parse_number(raw.get(mapping[f]) if f in mapping else None)
            if not ok:
                errors.append(f"Row {pos} ({symbol}): could not parse {f}")
                bad = True
                break
            nums[f] = val
        if bad:
            continue
        if all(nums[f] is None for f in NUMERIC_FIELDS):
            errors.append(f"Row {pos} ({symbol}): no numeric values supplied")
            continue
        if nums["revenue_cr"] is not None and nums["revenue_cr"] <= 0:
            errors.append(f"Row {pos} ({symbol}): revenue_cr must be positive")
            continue
        filed_at = _parse_timestamp(raw.get(mapping["filed_at"])) if "filed_at" in mapping else None
        filed_date = _parse_date(raw.get(mapping["filed_date"])) if "filed_date" in mapping else None
        if filed_at is not None:
            filed_date = filed_at.astimezone(IST).date() if IST else filed_at.date()
        rows.append(
            {
                "symbol": symbol,
                "period_end": period_end,
                "basis": basis,
                **nums,
                "filed_at": filed_at,
                "filed_date": filed_date,
            }
        )
    return {"rows": rows, "errors": errors}


def _is_blank(v: Any) -> bool:
    if v is None:
        return True
    if isinstance(v, float) and math.isnan(v):
        return True
    return str(v).strip() == ""


# --- Sector aggregation (fund_v1.0) -----------------------------------------------------


def _pct_rank(series: pd.Series) -> pd.Series:
    out = pd.Series(np.nan, index=series.index, dtype="float64")
    valid = series.notna()
    n = int(valid.sum())
    if n == 1:
        out.loc[valid] = 1.0
    elif n > 1:
        out.loc[valid] = series[valid].rank(method="average", pct=True)
    return out


def aggregate_sector_fundamentals(
    results_df: pd.DataFrame,
    members_df: pd.DataFrame,
    *,
    min_reported: int = 2,
    yoy_clip_pct: float = 200.0,
    formula_version: str = "fund_v1.0",
) -> list[dict[str, Any]]:
    """Aggregate quarterly results into sector × quarter rows (all active mapped sectors).

    ``results_df`` needs: stock_id, period_end, basis, revenue_cr, op_profit_cr, opm_pct,
    net_profit_cr, sales_yoy_pct, profit_yoy_pct.
    ``members_df`` needs: stock_id, sector_id (one row per active mapped member).
    Every sector in ``members_df`` gets a row for every period present in ``results_df`` so
    the UI can show "0 of N results in"; only sectors with >= ``min_reported`` reported
    companies receive blended ranks and growth ranks.
    """
    if not results_df.empty and "period_end" in results_df.columns:
        res = results_df.copy()
        res["period_end"] = pd.to_datetime(res["period_end"]).dt.date
    else:
        res = pd.DataFrame()
    if members_df.empty or res.empty:
        return []

    sectors = sorted(members_df["sector_id"].dropna().astype(int).unique().tolist())
    totals = members_df.groupby("sector_id")["stock_id"].nunique().to_dict()
    periods = sorted(res["period_end"].dropna().unique().tolist())

    # One result per company and quarter: CONSOLIDATED preferred over STANDALONE.
    res["_pref"] = res["basis"].map(lambda b: BASIS_ORDER.get(str(b).upper(), 2))
    res = res.sort_values(["stock_id", "period_end", "_pref", "filed_date" if "filed_date" in res.columns else "period_end"])
    preferred = res.drop_duplicates(subset=["stock_id", "period_end"], keep="first")

    merged = preferred.merge(members_df[["stock_id", "sector_id"]].drop_duplicates("stock_id"), on="stock_id", how="inner")
    rows: list[dict[str, Any]] = []
    for period in periods:
        p = merged[merged["period_end"] == period]
        q, fy, fy_label = fy_quarter_info(period)
        for sid in sectors:
            sub = p[p["sector_id"] == sid]
            if not sub.empty:
                has_val = sub["revenue_cr"].notna() | sub["net_profit_cr"].notna()
                rep = sub[has_val]
            else:
                rep = sub
            n_rep = int(len(rep))
            sales_vals = rep["sales_yoy_pct"].dropna() if n_rep else pd.Series(dtype=float)
            profit_vals = rep["profit_yoy_pct"].dropna() if n_rep else pd.Series(dtype=float)
            opm_vals = rep["opm_pct"].dropna() if n_rep else pd.Series(dtype=float)
            rev_sum = float(rep["revenue_cr"].sum()) if n_rep and rep["revenue_cr"].notna().any() else None
            np_sum = float(rep["net_profit_cr"].sum()) if n_rep and rep["net_profit_cr"].notna().any() else None
            rows.append(
                {
                    "sector_id": int(sid),
                    "period_end": period,
                    "fy_label": fy_label,
                    "basis": "PREFERRED",
                    "reported_count": n_rep,
                    "total_members": int(totals.get(sid, 0)),
                    "median_sales_yoy_pct": _round(sales_vals.median()) if len(sales_vals) else None,
                    "median_profit_yoy_pct": _round(profit_vals.median()) if len(profit_vals) else None,
                    "total_revenue_cr": _round(rev_sum, 1),
                    "total_net_profit_cr": _round(np_sum, 1),
                    "median_opm_pct": _round(opm_vals.median()) if len(opm_vals) else None,
                    "profit_up_count": int((profit_vals > 0).sum()) if len(profit_vals) else 0,
                    "profit_down_count": int((profit_vals < 0).sum()) if len(profit_vals) else 0,
                    "blended_score": None,
                    "blended_rank": None,
                    "profit_growth_rank": None,
                    "sales_growth_rank": None,
                    "formula_version": formula_version,
                }
            )

    out = pd.DataFrame(rows)
    # Ranks are computed per quarter across sectors meeting the coverage threshold.
    for period, idx in out.groupby("period_end").groups.items():
        block = out.loc[idx]
        eligible = block["reported_count"] >= int(min_reported)
        p_profit = block["median_profit_yoy_pct"].clip(-yoy_clip_pct, yoy_clip_pct)
        p_sales = block["median_sales_yoy_pct"].clip(-yoy_clip_pct, yoy_clip_pct)
        prof_pct = _pct_rank(p_profit.where(eligible))
        sales_pct = _pct_rank(p_sales.where(eligible))
        denom = block["profit_up_count"] + block["profit_down_count"]
        breadth = (block["profit_up_count"] / denom.where(denom > 0)).where(eligible)
        breadth_pct = _pct_rank(breadth)

        comps = pd.DataFrame(
            {
                "p": prof_pct * 0.40,
                "s": sales_pct * 0.30,
                "b": breadth_pct * 0.30,
            }
        )
        weights = pd.DataFrame(
            {
                "p": prof_pct.notna().astype(float) * 0.40,
                "s": sales_pct.notna().astype(float) * 0.30,
                "b": breadth_pct.notna().astype(float) * 0.30,
            }
        )
        wsum = weights.sum(axis=1)
        score = comps.sum(axis=1) / wsum.where(wsum > 0) * 100.0
        score = score.where(eligible & (wsum > 0))
        out.loc[idx, "blended_score"] = score.round(2)
        out.loc[idx, "blended_rank"] = score.rank(ascending=False, method="min").astype("Int64").to_numpy()
        out.loc[idx, "profit_growth_rank"] = (
            p_profit.where(eligible).rank(ascending=False, method="min").astype("Int64").to_numpy()
        )
        out.loc[idx, "sales_growth_rank"] = (
            p_sales.where(eligible).rank(ascending=False, method="min").astype("Int64").to_numpy()
        )

    # Convert numpy/NA values to plain Python types for SQLAlchemy
    records: list[dict[str, Any]] = []
    for rec in out.to_dict(orient="records"):
        clean: dict[str, Any] = {}
        for k, v in rec.items():
            if v is None or v is pd.NA or v is pd.NaT:
                clean[k] = None
            elif isinstance(v, float) and math.isnan(v):
                clean[k] = None
            elif k in {"sector_id", "reported_count", "total_members", "profit_up_count", "profit_down_count"}:
                clean[k] = int(v)
            elif k in {"blended_rank", "profit_growth_rank", "sales_growth_rank"}:
                clean[k] = None if pd.isna(v) else int(v)
            elif k == "period_end":
                clean[k] = v
            elif k in {"fy_label", "basis", "formula_version"}:
                clean[k] = str(v)
            else:
                clean[k] = None if (isinstance(v, float) and math.isnan(v)) else float(v)
        records.append(clean)
    return records
