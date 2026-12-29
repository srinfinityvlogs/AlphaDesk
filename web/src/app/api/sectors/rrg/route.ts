import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { getSectorRrg } from "@/lib/queries";
import {
  isRrgBenchmark,
  isRrgMode,
  isRrgTimeframe,
  rrgDaysFor,
  type RrgMode,
  type RrgTimeframe,
} from "@/lib/sectors";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const mode = sp.get("mode") ?? "sector_indices";
  const benchmark = sp.get("benchmark") ?? "NIFTY_500";
  const timeframe = sp.get("timeframe") ?? "daily";
  const daysRaw = sp.get("days");

  if (!isRrgMode(mode)) {
    return NextResponse.json(
      { error: `Unknown mode '${mode}'. Use sector_indices, broad_indices or stock_sectors.` },
      { status: 400 },
    );
  }
  if (!isRrgBenchmark(benchmark)) {
    return NextResponse.json({ error: `Unknown benchmark '${benchmark}'.` }, { status: 400 });
  }
  if (!isRrgTimeframe(timeframe)) {
    return NextResponse.json({ error: `Unknown timeframe '${timeframe}'. Use daily or weekly.` }, { status: 400 });
  }
  const defaultDays = rrgDaysFor(timeframe);
  const days = daysRaw === null || daysRaw === "" ? defaultDays : Number(daysRaw);
  if (!Number.isFinite(days) || days < 10 || days > 260) {
    return NextResponse.json({ error: "days must be a number between 10 and 260." }, { status: 400 });
  }

  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: db.error ?? "Database unreachable" }, { status: 503 });
  }

  try {
    const payload = await getSectorRrg({
      mode: mode as RrgMode,
      benchmark,
      timeframe: timeframe as RrgTimeframe,
      days,
    });
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "RRG query failed" },
      { status: 500 },
    );
  }
}
