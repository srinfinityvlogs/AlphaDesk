import { NextResponse } from "next/server";
import { isDatabaseConfigured, query } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  // Default calendar evaluation in Asia/Kolkata
  const now = new Date();
  const istParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    hourCycle: "h23",
  }).formatToParts(now);

  const part = (type: string) => istParts.find((p) => p.type === type)?.value ?? "";
  const isoDate = `${part("year")}-${part("month")}-${part("day")}`;
  const hh = Number(part("hour"));
  const mm = Number(part("minute"));
  const mins = hh * 60 + mm;

  let isTradingDay = true;
  let sessionDesc: string | null = null;

  if (isDatabaseConfigured()) {
    try {
      const rows = await query<{ is_trading_day: boolean; session_type: string; description: string | null }>(
        `SELECT is_trading_day, session_type, description FROM market_calendar WHERE cal_date = $1::date`,
        [isoDate],
      );
      if (rows[0]) {
        isTradingDay = Boolean(rows[0].is_trading_day);
        sessionDesc = rows[0].description;
      }
    } catch {
      // Fall back to weekday check
      const dow = new Date(`${isoDate}T12:00:00+05:30`).getDay();
      isTradingDay = dow !== 0 && dow !== 6;
    }
  } else {
    const dow = new Date(`${isoDate}T12:00:00+05:30`).getDay();
    isTradingDay = dow !== 0 && dow !== 6;
  }

  let status = "Market closed";
  let tone: "open" | "pre" | "closed" = "closed";
  if (isTradingDay) {
    if (mins >= 9 * 60 && mins < 9 * 60 + 15) {
      status = "Pre-open";
      tone = "pre";
    } else if (mins >= 9 * 60 + 15 && mins < 15 * 60 + 30) {
      status = "Market open";
      tone = "open";
    } else {
      status = "Market closed";
      tone = "closed";
    }
  } else if (sessionDesc) {
    status = `Closed · ${sessionDesc}`;
  }

  return NextResponse.json({
    isoDate,
    istTime: `${part("hour")}:${part("minute")}`,
    isTradingDay,
    status,
    tone,
  });
}
