import { NextResponse } from "next/server";
import {
  ACCESS_COOKIE,
  ACCESS_TTL_SECONDS,
  configuredAccessPin,
  safeNextPath,
  signAccessToken,
  verifyPin,
} from "@/lib/access";

export const dynamic = "force-dynamic";

function isHttps(request: Request): boolean {
  if (request.headers.get("x-forwarded-proto") === "https") return true;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Unlock the optional APP_ACCESS_PIN gate: verifies the PIN and sets a signed HttpOnly cookie. */
export async function POST(request: Request) {
  const expected = configuredAccessPin();
  if (!expected) {
    return NextResponse.json(
      { error: "Access gate is not enabled. Set APP_ACCESS_PIN to require a PIN." },
      { status: 400 },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const payload = (body ?? {}) as { pin?: unknown; next?: unknown };
  const pin = typeof payload.pin === "string" ? payload.pin.trim() : "";
  if (!pin) {
    return NextResponse.json({ error: "Enter the access PIN." }, { status: 400 });
  }

  if (!(await verifyPin(pin, expected))) {
    // Small fixed delay to slow down PIN guessing; the error stays generic.
    await new Promise((resolve) => setTimeout(resolve, 350));
    return NextResponse.json({ error: "Incorrect PIN." }, { status: 401 });
  }

  const exp = Math.floor(Date.now() / 1000) + ACCESS_TTL_SECONDS;
  const token = await signAccessToken(expected, exp);
  const next = safeNextPath(typeof payload.next === "string" ? payload.next : null);
  const res = NextResponse.json({ ok: true, next });
  res.cookies.set({
    name: ACCESS_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(request),
    path: "/",
    maxAge: ACCESS_TTL_SECONDS,
  });
  return res;
}
