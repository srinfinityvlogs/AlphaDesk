import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { deleteAlert, setAlertActive } from "@/lib/alerts-server";

export const dynamic = "force-dynamic";

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Toggle an alert active/paused: PATCH { active: boolean }. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: "Invalid alert id." }, { status: 400 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const active = (body as { active?: unknown })?.active;
  if (typeof active !== "boolean") {
    return NextResponse.json({ error: "Send { active: true|false }." }, { status: 400 });
  }
  try {
    const item = await setAlertActive(id, active);
    if (!item) return NextResponse.json({ error: "Alert not found." }, { status: 404 });
    return NextResponse.json({ ok: true, item });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update the alert." },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: "Invalid alert id." }, { status: 400 });
  try {
    const removed = await deleteAlert(id);
    if (!removed) return NextResponse.json({ error: "Alert not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not delete the alert." },
      { status: 500 },
    );
  }
}
