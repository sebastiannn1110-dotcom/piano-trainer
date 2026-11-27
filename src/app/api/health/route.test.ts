// @vitest-environment node
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";
vi.mock("node:fs/promises", () => ({readFile:vi.fn().mockResolvedValue("test-token")}));
afterEach(() => { vi.unstubAllEnvs();vi.restoreAllMocks();vi.clearAllMocks(); });
function web() {
  vi.stubEnv("PIANO_SERVER_PROFILE", "web-only");vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PIANO_PUBLIC_ORIGIN", "https://piano.example");
  vi.stubEnv("PIANO_ACCESS_PASSWORD_HASH", `scrypt:${"a".repeat(32)}:${"b".repeat(128)}`);
  vi.stubEnv("PIANO_SESSION_SECRET", "public-test-fixture-not-a-secret-123456789");
}
describe("minimal public health", () => {
  it("checks configured web-only production without filesystem or Python calls", async () => {
    web(); const fetch = vi.spyOn(globalThis,"fetch");
    const response = await GET();
    expect(response.status).toBe(200);expect(await response.json()).toEqual({status:"ok"});
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetch).not.toHaveBeenCalled();expect(readFile).not.toHaveBeenCalled();
  });
  it("does not report healthy web production with missing private access", async () => {
    web();vi.stubEnv("PIANO_SESSION_SECRET", "");
    const response = await GET();
    expect(response.status).toBe(503);expect(await response.json()).toEqual({status:"unavailable"});
    expect(readFile).not.toHaveBeenCalled();
  });
  it("still requires Python readiness in the full profile", async () => {
    vi.stubEnv("PIANO_SERVER_PROFILE", "full");
    const fetch = vi.spyOn(globalThis,"fetch").mockResolvedValue(Response.json({ready:false}));
    expect((await GET()).status).toBe(503);expect(fetch).toHaveBeenCalledOnce();expect(readFile).toHaveBeenCalledOnce();
    fetch.mockResolvedValue(Response.json({ready:true}));
    expect((await GET()).status).toBe(200);
  });
});
