"""Corporate action split/bonus adjustment & >35% price-jump anomaly detector."""

from __future__ import annotations

from datetime import date
from typing import Any

import pandas as pd
from sqlalchemy import select
from sqlalchemy.engine import Connection

from alphadesk.db import upsert_rows
from alphadesk.models import CorporateAction, DailyPrice, Stock


def compute_adj_factors_for_series(
    trade_dates: pd.Series,
    actions: list[tuple[date, float]],
) -> pd.Series:
    """Compute cumulative adjustment factor for each trade_date given verified (ex_date, adj_multiplier).

    Rows strictly BEFORE `ex_date` are multiplied by `adj_multiplier`.
    Example: 10->2 split has adj_multiplier = 0.2; dates before ex_date get 0.2, on/after get 1.0.
    Multiple splits compound multiplicatively.
    """
    factors = pd.Series(1.0, index=trade_dates.index, dtype="float64")
    if not actions:
        return factors
    for ex_dt, mult in actions:
        if mult is None or mult <= 0 or mult == 1.0:
            continue
        mask = trade_dates < ex_dt
        factors.loc[mask] = factors.loc[mask] * float(mult)
    return factors


def detect_price_jump_anomalies(
    conn: Connection,
    target_date: date,
    threshold_pct: float = 35.0,
) -> list[dict[str, Any]]:
    """Detect stocks whose close moved >= threshold_pct vs PRIOR trading day's raw close without verified action."""
    # Find latest prior date in daily_prices
    prev_dt = conn.execute(
        select(DailyPrice.trade_date)
        .where(DailyPrice.trade_date < target_date)
        .order_by(DailyPrice.trade_date.desc())
        .limit(1)
    ).scalar_one_or_none()
    if prev_dt is None:
        return []

    today_rows = conn.execute(
        select(DailyPrice.stock_id, DailyPrice.close)
        .where(DailyPrice.trade_date == target_date)
    ).all()
    prev_map = {
        r.stock_id: r.close
        for r in conn.execute(
            select(DailyPrice.stock_id, DailyPrice.close)
            .where(DailyPrice.trade_date == prev_dt)
        ).all()
    }
    verified_actions = {
        r.stock_id
        for r in conn.execute(
            select(CorporateAction.stock_id)
            .where(CorporateAction.ex_date == target_date)
            .where(CorporateAction.verified.is_(True))
        ).all()
    }

    sym_map = {
        r.stock_id: r.symbol
        for r in conn.execute(select(Stock.stock_id, Stock.symbol)).all()
    }

    anomalies: list[dict[str, Any]] = []
    for sid, cur_close in today_rows:
        if sid in verified_actions:
            continue
        prev_close = prev_map.get(sid)
        if not prev_close or prev_close <= 0:
            continue
        jump_pct = ((cur_close / prev_close) - 1.0) * 100.0
        if abs(jump_pct) >= threshold_pct:
            anomalies.append(
                {
                    "stock_id": sid,
                    "ex_date": target_date,
                    "action_type": "ANOMALY_REVIEW",
                    "ratio_num": None,
                    "ratio_den": None,
                    "adj_multiplier": 1.0,
                    "observed_jump_pct": round(jump_pct, 2),
                    "notes": (
                        f"{sym_map.get(sid, sid)}: {prev_close:.2f} -> {cur_close:.2f} "
                        f"({jump_pct:+.1f}%) vs {prev_dt}. Verify split/bonus/merger."
                    ),
                    "verified": False,
                    "source_id": None,
                }
            )

    if anomalies:
        upsert_rows(
            conn,
            CorporateAction.__table__,
            anomalies,
            conflict_cols=["stock_id", "ex_date", "action_type"],
            update_cols=["observed_jump_pct", "notes"],
        )
    return anomalies


def apply_verified_corporate_actions(conn: Connection, stock_id: int | None = None) -> int:
    """Recompute daily_prices.adj_factor from verified SPLIT/BONUS corporate_actions."""
    q = select(
        CorporateAction.stock_id,
        CorporateAction.ex_date,
        CorporateAction.adj_multiplier,
    ).where(
        CorporateAction.verified.is_(True),
        CorporateAction.action_type.in_(("SPLIT", "BONUS", "RIGHTS")),
    )
    if stock_id is not None:
        q = q.where(CorporateAction.stock_id == stock_id)

    actions_by_stock: dict[int, list[tuple[date, float]]] = {}
    for row in conn.execute(q).all():
        actions_by_stock.setdefault(row.stock_id, []).append((row.ex_date, row.adj_multiplier))

    updated_stocks = 0
    for sid, act_list in actions_by_stock.items():
        price_rows = conn.execute(
            select(DailyPrice.trade_date, DailyPrice.adj_factor)
            .where(DailyPrice.stock_id == sid)
            .order_by(DailyPrice.trade_date)
        ).all()
        if not price_rows:
            continue
        dates_s = pd.Series([r.trade_date for r in price_rows])
        new_factors = compute_adj_factors_for_series(dates_s, act_list)
        for (td, old_f), new_f in zip(price_rows, new_factors.tolist()):
            if abs(old_f - new_f) > 1e-9:
                conn.execute(
                    DailyPrice.__table__.update()
                    .where(DailyPrice.stock_id == sid, DailyPrice.trade_date == td)
                    .values(adj_factor=float(new_f))
                )
        updated_stocks += 1
    return updated_stocks
