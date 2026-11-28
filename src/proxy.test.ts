// @vitest-environment node
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSession } from "@/core/security/personal-access";
import { config, proxy } from "./proxy";

beforeEach(() => {
  vi.stubEnv("NODE_ENV","production");
  vi.stubEnv("PIANO_PUBLIC_ORIGIN","https://piano.example");
  vi.stubEnv("PIANO_SESSION_SECRET","public-test-fixture-not-a-secret-123456789");
  vi.stubEnv("PIANO_ACCESS_PASSWORD_HASH",`scrypt:${"a".repeat(32)}:${"b".repeat(128)}`);
});
afterEach(() => {vi.unstubAllEnvs();vi.restoreAllMocks();});

describe("upload routing without Proxy body cloning", () => {
  it.each([
    "/api/audio/sources", "/api/audio/jobs", "/api/audio/health",
    "/api/audio/sources/0123456789abcdef/audio", "/api/audio/jobs/0123456789abcdef/cancel",
    "/api/scores/convert", "/api/scores/convert/", "/api/scores/convert?test=1", "/api/feedback", "/api/feedback/", "/api/feedback?test=1",
  ])("routes %s directly to its authenticated handler", path => {
    for(const profile of ["full","web-only"]){
      vi.stubEnv("PIANO_SERVER_PROFILE",profile);
      expect(unstable_doesMiddlewareMatch({config,url:`https://piano.example${path}`})).toBe(false);
    }
  });
  it.each([
    "/", "/access", "/api/access/login", "/api/access/logout", "/api/access/status", "/api/health",
    "/scores/learning/learning-001.musicxml", "/api/audio-other", "/api/scores/converter", "/api/scores/convert/history", "/api/feedback-other", "/api/feedback/history",
  ])("keeps Proxy on %s instead of excluding unrelated APIs or pages", path => {
    expect(unstable_doesMiddlewareMatch({config,url:`https://piano.example${path}`})).toBe(true);
  });
  it.each(["/audio/live-pitch-worker.mjs","/audio/live-pitch-engine.mjs","/audio/microphone-capture.worklet.js"])("authenticates acoustic asset %s without redirecting an authenticated request", path => {
    expect(proxy(new NextRequest(`https://piano.example${path}`)).headers.get("location")).toContain("/access");
    const response=proxy(new NextRequest(`https://piano.example${path}`,{headers:{cookie:`piano_session=${createSession()}`}}));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
  it("preserves UI authentication and MIDI-compatible security headers", () => {
    expect(proxy(new NextRequest("https://piano.example/")).headers.get("location")).toBe("https://piano.example/access");
    expect(proxy(new NextRequest("https://piano.example/api/access/status")).status).toBe(401);
    const response=proxy(new NextRequest("https://piano.example/",{headers:{cookie:`piano_session=${createSession()}`}}));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("permissions-policy")).toContain("midi=(self)");
    expect(response.headers.get("permissions-policy")).toContain("microphone=(self)");
    expect(response.headers.get("permissions-policy")).toContain("camera=()");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });
});
