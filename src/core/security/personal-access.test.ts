// @vitest-environment node
import { scryptSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { accessConfigured, authenticated, createSession, isLocalAccess, protectRequest, validOrigin, validSession, verifyPassword, withinLimit } from "./personal-access";
const salt = "0123456789abcdef0123456789abcdef";
function production() {
  vi.stubEnv("NODE_ENV","production"); vi.stubEnv("PIANO_LOCAL_ONLY","");
  vi.stubEnv("PIANO_PUBLIC_ORIGIN","https://piano.example");
  vi.stubEnv("PIANO_SESSION_SECRET","public-test-fixture-not-a-secret-123456789");
  vi.stubEnv("PIANO_ACCESS_PASSWORD_HASH",`scrypt:${salt}:${scryptSync("test-password-only",Buffer.from(salt,"hex"),64).toString("hex")}`);
}
const req = (headers: Record<string,string> = {}, method = "GET") => new Request("http://localhost:10000/api/audio/jobs",{method,headers:{host:"piano.example",...headers}});
afterEach(() => vi.unstubAllEnvs());
describe("personal server access", () => {
  it("fails closed in production without secrets, including loopback Host", () => {
    vi.stubEnv("NODE_ENV","production"); vi.stubEnv("PIANO_LOCAL_ONLY",""); vi.stubEnv("PIANO_PUBLIC_ORIGIN","");
    expect(authenticated(req())).toBe(false); expect(isLocalAccess(req({host:"127.0.0.1"}))).toBe(false);
    expect(protectRequest(req())?.status).toBe(401);
  });
  it("verifies password and signed expiry without trusting forged cookies", async () => {
    production(); expect(accessConfigured()).toBe(true);
    expect(await verifyPassword("test-password-only")).toBe(true); expect(await verifyPassword("wrong")).toBe(false);
    const token = createSession(); expect(validSession(token)).toBe(true);
    expect(validSession(`${token.slice(0,-1)}!`)).toBe(false);
    expect(validSession(token,Date.now()+13*3600_000)).toBe(false);
    expect(authenticated(req({cookie:`piano_session=${token}`}))).toBe(true);
    expect(authenticated(req({host:"evil.example",cookie:`piano_session=${token}`}))).toBe(false);
  });
  it("rejects cross-site and missing Origin mutations even with a valid session", () => {
    production(); const cookie = `piano_session=${createSession()}`;
    expect(protectRequest(req({cookie},"POST"))?.status).toBe(403);
    expect(protectRequest(req({cookie,origin:"https://evil.example"},"POST"))?.status).toBe(403);
    expect(protectRequest(req({cookie,origin:"https://piano.example"},"POST"))).toBeNull();
    expect(validOrigin(req({origin:"https://piano.example","sec-fetch-site":"cross-site"}))).toBe(false);
    expect(authenticated(req({"x-forwarded-host":"127.0.0.1"}))).toBe(false);
  });
  it("limits attempts globally without trusting attacker-supplied IP headers", () => {
    expect(withinLimit("test-bucket",2,1000,10)).toBe(true);
    expect(withinLimit("test-bucket",2,1000,20)).toBe(true);
    expect(withinLimit("test-bucket",2,1000,30)).toBe(false);
    expect(withinLimit("test-bucket",2,1000,1020)).toBe(true);
  });
  it("allows explicit local production only on loopback with matching Origin", () => {
    vi.stubEnv("NODE_ENV","production"); vi.stubEnv("PIANO_LOCAL_ONLY","1"); vi.stubEnv("PIANO_PUBLIC_ORIGIN","");
    expect(protectRequest(req({host:"localhost:3100",origin:"http://localhost:3100"},"POST"))).toBeNull();
    expect(authenticated(req())).toBe(false);
  });
});
