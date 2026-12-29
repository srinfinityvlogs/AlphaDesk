import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import {
  PresetError,
  createPreset,
  listSavedPresets,
} from "@/lib/screener-presets-server";

export const dynamic = "force-dynamic";

/** List saved custom-screener presets. `available: false` means the additive table is missing. */
export async function GET() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  try {
    const result = await listSavedPresets();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not load saved presets." },
      { status: 500 },
    );
  }
}

/** Save the current custom-screener filters as a named preset. */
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
  const payload = (body ?? {}) as { name?: unknown; filters?: unknown };
  try {
    const item = await createPreset({ name: payload.name, filters: payload.filters });
    return NextResponse.json({ ok: true, item }, { status: 201 });
  } catch (err) {
    if (err instanceof PresetError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save the preset." },
      { status: 500 },
    );
  }
}
