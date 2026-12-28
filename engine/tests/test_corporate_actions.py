"""Unit tests for corporate-action adjustment math and jump anomaly detector."""

from datetime import date

import pandas as pd

from alphadesk.calcs.corporate_actions import (
    apply_verified_corporate_actions,
    compute_adj_factors_for_series,
    detect_price_jump_anomalies,
)
from alphadesk.calendar_seed import now_ist
from alphadesk.db import build_engine, init_schema
from alphadesk.models import CorporateAction, DailyPrice, Stock


def test_compute_adj_factors_single_and_compounded_splits() -> None:
    dates = pd.Series([date(2026, 1, 1), date(2026, 2, 1), date(2026, 3, 1), date(2026, 4, 1)])
    # 1:1 bonus on Feb 1 (0.5x), then 5:1 split on Apr 1 (0.2x)
    factors = compute_adj_factors_for_series(
        dates,
        [(date(2026, 2, 1), 0.5), (date(2026, 4, 1), 0.2)],
    )
    assert list(factors.round(6)) == [0.1, 0.2, 0.2, 1.0]


def test_detect_jump_anomaly_and_verified_adjustment() -> None:
    eng = build_engine("sqlite:///:memory:")
    init_schema(eng)
    ts = now_ist()

    with eng.begin() as conn:
        res = conn.execute(
            Stock.__table__.insert().values(
                symbol="TESTCO", isin="INE000000001", company_name="Test Co", series="EQ", updated_at=ts
            )
        )
        sid = int(res.inserted_primary_key[0])
        conn.execute(
            DailyPrice.__table__.insert(),
            [
                # Day before split: raw close 1000
                {"stock_id": sid, "trade_date": date(2026, 12, 17), "series": "EQ", "open": 990, "high": 1010, "low": 985, "close": 1000, "prev_close": 995, "volume": 1000, "traded_value_cr": 1.0, "adj_factor": 1.0},
                # Ex-date of 1:1 bonus: NSE sets prev_close=500, raw close=505 (looks like -49.5% vs raw day before!)
                {"stock_id": sid, "trade_date": date(2026, 12, 18), "series": "EQ", "open": 500, "high": 510, "low": 498, "close": 505, "prev_close": 500, "volume": 2000, "traded_value_cr": 1.0, "adj_factor": 1.0},
            ],
        )
        anomalies = detect_price_jump_anomalies(conn, date(2026, 12, 18), threshold_pct=35.0)
        assert len(anomalies) == 1
        assert anomalies[0]["observed_jump_pct"] == -49.5

        # Now record verified 1:1 bonus (multiplier 0.5) and apply
        conn.execute(
            CorporateAction.__table__.insert().values(
                stock_id=sid,
                ex_date=date(2026, 12, 18),
                action_type="BONUS",
                ratio_num=1,
                ratio_den=1,
                adj_multiplier=0.5,
                verified=True,
            )
        )
        updated = apply_verified_corporate_actions(conn, stock_id=sid)
        assert updated == 1

        f_prev = conn.execute(
            DailyPrice.__table__.select().where(DailyPrice.trade_date == date(2026, 12, 17))
        ).mappings().one()["adj_factor"]
        f_ex = conn.execute(
            DailyPrice.__table__.select().where(DailyPrice.trade_date == date(2026, 12, 18))
        ).mappings().one()["adj_factor"]
        assert abs(f_prev - 0.5) < 1e-9
        assert abs(f_ex - 1.0) < 1e-9
