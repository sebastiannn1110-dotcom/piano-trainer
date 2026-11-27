// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("authenticated server capabilities", () => {
  it.each(["full", "web-only"])("reports runtime %s features without environment values", async profile => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("PIANO_PUBLIC_ORIGIN", "");
    vi.stubEnv("PIANO_SERVER_PROFILE",profile);
    const result=await GET(new Request("http://localhost/api/access/status"));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({private:false,serverFeatures:{audio:profile==="full",omr:profile==="full"}});
    expect(result.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects unauthenticated access before returning features", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PIANO_SERVER_PROFILE", "web-only");
    const result=await GET(new Request("https://piano.example/api/access/status"));
    expect(result.status).toBe(401);
    expect(await result.json()).not.toHaveProperty("serverFeatures");
  });
});
