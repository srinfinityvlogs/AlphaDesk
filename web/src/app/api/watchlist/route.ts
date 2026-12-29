import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { WatchlistError, addWatchlistSymbol, getWatchlist } from "@/lib/watchlist-server";

export const dynamic = "force-dynamic";

/** List every tracked symbol with its latest stored EOD quote and indicators. */
export async function GET() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  try {
    const items = await getWatchlist();
    return NextResponse.json({ items });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not load the watchlist." },
      { status: 500 },
    );
  }
}

/** Add (or star) a symbol on the watchlist. Idempotent: an existing symbol keeps its row. */
export async function POST(request: Request) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const payload = (body ?? {}) as { symbol?: unknown; note?: unknown };
  try {
    const result = await addWatchlistSymbol({ symbol: payload.symbol, note: payload.note });
    return NextResponse.json(
      { ok: true, item: result.item, created: result.created },
      { status: result.created ? 201 : 200 },
    );
  } catch (err) {
    if (err instanceof WatchlistError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update the watchlist." },
      { status: 500 },
    );
  }
}
