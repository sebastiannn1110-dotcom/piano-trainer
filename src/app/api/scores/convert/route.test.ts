// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { convertScanToMusicXml } from "@/features/score/infrastructure/audiveris-converter.server";
import { MAX_SCORE_FILE_BYTES, ScoreImportError } from "@/features/score/infrastructure/score-file-format";
import { POST } from "./route";
import { createSession } from "@/core/security/personal-access";

vi.mock("@/features/score/infrastructure/audiveris-converter.server", () => ({ convertScanToMusicXml: vi.fn() }));
afterEach(() => vi.resetAllMocks());

function request(body = "%PDF-1.7", headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/scores/convert", {
    method: "POST", body, headers: { "X-Piano-Import": "1", ...headers },
  });
}

describe("local score conversion route", () => {
  it("converts a scan and does not cache the result", async () => {
    vi.mocked(convertScanToMusicXml).mockResolvedValue(new TextEncoder().encode("<score-partwise/>"));
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("<score-partwise/>");
  });

  it("rejects cross-origin requests before reading or converting", async () => {
    expect((await POST(request("%PDF-1.7", { origin: "https://external.example" }))).status).toBe(403);
    expect((await POST(request("%PDF-1.7", { "X-Piano-Import": "" }))).status).toBe(403);
    expect(convertScanToMusicXml).not.toHaveBeenCalled();
  });

  it("accepts the browser's actual Host when Next normalizes request.url", async () => {
    vi.mocked(convertScanToMusicXml).mockResolvedValue(new Uint8Array([1]));
    const response = await POST(request("%PDF-1.7", { host: "127.0.0.1:3100", origin: "http://127.0.0.1:3100" }));
    expect(response.status).toBe(200);
  });

  it("validates the actual content and size before starting OMR", async () => {
    expect((await POST(request("not a PDF"))).status).toBe(415);
    expect((await POST(request(""))).status).toBe(422);
    expect((await POST(request("%PDF-1.7", { "content-length": String(MAX_SCORE_FILE_BYTES + 1) }))).status).toBe(413);
    expect(convertScanToMusicXml).not.toHaveBeenCalled();
  });

  it("limits chunked uploads without trusting content-length", async () => {
    const body = new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(MAX_SCORE_FILE_BYTES));
      controller.enqueue(new Uint8Array(1));
      controller.close();
    } });
    const req = new Request("http://localhost/api/scores/convert", {
      method: "POST", headers: { "X-Piano-Import": "1" }, body, duplex: "half",
    } as RequestInit);
    expect((await POST(req)).status).toBe(413);
    expect(convertScanToMusicXml).not.toHaveBeenCalled();
  });

  it("releases the converter after an error", async () => {
    vi.mocked(convertScanToMusicXml).mockRejectedValueOnce(new ScoreImportError("CONVERTER_NOT_INSTALLED", "Instala el motor."));
    const first = await POST(request());
    expect(first.status).toBe(503);
    expect(await first.json()).toMatchObject({ code: "CONVERTER_NOT_INSTALLED" });
    vi.mocked(convertScanToMusicXml).mockResolvedValue(new Uint8Array([1]));
    expect((await POST(request())).status).toBe(200);
  });

  it("runs one expensive recognition job at a time", async () => {
    let resolve: (value: Uint8Array) => void = () => undefined;
    vi.mocked(convertScanToMusicXml).mockReturnValue(new Promise((done) => { resolve = done; }));
    const first = POST(request());
    await vi.waitFor(() => expect(convertScanToMusicXml).toHaveBeenCalledOnce());
    expect((await POST(request())).status).toBe(429);
    resolve(new Uint8Array([1]));
    expect((await first).status).toBe(200);
  });
});


describe("web-only OMR availability", () => {
  afterEach(() => {vi.unstubAllEnvs();vi.restoreAllMocks();});
  function web() {
    vi.stubEnv("PIANO_SERVER_PROFILE","web-only");vi.stubEnv("NODE_ENV","production");
    vi.stubEnv("PIANO_PUBLIC_ORIGIN","https://piano.example");
    vi.stubEnv("PIANO_SESSION_SECRET","public-test-fixture-not-a-secret-123456789");
    vi.stubEnv("PIANO_ACCESS_PASSWORD_HASH",`scrypt:${"a".repeat(32)}:${"b".repeat(128)}`);
  }
  it("still requires a private session", async () => {
    web();expect((await POST(new Request("https://piano.example/api/scores/convert",{method:"POST",headers:{origin:"https://piano.example"}}))).status).toBe(401);
    expect(convertScanToMusicXml).not.toHaveBeenCalled();
  });
  it("rejects a scan before reading it or invoking OMR", async () => {
    web();const request=new Request("https://piano.example/api/scores/convert",{method:"POST",headers:{origin:"https://piano.example",cookie:`piano_session=${createSession()}`,"x-piano-import":"1"},body:"%PDF-1.7"});
    const body=vi.spyOn(request,"body","get");
    const response=await POST(request);
    expect(response.status).toBe(503);expect(await response.json()).toMatchObject({code:"FEATURE_UNAVAILABLE"});
    expect(body).not.toHaveBeenCalled();expect(convertScanToMusicXml).not.toHaveBeenCalled();
  });
});
