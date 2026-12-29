import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import {
  getBenchmarkCards,
  getBreadthHistory,
  getFreshnessMap,
  getIntradayBreadth,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({
      db,
      history: [],
      benchmarks: [],
      freshness: {},
      intraday: { available: false, tradeDate: null, rows: [], latest: null },
    });
  }
  const daysParam = Number(req.nextUrl.searchParams.get("days") ?? "260");
  const limit = Number.isFinite(daysParam) ? Math.min(Math.max(daysParam, 30), 600) : 260;
  const dateParam = req.nextUrl.searchParams.get("date");

  try {
    const [history, benchmarks, freshness, intraday] = await Promise.all([
      getBreadthHistory(limit),
      getBenchmarkCards(),
      getFreshnessMap(),
      getIntradayBreadth(dateParam),
    ]);
    return NextResponse.json({ db, history, benchmarks, freshness, intraday });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Breadth query failed" },
      { status: 500 },
    );
  }
}
