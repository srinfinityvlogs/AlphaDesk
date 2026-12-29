import { createHash, timingSafeEqual } from "node:crypto";
import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Instant cache refresh after ingest.
 *
 * Shared EOD reads are cached with the `alphadesk-eod` tag (see lib/cache.ts)
 * for 60-300s. The Python engine calls this endpoint after a successful
 * data-changing run so the next page view re-queries Neon immediately instead
 * of waiting out the TTL.
 *
 * Auth is a shared bearer secret (`REVALIDATE_SECRET`), independent of the
 * optional PIN gate — middleware lets this path through so the engine (which
 * has no browser cookie) can reach it. When the secret is unset the feature
 * is off and the endpoint refuses with 503.
 */
function tokenMatches(provided: string, expected: string): boolean {
  // Hash both sides so timingSafeEqual always compares equal-length buffers.
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const secret = process.env.REVALIDATE_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "revalidation not configured" },
      { status: 503 },
    );
  }

  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  if (!token || !tokenMatches(token, secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  let source: string | undefined;
  try {
    const body = (await request.json()) as { source?: unknown };
    if (typeof body?.source === "string" && body.source.trim()) {
      source = body.source.trim().slice(0, 100);
    }
  } catch {
    // Empty/invalid body is fine — source is only for observability.
  }

  revalidateTag("alphadesk-eod");
  const revalidatedAt = new Date().toISOString();
  console.info(`[revalidate] alphadesk-eod cache invalidated (source=${source ?? "unknown"})`);
  return NextResponse.json({ ok: true, revalidatedAt, ...(source ? { source } : {}) });
}
