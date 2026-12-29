import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { ThemeError, addCustomTheme } from "@/lib/research-server";

export const dynamic = "force-dynamic";

/**
 * Save (or replace) a custom thematic basket in `theme_baskets`.
 * Its returns are computed later by the local DuckDB runner (`alphadesk run-studies`).
 */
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
  const payload = (body ?? {}) as { name?: unknown; symbols?: unknown; description?: unknown };
  try {
    const result = await addCustomTheme({
      name: payload.name,
      symbols: payload.symbols,
      description: payload.description,
    });
    return NextResponse.json({ ok: true, ...result }, { status: result.updated ? 200 : 201 });
  } catch (err) {
    if (err instanceof ThemeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save the custom theme." },
      { status: 500 },
    );
  }
}
