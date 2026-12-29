import { NextRequest, NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { getStockDetail } from "@/lib/stocks-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ db, error: "Database unreachable" }, { status: 503 });
  }
  const symbol = (req.nextUrl.searchParams.get("symbol") ?? "").trim();
  if (!symbol) {
    return NextResponse.json({ error: "symbol query parameter is required" }, { status: 400 });
  }
  try {
    const payload = await getStockDetail(symbol);
    if (!payload) {
      return NextResponse.json({ error: `No stock matches “${symbol}”` }, { status: 404 });
    }
    return NextResponse.json({ db, payload });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Stock query failed" },
      { status: 500 },
    );
  }
}
