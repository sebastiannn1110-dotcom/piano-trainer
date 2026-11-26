import { createHmac, randomBytes, scrypt as derive, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(derive);
export const SESSION_COOKIE = "piano_session";
export const SESSION_SECONDS = 12 * 60 * 60;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function host(request: Request): string {
  return request.headers.get("host") ?? new URL(request.url).host;
}
export function isLocalAccess(request: Request): boolean {
  if (process.env.PIANO_PUBLIC_ORIGIN) return false;
  if (process.env.NODE_ENV === "production" && process.env.PIANO_LOCAL_ONLY !== "1") return false;
  try { return LOOPBACK.has(new URL(`http://${host(request)}`).hostname); } catch { return false; }
}
export function publicOrigin(): string | null {
  try {
    const value = new URL(process.env.PIANO_PUBLIC_ORIGIN ?? "");
    return value.protocol === "https:" && value.pathname === "/" && !value.search && !value.hash && !value.username && !value.password ? value.origin : null;
  } catch { return null; }
}
export function accessConfigured(): boolean {
  return Boolean(publicOrigin() && (process.env.PIANO_SESSION_SECRET?.length ?? 0) >= 32 && /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(process.env.PIANO_ACCESS_PASSWORD_HASH ?? ""));
}
export function validOrigin(request: Request): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (isLocalAccess(request)) {
    if (origin === null) return true; // Local CLI clients, still loopback Host restricted.
    try { return new URL(origin).host === host(request) && ["http:", "https:"].includes(new URL(origin).protocol); } catch { return false; }
  }
  return origin !== null && origin === publicOrigin() && host(request) === new URL(origin).host;
}
function sign(payload: string): string {
  return createHmac("sha256", process.env.PIANO_SESSION_SECRET ?? "").update(payload).digest("base64url");
}
export function createSession(now = Date.now()): string {
  if (!accessConfigured()) throw new Error("Acceso personal sin configurar.");
  const payload = `${Math.floor(now / 1000) + SESSION_SECONDS}.${randomBytes(18).toString("base64url")}`;
  return `${payload}.${sign(payload)}`;
}
export function validSession(value: string, now = Date.now()): boolean {
  if (!accessConfigured() || value.length > 256) return false;
  const parts = value.split(".");
  if (parts.length !== 3 || !/^\d{10,12}$/.test(parts[0] ?? "") || !/^[\w-]{24}$/.test(parts[1] ?? "")) return false;
  const expiry = Number(parts[0]);
  if (expiry <= now / 1000 || expiry > now / 1000 + SESSION_SECONDS + 5) return false;
  const expected = Buffer.from(sign(`${parts[0]}.${parts[1]}`));
  const actual = Buffer.from(parts[2] ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function authenticated(request: Request): boolean {
  if (isLocalAccess(request)) return true;
  if (!accessConfigured() || host(request) !== new URL(publicOrigin()!).host) return false;
  const cookie = request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(`${SESSION_COOKIE}=`));
  return validSession(cookie?.slice(SESSION_COOKIE.length + 1) ?? "");
}
export async function verifyPassword(password: string): Promise<boolean> {
  if (!accessConfigured() || password.length > 1024) return false;
  const [, salt, expectedHex] = process.env.PIANO_ACCESS_PASSWORD_HASH!.split(":");
  const result = await scrypt(password, Buffer.from(salt!, "hex"), 64) as Buffer;
  return timingSafeEqual(result, Buffer.from(expectedHex!, "hex"));
}
const limits = new Map<string, { count: number; until: number }>();
/** Single-instance personal service: global buckets cannot be bypassed by spoofing IP headers. */
export function withinLimit(key: string, maximum: number, periodMs: number, now = Date.now()): boolean {
  let bucket = limits.get(key);
  if (!bucket || now >= bucket.until) { bucket = {count:0, until:now + periodMs}; limits.set(key, bucket); }
  return ++bucket.count <= maximum;
}
export function protectRequest(request: Request): Response | null {
  if ((request.headers.has("origin") || request.headers.get("sec-fetch-site") === "cross-site") && !validOrigin(request)) return Response.json({error:"La solicitud debe proceder de esta aplicación."}, {status:403});
  if (!authenticated(request)) return Response.json({error:"Accede a Piano Trainer para continuar."}, {status:401, headers:{"Cache-Control":"no-store"}});
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !validOrigin(request)) return Response.json({error:"La solicitud debe proceder de esta aplicación."}, {status:403});
  return null;
}
