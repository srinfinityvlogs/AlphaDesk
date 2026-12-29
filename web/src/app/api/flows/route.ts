import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { getFlowsPayload } from "@/lib/flows-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ db, error: "Database unreachable" }, { status: 503 });
  }
  const sp = req.nextUrl.searchParams;
  try {
    const payload = await getFlowsPayload(sp.get("period"));
    return NextResponse.json({ db, payload });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Flows query failed" },
      { status: 500 },
    );
  }
}
