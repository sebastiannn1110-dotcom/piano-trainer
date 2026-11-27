// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { serverFeatures, serverProfile } from "./server-profile";

afterEach(() => vi.unstubAllEnvs());
describe("runtime server profile", () => {
  it("keeps the complete local application by default", () => {
    vi.stubEnv("PIANO_SERVER_PROFILE", undefined);
    expect(serverProfile()).toBe("full");
    expect(serverFeatures()).toEqual({audio:true,omr:true});
  });
  it("disables both native engines together in the web profile", () => {
    vi.stubEnv("PIANO_SERVER_PROFILE", "web-only");
    expect(serverFeatures()).toEqual({audio:false,omr:false});
  });
  it("rejects mistyped profiles instead of silently enabling costly engines", () => {
    vi.stubEnv("PIANO_SERVER_PROFILE", "web");
    expect(serverFeatures).toThrow("PIANO_SERVER_PROFILE debe ser full o web-only");
  });
});
