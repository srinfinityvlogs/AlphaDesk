import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { getEarningsData } from "@/lib/stocks-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ db, error: "Database unreachable" }, { status: 503 });
  }
  const sp = req.nextUrl.searchParams;
  try {
    const payload = await getEarningsData({
      q: sp.get("q"),
      sort: sp.get("sort"),
      verdict: sp.get("verdict"),
      showAll: sp.get("showAll") === "1",
    });
    return NextResponse.json({ db, payload });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Earnings query failed" },
      { status: 500 },
    );
  }
}
