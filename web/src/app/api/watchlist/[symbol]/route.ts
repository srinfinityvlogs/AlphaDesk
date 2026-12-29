import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import {
  WatchlistError,
  removeWatchlistSymbol,
  updateWatchlistNote,
} from "@/lib/watchlist-server";

export const dynamic = "force-dynamic";

/** Replace (or clear) the personal note on a tracked symbol. */
export async function PATCH(request: Request, context: { params: Promise<{ symbol: string }> }) {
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
  if (typeof body !== "object" || body === null || !Object.prototype.hasOwnProperty.call(body, "note")) {
    return NextResponse.json({ error: "Send { \"note\": \"…\" } (or null to clear it)." }, { status: 400 });
  }
  const { symbol } = await context.params;
  try {
    const item = await updateWatchlistNote(symbol, (body as { note?: unknown }).note);
    if (!item) {
      return NextResponse.json({ error: "Symbol is not on the watchlist." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, item });
  } catch (err) {
    if (err instanceof WatchlistError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update the note." },
      { status: 500 },
    );
  }
}

/** Remove a symbol from the watchlist. */
export async function DELETE(_request: Request, context: { params: Promise<{ symbol: string }> }) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  const { symbol } = await context.params;
  try {
    const removed = await removeWatchlistSymbol(symbol);
    if (!removed) {
      return NextResponse.json({ error: "Symbol is not on the watchlist." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, symbol: String(symbol).toUpperCase() });
  } catch (err) {
    if (err instanceof WatchlistError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not remove the symbol." },
      { status: 500 },
    );
  }
}
