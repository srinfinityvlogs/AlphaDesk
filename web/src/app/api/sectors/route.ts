import { NextResponse } from "next/server";
import { checkDb } from "@/lib/db";
import {
  getFreshnessMap,
  getIndicesValuation,
  getSectorRrg,
  getSectorsOverview,
} from "@/lib/queries";
import { rrgDaysFor } from "@/lib/sectors";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await checkDb();
  if (!db.connected) {
    return NextResponse.json({ db, overview: [], indices: null, rrg: null, freshness: {} });
  }
  try {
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
