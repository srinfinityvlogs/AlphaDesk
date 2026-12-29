import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { getSectorShiftSince } from "@/lib/queries";
import { isRrgBenchmark } from "@/lib/sectors";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const benchmark = sp.get("benchmark") ?? "NIFTY_TOTAL_MARKET";
  const since = (sp.get("since") ?? "").trim();

  if (!isRrgBenchmark(benchmark)) {
    return NextResponse.json({ error: `Unknown benchmark '${benchmark}'.` }, { status: 400 });
  }
  if (!DATE_RE.test(since) || Number.isNaN(Date.parse(`${since}T00:00:00Z`))) {
    return NextResponse.json({ error: "since must be a date in YYYY-MM-DD format." }, { status: 400 });
  }

  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: db.error ?? "Database unreachable" }, { status: 503 });
  }

  try {
    const payload = await getSectorShiftSince(benchmark, since);
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sector shift query failed" },
      { status: 500 },
    );
  }
}
