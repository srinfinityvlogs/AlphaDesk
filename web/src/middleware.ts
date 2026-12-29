import { NextResponse, type NextRequest } from "next/server";
import {
  ACCESS_COOKIE,
  configuredAccessPin,
  isAccessGateEnabled,
  safeNextPath,
  verifyAccessToken,
} from "@/lib/access";

/**
 * Optional passcode gate. Completely off when APP_ACCESS_PIN is unset (the default).
 * When set, every page redirects to /login and every API returns 401 until the signed
 * HttpOnly cookie is present. Static Next assets, the login page and the auth routes stay public.
 *
 * A valid cookie on /login is redirected straight to the safe `next` target (307) so an
 * already-unlocked browser never sees the login form.
 */
const PUBLIC_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/logout",
  // Engine cache-revalidation webhook: has its own bearer-secret auth
  // (REVALIDATE_SECRET) and no browser cookie, so the PIN gate must not block it.
  "/api/revalidate",
  "/favicon.ico",
  "/icon.svg",
  "/robots.txt",
]);

export async function middleware(request: NextRequest) {
  if (!isAccessGateEnabled()) {
    return NextResponse.next();
  }
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/_next/")) {
    return NextResponse.next();
  }

  const pin = configuredAccessPin() ?? "";
  const token = request.cookies.get(ACCESS_COOKIE)?.value;
  const authed = await verifyAccessToken(pin, token);

  if (pathname === "/login") {
    if (!authed) return NextResponse.next();
    const target = new URL(safeNextPath(request.nextUrl.searchParams.get("next")), request.nextUrl);
    return NextResponse.redirect(target);
  }
  if (PUBLIC_PATHS.has(pathname)) {
    return NextResponse.next();
  }
  if (authed) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "AlphaDesk is locked. Unlock at /login first." },
      { status: 401 },
    );
  }

  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  const target = `${pathname}${search || ""}`;
  if (target && target !== "/") loginUrl.searchParams.set("next", target);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt).*)"],
};
