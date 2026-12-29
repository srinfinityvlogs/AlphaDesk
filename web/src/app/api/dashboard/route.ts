import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import {
  getBenchmarkCards,
  getBreadthHistory,
  getDashboardSectorMovers,
  getFreshnessMap,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ db, benchmarks: [], breadthHistory: [], sectors: [], freshness: {} });
  }
  try {
    const [benchmarks, breadthHistory, sectors, freshness] = await Promise.all([
      getBenchmarkCards(),
      getBreadthHistory(130),
      getDashboardSectorMovers(),
      getFreshnessMap(),
    ]);
    return NextResponse.json({ db, benchmarks, breadthHistory, sectors, freshness });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Dashboard query failed" },
      { status: 500 },
    );
  }
}
