import { NextResponse } from "next/server";
import { configuredDbStatus } from "@/lib/db";
import { ThemeError, removeCustomTheme } from "@/lib/research-server";

export const dynamic = "force-dynamic";

/** Remove a custom thematic basket (and its computed snapshot). Presets are protected. */
export async function DELETE(_request: Request, context: { params: Promise<{ slug: string }> }) {
  const db = configuredDbStatus();
  if (!db.connected) {
    return NextResponse.json({ error: "Database is not reachable." }, { status: 503 });
  }
  const { slug } = await context.params;
  try {
    const removed = await removeCustomTheme(String(slug));
    if (!removed) {
      return NextResponse.json({ error: "Theme not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, slug });
  } catch (err) {
    if (err instanceof ThemeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not remove the custom theme." },
      { status: 500 },
    );
  }
}
