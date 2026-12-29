import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { getSectorRevenueProfit } from "@/lib/stocks-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ db, error: "Database unreachable" }, { status: 503 });
  }
  const q = req.nextUrl.searchParams.get("q");
  try {
    const payload = await getSectorRevenueProfit(q);
    return NextResponse.json({ db, payload });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sector revenue query failed" },
      { status: 500 },
    );
  }
}
