import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { JournalError, createJournalEntry, listJournalEntries } from "@/lib/journal-server";

export const dynamic = "force-dynamic";

/** List every personal trading-journal entry, newest entry date first. */
export async function GET() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  try {
    const entries = await listJournalEntries();
    return NextResponse.json({ entries });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not load the journal." },
      { status: 500 },
    );
  }
}

/** Create a manual journal entry. P&L is calculated on read, never stored. */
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
  try {
    const entry = await createJournalEntry(body);
    return NextResponse.json({ ok: true, entry }, { status: 201 });
  } catch (err) {
    if (err instanceof JournalError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save the journal entry." },
      { status: 500 },
    );
  }
}
