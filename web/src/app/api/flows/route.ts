import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { getCashFlowsPayload, getFlowsPayload, getFpiSectorPayload } from "@/lib/flows-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ db, error: "Database unreachable" }, { status: 503 });
  }
  const sp = req.nextUrl.searchParams;
  try {
    // Lazy tab loads (FlowsView) ask for one part instead of the full payload.
    const part = sp.get("part");
    if (part === "cash") {
      return NextResponse.json({ db, cash: await getCashFlowsPayload() });
    }
    if (part === "fpi") {
      return NextResponse.json({ db, fpi: await getFpiSectorPayload(sp.get("period")) });
    }
    const payload = await getFlowsPayload(sp.get("period"));
    return NextResponse.json({ db, payload });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Flows query failed" },
      { status: 500 },
    );
  }
}
