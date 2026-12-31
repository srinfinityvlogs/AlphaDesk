"""Unit tests for NSE UDiFF Bhavcopy, sec_bhavdata_full, index CSV parsers, and holiday calendar."""

import io
import zipfile
from datetime import date

from alphadesk.calendar_seed import is_nse_holiday_or_weekend, trading_days_between
from alphadesk.collectors.nse_bhavcopy import parse_sec_bhavdata_delivery, parse_udiff_bhavcopy
from alphadesk.collectors.nse_indices import classify_index_category, parse_index_close_csv


def test_parse_udiff_filters_series_and_converts_crores() -> None:
    csv_data = (
        "TradDt,ISIN,TckrSymb,SctySrs,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,PrvsClsgPric,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd\n"
        "2026-12-18,INE002A01018,RELIANCE,EQ,RELIANCE IND,1300.0,1320.0,1295.0,1310.0,1302.0,1000000,1310000000.0,50000\n"
        "2026-12-18,IN0020200104,SGBJUN28,GB,GOLD BOND,12420,12460,12395,12398,12445,175,2171065.6,30\n"
        "2026-12-18,INE999A01018,BADROW,EQ,BAD,100,90,110,95,100,100,10000,5\n"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("BhavCopy.csv", csv_data)

    rows = parse_udiff_bhavcopy(buf.getvalue())
    assert len(rows) == 1
    assert rows[0]["symbol"] == "RELIANCE"
    assert rows[0]["traded_value_cr"] == 131.0  # 1,310,000,000 / 1e7


def test_parse_sec_bhavdata_strips_spaces() -> None:
    csv_bytes = (
        b"SYMBOL, SERIES, DATE1, PREV_CLOSE, DELIV_QTY, DELIV_PER\n"
        b"20MICRONS, EQ, 18-Dec-2026, 167.92, 11774, 53.13\n"
        b"TESTBE, BE, 18-Dec-2026, 50.00, -, -\n"
    )
    res = parse_sec_bhavdata_delivery(csv_bytes)
    assert res[("20MICRONS", "EQ")] == (11774, 53.13)
    assert res[("TESTBE", "BE")] == (None, None)


def test_parse_index_close_csv_handles_blank_pe() -> None:
    csv_bytes = (
        b"Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield\n"
        b"Nifty 50,18-12-2026,25709.6,25819.6,25543.3,25728.55,68.3,.27,409263110,46592.29,20.96,3.16,1.33\n"
        b"India VIX,18-12-2026,13.5,14.2,13.1,13.8,0.3,2.22,,,,,\n"
    )
    rows = parse_index_close_csv(csv_bytes)
    assert len(rows) == 2
    assert rows[0]["symbol"] == "NIFTY_50" and rows[0]["pe_ratio"] == 20.96
    assert rows[1]["pe_ratio"] is None
    assert classify_index_category("Nifty Bank") == "SECTORAL"
    assert classify_index_category("Nifty 500") == "BROAD"
    assert classify_index_category("Nifty200 Momentum 30") == "STRATEGY"


def test_nse_holidays_2026() -> None:
    closed, desc = is_nse_holiday_or_weekend(date(2026, 1, 26))
    assert closed and "Republic Day" in (desc or "")
    closed_m, desc_m = is_nse_holiday_or_weekend(date(2026, 11, 8))
    assert not closed_m and "Muhurat" in (desc_m or "")
    # Dec 25, 2026 is Friday Christmas
    days = trading_days_between(date(2026, 12, 21), date(2026, 12, 27))
    assert date(2026, 12, 25) not in days
    assert len(days) == 4


def test_nse_one_off_2026_sessions() -> None:
    # One-off Maharashtra municipal election trading holiday (NSE/CMTR/72260)
    closed, desc = is_nse_holiday_or_weekend(date(2026, 1, 15))
    assert closed and "Election" in (desc or "")
    assert date(2026, 1, 15) not in trading_days_between(date(2026, 1, 12), date(2026, 1, 16))
    # Union Budget special Sunday live session (NSE/CMTR/72349)
    closed_sun, desc_sun = is_nse_holiday_or_weekend(date(2026, 2, 1))
    assert not closed_sun and "Budget" in (desc_sun or "")
    assert date(2026, 2, 1) in trading_days_between(date(2026, 1, 30), date(2026, 2, 2))
    # Ordinary Sunday stays closed
    assert is_nse_holiday_or_weekend(date(2026, 2, 8))[0] is True


def test_nse_holidays_2027() -> None:
    # NSE/CMTR/78111 (Circular 173/2026): 1 Jan 2027 is a normal trading day (not a holiday)
    closed_new_year, _ = is_nse_holiday_or_weekend(date(2027, 1, 1))
    assert closed_new_year is False
    assert date(2027, 1, 1) in trading_days_between(date(2027, 1, 1), date(2027, 1, 4))
    assert date(2027, 1, 2) not in trading_days_between(date(2027, 1, 1), date(2027, 1, 4))
    # 9 full weekday trading holidays in 2027
    for holiday, label in (
        (date(2027, 1, 26), "Republic Day"),
        (date(2027, 3, 10), "Ramzan Id"),
        (date(2027, 3, 22), "Holi"),
        (date(2027, 3, 26), "Good Friday"),
        (date(2027, 4, 14), "Ambedkar Jayanti"),
        (date(2027, 4, 15), "Ram Navami"),
        (date(2027, 4, 19), "Mahavir Jayanti"),
        (date(2027, 5, 17), "Bakri Id"),
        (date(2027, 6, 16), "Muharram"),
    ):
        is_closed, desc = is_nse_holiday_or_weekend(holiday)
        assert is_closed and label in (desc or ""), holiday
        assert holiday not in trading_days_between(holiday, holiday)
    # Diwali Laxmi Pujan is a Muhurat trading day (special session), not a normal holiday
    closed_diwali, desc_diwali = is_nse_holiday_or_weekend(date(2027, 10, 29))
    assert closed_diwali is False and "Muhurat" in (desc_diwali or "")
    assert date(2027, 10, 29) in trading_days_between(date(2027, 10, 29), date(2027, 10, 29))
