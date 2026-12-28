import { NextRequest, NextResponse } from "next/server";
import { checkDb } from "@/lib/db";
import { getBenchmarkCards, getBreadthHistory, getFreshnessMap } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = await checkDb();
  if (!db.connected) {
    return NextResponse.json({ db, history: [], benchmarks: [], freshness: {} });
  }
  const daysParam = Number(req.nextUrl.searchParams.get("days") ?? "260");
  const limit = Number.isFinite(daysParam) ? Math.min(Math.max(daysParam, 30), 600) : 260;

  try {
    const [history, benchmarks, freshness] = await Promise.all([
      getBreadthHistory(limit),
      getBenchmarkCards(),
      getFreshnessMap(),
    ]);
    return NextResponse.json({ db, history, benchmarks, freshness });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Breadth query failed" },
      { status: 500 },
    );
  }
}
