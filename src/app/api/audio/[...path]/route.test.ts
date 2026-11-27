// @vitest-environment node
import { afterEach, describe, it, expect, vi } from "vitest";
vi.mock("node:fs/promises", () => ({ readFile: vi.fn().mockResolvedValue("test-token") }));
import { readFile } from "node:fs/promises";
import { createSession } from "@/core/security/personal-access";
import { GET, POST } from "./route";
const context = { params: Promise.resolve({ path: ["health"] }) };
describe("loopback audio proxy", () => {
  it("accepts matching browser Host/Origin even when Next's internal URL uses localhost", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"ready":true}'));
    try {
      const response = await GET(new Request("http://localhost:3300/api/audio/health", { headers: { Host: "127.0.0.1:3300", Origin: "http://127.0.0.1:3300" } }), context);
      expect(response.status).toBe(200);
      expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: "Bearer test-token" });
    } finally { fetch.mockRestore(); }
  });
  it.each([
    { Host: "attacker.example", Origin: "http://attacker.example" },
    { Host: "localhost:3000", Origin: "https://attacker.example" },
    { Host: "localhost:3000", Origin: "null" },
    { Host: "localhost:3000", "sec-fetch-site": "cross-site" },
  ])("rejects remote and cross-origin requests %j", async headers => {
    expect((await GET(new Request("http://localhost:3000/api/audio/health", { headers }), context)).status).toBe(403);
  });
  it("rejects oversized bodies before reading them and does not leak service paths", async () => {
    const response = await POST(new Request("http://localhost:3000/api/audio/sources", { method: "POST", headers: { "Content-Length": String(101 * 1024 * 1024) }, body: "x" }), { params: Promise.resolve({ path: ["sources"] }) });
    expect(response.status).toBe(413);
  });
});

it("does not exempt expensive requests by hiding /cancel in a query string", async () => {
  vi.stubEnv("NODE_ENV","production"); vi.stubEnv("PIANO_PUBLIC_ORIGIN","https://piano.example");
  vi.stubEnv("PIANO_SESSION_SECRET","public-test-fixture-not-a-secret-123456789");
  vi.stubEnv("PIANO_ACCESS_PASSWORD_HASH",`scrypt:${"a".repeat(32)}:${"b".repeat(128)}`);
  const fetch = vi.spyOn(globalThis,"fetch").mockImplementation(async () => Response.json({ok:true}));
  try {
    const cookie = `piano_session=${createSession()}`;
    let response: Response | undefined;
    for (let i=0;i<31;i++) response = await POST(new Request("http://localhost/api/audio/jobs?x=/cancel",{method:"POST",headers:{host:"piano.example",origin:"https://piano.example",cookie},body:"{}"}),{params:Promise.resolve({path:["jobs"]})});
    expect(response?.status).toBe(429); expect(fetch).toHaveBeenCalledTimes(30);
  } finally {fetch.mockRestore();vi.unstubAllEnvs();}
});

it("admits only one buffered audio upload and releases the slot after completion", async () => {
  let release: (() => void) | undefined;
  const fetch = vi.spyOn(globalThis,"fetch").mockImplementation(async () => { await new Promise<void>(resolve => {release=resolve;});return Response.json({ok:true}); });
  const makeRequest = () => new Request("http://localhost/api/audio/sources",{method:"POST",body:"small-synthetic-audio"});
  const ctx = {params:Promise.resolve({path:["sources"]})};
  try {
    const pending = POST(makeRequest(),ctx);
    await vi.waitFor(() => expect(release).toBeDefined());
    expect((await POST(makeRequest(),ctx)).status).toBe(429);
    release!(); expect((await pending).status).toBe(200);
    fetch.mockResolvedValue(Response.json({ok:true}));
    expect((await POST(makeRequest(),ctx)).status).toBe(200);
  } finally {release?.();fetch.mockRestore();}
});


describe("web-only audio availability", () => {
  afterEach(() => {vi.unstubAllEnvs();vi.restoreAllMocks();vi.clearAllMocks();});
  function web() {
    vi.stubEnv("PIANO_SERVER_PROFILE","web-only");vi.stubEnv("NODE_ENV","production");
    vi.stubEnv("PIANO_PUBLIC_ORIGIN","https://piano.example");
    vi.stubEnv("PIANO_SESSION_SECRET","public-test-fixture-not-a-secret-123456789");
    vi.stubEnv("PIANO_ACCESS_PASSWORD_HASH",`scrypt:${"a".repeat(32)}:${"b".repeat(128)}`);
  }
  it("still authenticates requests before reporting an unavailable feature", async () => {
    web();
    const response=await GET(new Request("https://piano.example/api/audio/jobs"), {params:Promise.resolve({path:["jobs"]})});
    expect(response.status).toBe(401);
  });
  it("rejects uploads before consuming their bodies or accessing Python data", async () => {
    web();vi.mocked(readFile).mockClear();const fetch=vi.spyOn(globalThis,"fetch");
    const request=new Request("https://piano.example/api/audio/sources",{method:"POST",headers:{origin:"https://piano.example",cookie:`piano_session=${createSession()}`},body:"synthetic-audio"});
    const body=vi.spyOn(request,"body","get");
    const response=await POST(request,{params:Promise.resolve({path:["sources"]})});
    expect(response.status).toBe(503);expect(await response.json()).toMatchObject({code:"FEATURE_UNAVAILABLE"});
    expect(body).not.toHaveBeenCalled();expect(readFile).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
  });
});
