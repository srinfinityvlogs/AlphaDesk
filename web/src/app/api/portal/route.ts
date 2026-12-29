import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { getPortalChart, getPortalUniverse } from "@/lib/map-portal-server";
import type { PortalUniverseKind } from "@/lib/map-portal";

export const dynamic = "force-dynamic";

const KINDS: PortalUniverseKind[] = ["index", "sector", "preset"];

/**
 * Chart Portal data. Shared EOD reads, cached server-side (300s).
 *   ?part=universe&kind=index|sector|preset&id=<symbol|code|preset-id>
 *   ?part=chart&symbol=RELIANCE
 * The watchlist universe is personal — the client reads /api/watchlist.
 */
export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: db.error ?? "Database unreachable" }, { status: 503 });
  }
  const sp = req.nextUrl.searchParams;
  const part = sp.get("part") ?? "";

  try {
    if (part === "chart") {
      const symbol = (sp.get("symbol") ?? "").trim();
      if (!symbol) {
        return NextResponse.json({ error: "symbol is required." }, { status: 400 });
      }
      const chart = await getPortalChart(symbol);
      if (!chart) {
        return NextResponse.json({ error: `Unknown symbol '${symbol}'.` }, { status: 404 });
      }
      return NextResponse.json(chart);
    }
    if (part === "universe") {
      const kind = (sp.get("kind") ?? "") as PortalUniverseKind;
      const id = (sp.get("id") ?? "").trim();
      if (!KINDS.includes(kind) || !id) {
        return NextResponse.json(
          { error: "kind must be index|sector|preset and id is required." },
          { status: 400 },
        );
      }
      const symbols = await getPortalUniverse(kind, id);
      return NextResponse.json({ kind, id, symbols });
    }
    return NextResponse.json({ error: "part must be universe or chart." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Portal query failed" },
      { status: 500 },
    );
  }
}
