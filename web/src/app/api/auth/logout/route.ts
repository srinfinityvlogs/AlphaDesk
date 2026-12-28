import { NextResponse } from "next/server";
import { ACCESS_COOKIE } from "@/lib/access";

export const dynamic = "force-dynamic";

function isHttps(request: Request): boolean {
  if (request.headers.get("x-forwarded-proto") === "https") return true;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Lock the app again: clears the signed access cookie. */
export async function POST(request: Request) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set({
    name: ACCESS_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(request),
    path: "/",
    maxAge: 0,
  });
  return res;
}
