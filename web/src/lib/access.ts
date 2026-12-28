/**
 * Optional single-owner passcode gate (Phase 7). Pure Web Crypto helpers shared by the
 * Edge middleware, the Node route handlers and server components — no Node-only imports.
 *
 * When APP_ACCESS_PIN is unset the gate is off and the middleware lets every request through.
 * When it is set, unlocking issues an HttpOnly cookie `<expiryUnixSeconds>.<hmacHex>` signed
 * with the PIN itself as the HMAC key (never stored in the cookie in clear text).
 */

export const ACCESS_COOKIE = "alphadesk_access";
export const ACCESS_TTL_SECONDS = 30 * 24 * 60 * 60;
const ACCESS_CONTEXT = "alphadesk-access-v1";

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function hmacHex(key: string, message: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message));
  return toHex(sig);
}

/** Constant-time string comparison over equal-length lowercase hex digests. */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isAccessGateEnabled(): boolean {
  return Boolean(process.env.APP_ACCESS_PIN?.trim());
}

export function configuredAccessPin(): string | null {
  const pin = process.env.APP_ACCESS_PIN?.trim();
  return pin ? pin : null;
}

/** Compare a submitted PIN with the configured one without leaking timing information. */
export async function verifyPin(input: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256Hex(input), sha256Hex(expected)]);
  return timingSafeEqualHex(a, b);
}

export async function signAccessToken(pin: string, expSeconds: number): Promise<string> {
  const sig = await hmacHex(`${ACCESS_CONTEXT}:${pin}`, `${ACCESS_CONTEXT}:${expSeconds}`);
  return `${expSeconds}.${sig}`;
}

export async function verifyAccessToken(
  pin: string,
  token: string | undefined | null,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!pin || !token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return false;
  const expRaw = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d{9,12}$/.test(expRaw) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= nowSeconds) return false;
  const expected = await hmacHex(`${ACCESS_CONTEXT}:${pin}`, `${ACCESS_CONTEXT}:${exp}`);
  return timingSafeEqualHex(sig, expected);
}

/** Only allow same-origin absolute paths as a post-login redirect target. */
export function safeNextPath(raw: string | null | undefined): string {
  const fallback = "/";
  if (!raw) return fallback;
  const s = raw.trim();
  if (!s.startsWith("/") || s.startsWith("//")) return fallback;
  if (s.includes("\\") || /[\r\n\t]/.test(s)) return fallback;
  if (s === "/login" || s.startsWith("/login?") || s.startsWith("/api/auth/")) return fallback;
  return s;
}
