import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { PresetError, deletePreset, updatePreset } from "@/lib/screener-presets-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Rename a saved preset and/or replace its filters. */
export async function PATCH(request: Request, context: Ctx) {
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
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "Send { \"name\": \"…\" } and/or { \"filters\": { … } }." }, { status: 400 });
  }
  const obj = body as { name?: unknown; filters?: unknown };
  const input: { name?: unknown; filters?: unknown } = {};
  if (Object.prototype.hasOwnProperty.call(obj, "name")) input.name = obj.name;
  if (Object.prototype.hasOwnProperty.call(obj, "filters")) input.filters = obj.filters;
  if (Object.keys(input).length === 0) {
    return NextResponse.json({ error: "Send a new name, new filters, or both." }, { status: 400 });
  }
  const { id } = await context.params;
  try {
    const item = await updatePreset(id, input);
    if (!item) {
      return NextResponse.json({ error: "Saved preset not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, item });
  } catch (err) {
    if (err instanceof PresetError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update the preset." },
      { status: 500 },
    );
  }
}

/** Delete a saved preset. */
export async function DELETE(_request: Request, context: Ctx) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  const { id } = await context.params;
  try {
    const removed = await deletePreset(id);
    if (!removed) {
      return NextResponse.json({ error: "Saved preset not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, id: Number(id) });
  } catch (err) {
    if (err instanceof PresetError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not delete the preset." },
      { status: 500 },
    );
  }
}
