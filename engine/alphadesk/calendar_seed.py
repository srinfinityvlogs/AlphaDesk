"""Official NSE Equity trading holiday calendar (2025 H2 – 2027) + IST helpers."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta

from sqlalchemy.engine import Connection

from alphadesk.config import IST
from alphadesk.db import upsert_rows
from alphadesk.models import MarketCalendar

# Source: Official NSE circulars (2025 & NSE/CMTR/71775 for 2026;
# NSE/CMTR/78111, Circular Ref. No. 173/2026, dated 2026-12-22 for 2027)
# One-off changes verified against NSE circulars:
#   - 2026-01-15 trading holiday: NSE/CMTR/72260 (Municipal Corporation Election, Maharashtra)
#   - 2026-02-01 Sunday live session: NSE/CMTR/72349 (Presentation of Union Budget)
# Note: 2027-01-01 (Friday, New Year's Day) is NOT an NSE/BSE trading holiday — normal session.
# The 2027 calendar observes 10 weekday holidays (9 full holidays + Diwali Laxmi Pujan Muhurat day);
# the other 9 listed holidays (Mahashivratri, Maharashtra Day, Independence Day, Ganesh Chaturthi,
# Mahatma Gandhi Jayanti, Dussehra, Diwali-Balipratipada, Guru Nanak Dev, Christmas) fall on weekends.
NSE_HOLIDAYS: dict[date, tuple[str, str]] = {
    # 2025 H2
    date(2025, 8, 15): ("HOLIDAY", "Independence Day"),
    date(2025, 8, 27): ("HOLIDAY", "Ganesh Chaturthi"),
    date(2025, 10, 2): ("HOLIDAY", "Mahatma Gandhi Jayanti / Dussehra"),
    date(2025, 10, 21): ("MUHURAT", "Diwali Laxmi Pujan (Special Muhurat Session)"),
    date(2025, 10, 22): ("HOLIDAY", "Diwali-Balipratipada"),
    date(2025, 11, 5): ("HOLIDAY", "Prakash Gurpurb Sri Guru Nanak Dev"),
    date(2025, 12, 25): ("HOLIDAY", "Christmas"),
    # 2026 (NSE/CMTR/71775)
    date(2026, 1, 15): ("HOLIDAY", "Municipal Corporation Election – Maharashtra"),
    date(2026, 1, 26): ("HOLIDAY", "Republic Day"),
    date(2026, 2, 1): ("SPECIAL", "Union Budget – special Sunday session"),
    date(2026, 3, 3): ("HOLIDAY", "Holi"),
    date(2026, 3, 26): ("HOLIDAY", "Shri Ram Navami"),
    date(2026, 3, 31): ("HOLIDAY", "Shri Mahavir Jayanti"),
    date(2026, 4, 3): ("HOLIDAY", "Good Friday"),
    date(2026, 4, 14): ("HOLIDAY", "Dr. Baba Saheb Ambedkar Jayanti"),
    date(2026, 5, 1): ("HOLIDAY", "Maharashtra Day"),
    date(2026, 5, 28): ("HOLIDAY", "Bakri Id"),
    date(2026, 6, 26): ("HOLIDAY", "Muharram"),
    date(2026, 9, 14): ("HOLIDAY", "Ganesh Chaturthi"),
    date(2026, 10, 2): ("HOLIDAY", "Mahatma Gandhi Jayanti"),
    date(2026, 10, 20): ("HOLIDAY", "Dussehra"),
    date(2026, 11, 8): ("MUHURAT", "Diwali Laxmi Pujan (Sunday Muhurat Session)"),
    date(2026, 11, 10): ("HOLIDAY", "Diwali-Balipratipada"),
    date(2026, 11, 24): ("HOLIDAY", "Prakash Gurpurb Sri Guru Nanak Dev"),
    date(2026, 12, 25): ("HOLIDAY", "Christmas"),
    # 2027 (NSE/CMTR/78111, Circular Ref. No. 173/2026, dated 22 Dec 2026)
    date(2027, 1, 26): ("HOLIDAY", "Republic Day"),
    date(2027, 3, 10): ("HOLIDAY", "Ramzan Id (Id-Ul-Fitr)"),
    date(2027, 3, 22): ("HOLIDAY", "Holi"),
    date(2027, 3, 26): ("HOLIDAY", "Good Friday"),
    date(2027, 4, 14): ("HOLIDAY", "Dr. Babasaheb Ambedkar Jayanti"),
    date(2027, 4, 15): ("HOLIDAY", "Shri Ram Navami"),
    date(2027, 4, 19): ("HOLIDAY", "Shri Mahavir Jayanti"),
    date(2027, 5, 17): ("HOLIDAY", "Bakri Id"),
    date(2027, 6, 16): ("HOLIDAY", "Muharram"),
    date(2027, 10, 29): ("MUHURAT", "Diwali Laxmi Pujan (Muhurat Trading)"),
}

# Market regular hours (IST)
MARKET_OPEN_IST = time(9, 15)
MARKET_CLOSE_IST = time(15, 30)
BHAVCOPY_EXPECTED_IST = time(18, 30)


def now_ist() -> datetime:
    return datetime.now(tz=IST)


def build_calendar_rows(start: date, end: date) -> list[dict]:
    rows: list[dict] = []
    cur = start
    while cur <= end:
        if cur in NSE_HOLIDAYS:
            session_type, desc = NSE_HOLIDAYS[cur]
            is_trading = session_type in ("MUHURAT", "SPECIAL")
        elif cur.weekday() >= 5:
            session_type, desc, is_trading = "WEEKEND", cur.strftime("%A"), False
        else:
            session_type, desc, is_trading = "NORMAL", None, True

        rows.append(
            {
                "cal_date": cur,
                "exchange": "NSE",
                "is_trading_day": is_trading,
                "session_type": session_type,
                "description": desc,
            }
        )
        cur += timedelta(days=1)
    return rows


def seed_calendar(conn: Connection, start: date = date(2025, 1, 1), end: date = date(2027, 12, 31)) -> int:
    rows = build_calendar_rows(start, end)
    return upsert_rows(conn, MarketCalendar.__table__, rows, conflict_cols=["cal_date"])


def trading_days_between(start: date, end: date) -> list[date]:
    """Return weekday + known Muhurat dates excluding known NSE holidays."""
    days: list[date] = []
    cur = start
    while cur <= end:
        if cur in NSE_HOLIDAYS:
            if NSE_HOLIDAYS[cur][0] in ("MUHURAT", "SPECIAL"):
                days.append(cur)
        elif cur.weekday() < 5:
            days.append(cur)
        cur += timedelta(days=1)
    return days


def is_nse_holiday_or_weekend(target: date) -> tuple[bool, str | None]:
    if target in NSE_HOLIDAYS:
        stype, desc = NSE_HOLIDAYS[target]
        if stype == "HOLIDAY":
            return True, desc
        return False, desc  # Muhurat / special (e.g. Budget Sunday) session is active
    if target.weekday() >= 5:
        return True, target.strftime("%A")
    return False, None
