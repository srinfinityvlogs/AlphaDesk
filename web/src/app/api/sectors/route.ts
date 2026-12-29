import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import {
  getFreshnessMap,
  getIndicesValuation,
  getSectorRrg,
  getSectorsOverview,
} from "@/lib/queries";
import { rrgDaysFor } from "@/lib/sectors";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    if (req.nextUrl.searchParams.get("part") === "indices") {
      return NextResponse.json({ db, error: "Database unreachable" }, { status: 503 });
    }
    return NextResponse.json({ db, overview: [], indices: null, rrg: null, freshness: {} });
  }
  try {
    // Lazy tab loads (SectorsView) ask for one part instead of the full payload.
    if (req.nextUrl.searchParams.get("part") === "indices") {
      return NextResponse.json({ db, indices: await getIndicesValuation() });
    }
    const [overview, indices, freshness, rrg] = await Promise.all([
      getSectorsOverview(),
      getIndicesValuation(),
      getFreshnessMap(),
      getSectorRrg({
        mode: "sector_indices",
        benchmark: "NIFTY_500",
        timeframe: "daily",
        days: rrgDaysFor("daily"),
      }),
    ]);
    return NextResponse.json({
      db,
      overview,
      indices,
      rrg,
      freshness: Object.fromEntries(
        ["sector_metrics", "index_daily", "index_history", "daily_prices"].map((k) => [
          k,
          freshness[k] ?? null,
        ]),
      ),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sector query failed" },
      { status: 500 },
    );
  }
}
