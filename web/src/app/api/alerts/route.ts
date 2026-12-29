import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { AlertError, createAlert, getAlerts } from "@/lib/alerts-server";

export const dynamic = "force-dynamic";

/** List personal alerts (live read, never cached). */
export async function GET() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  try {
    return NextResponse.json({ items: await getAlerts() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not load alerts." },
      { status: 500 },
    );
  }
}

/** Create an alert. Evaluation happens in the engine (`alphadesk check-alerts`). */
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
  const p = (body ?? {}) as Record<string, unknown>;
  try {
    const item = await createAlert({
      symbol: p.symbol,
      alertType: p.alertType,
      threshold: p.threshold,
      channel: p.channel,
      cooldownDays: p.cooldownDays,
      note: p.note,
    });
    return NextResponse.json({ ok: true, item }, { status: 201 });
  } catch (err) {
    if (err instanceof AlertError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create the alert." },
      { status: 500 },
    );
  }
}
