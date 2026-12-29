import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { parseAsOfDate, parseCustomFilters, parsePresetIds } from "@/lib/stocks";
import { todayIst } from "@/lib/stocks-server";
import { runScreeners, runSwingScan, type SwingTimeframe } from "@/lib/stocks-server";

export const dynamic = "force-dynamic";

function num(v: string | null): number | undefined {
  if (v === null) return undefined;
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ db, error: "Database unreachable" }, { status: 503 });
  }
  const sp = req.nextUrl.searchParams;
  try {
    const scan = sp.get("scan");
    if (scan === "swing") {
      const tf: SwingTimeframe = sp.get("timeframe") === "weekly" ? "weekly" : "daily";
      const payload = await runSwingScan(tf, sp.get("setup"), parseAsOfDate(sp.get("date"), todayIst()).date);
      return NextResponse.json({ db, kind: "swing", payload });
    }
    let view = sp.get("view");
    if (view !== "custom") view = "presets";
    if (view === "custom") {
      const filters = parseCustomFilters({
        rsMin: sp.get("rsMin") ?? undefined,
        near52w: sp.get("near52w") ?? undefined,
        nearAth: sp.get("nearAth") ?? undefined,
        sector: sp.get("sector") ?? undefined,
        size: sp.get("size") ?? undefined,
        at20: sp.get("at20") ?? undefined,
        minVol: sp.get("minVol") ?? undefined,
        stage: sp.get("stage") ?? undefined,
        rsiMin: sp.get("rsiMin") ?? undefined,
        rsiMax: sp.get("rsiMax") ?? undefined,
      });
      const payload = await runScreeners({
        view: "custom",
        filters,
        showAll: sp.get("showAll") === "1",
        cap: num(sp.get("cap")),
        asOf: parseAsOfDate(sp.get("date"), todayIst()).date,
      });
      return NextResponse.json({ db, kind: "screeners", payload });
    }
    const payload = await runScreeners({
      view: "presets",
      presetIds: parsePresetIds(sp.get("presets")),
      showAll: sp.get("showAll") === "1",
      cap: num(sp.get("cap")),
      asOf: parseAsOfDate(sp.get("date"), todayIst()).date,
    });
    return NextResponse.json({ db, kind: "screeners", payload });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Screener query failed" },
      { status: 500 },
    );
  }
}
