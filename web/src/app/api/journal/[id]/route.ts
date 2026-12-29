import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { JournalError, deleteJournalEntry, updateJournalEntry } from "@/lib/journal-server";

export const dynamic = "force-dynamic";

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Update any subset of a journal entry; cross-field rules apply to the merged row. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  const { id } = await context.params;
  const entryId = parseId(id);
  if (entryId === null) {
    return NextResponse.json({ error: "Invalid journal entry id." }, { status: 400 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  try {
    const entry = await updateJournalEntry(entryId, body);
    if (!entry) {
      return NextResponse.json({ error: "Journal entry not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, entry });
  } catch (err) {
    if (err instanceof JournalError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update the journal entry." },
      { status: 500 },
    );
  }
}

/** Delete a journal entry. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  const { id } = await context.params;
  const entryId = parseId(id);
  if (entryId === null) {
    return NextResponse.json({ error: "Invalid journal entry id." }, { status: 400 });
  }
  try {
    const removed = await deleteJournalEntry(entryId);
    if (!removed) {
      return NextResponse.json({ error: "Journal entry not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, id: entryId });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not delete the journal entry." },
      { status: 500 },
    );
  }
}
