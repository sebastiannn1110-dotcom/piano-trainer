import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectScoreFileFormat, MAX_SCORE_FILE_BYTES } from "./score-file-format";
import { readScoreFile, unpackMusicXml } from "./score-file-reader";
import { MAX_MUSICXML_FILE_SIZE_BYTES } from "./musicxml-file-validator";

const xml = '<score-partwise version="4.0"><part-list/></score-partwise>';
const pdf = new File(["%PDF-1.7\nexample"], "partitura.pdf");
const responseXml = () => new Response(xml, { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe("automatic score import", () => {
  it("reads XML by contents even with an unknown name or MIME, without uploading it", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(readScoreFile(new File([xml], "sin-extension", { type: "application/pdf" }))).resolves.toBe(xml);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [[0x25, 0x50, 0x44, 0x46, 0x2d], "pdf"],
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "png"],
    [[0xff, 0xd8, 0xff], "jpg"],
    [[0x49, 0x49, 0x2a, 0], "tiff"],
    [[0x4d, 0x4d, 0, 0x2a], "tiff"],
    [[0x42, 0x4d], "bmp"],
  ])("detects scan signature %j", (bytes, format) => {
    expect(detectScoreFileFormat(new Uint8Array(bytes as number[]))).toBe(format);
  });

  it("extracts the root score specified by an MXL container, ignoring other XML files", async () => {
    const zip = new JSZip();
    zip.file("META-INF/container.xml", '<container><rootfiles><rootfile full-path="scores/main.xml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>');
    zip.file("scores/main.xml", xml);
    zip.file("irrelevant.xml", "other");
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    await expect(readScoreFile(new File([bytes as Uint8Array<ArrayBuffer>], "comprimida.mxl"))).resolves.toBe(xml);
  });

  it("rejects arbitrary, corrupt and ambiguous ZIP archives", async () => {
    await expect(unpackMusicXml(new Uint8Array([0x50, 0x4b, 3, 4]))).rejects.toMatchObject({ code: "INVALID_MXL" });
    for (const names of [["document.docx"], ["one.xml", "two.xml"]]) {
      const zip = new JSZip();
      for (const name of names) zip.file(name, xml);
      await expect(unpackMusicXml(await zip.generateAsync({ type: "uint8array" }))).rejects.toMatchObject({ code: "INVALID_MXL" });
    }
  });

  it("stops oversized XML during ZIP inflation", async () => {
    const zip = new JSZip();
    zip.file("large.xml", "x".repeat(MAX_MUSICXML_FILE_SIZE_BYTES + 1));
    await expect(unpackMusicXml(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }))).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("rejects unsupported, empty and oversized inputs before uploading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(readScoreFile(new File(["not music"], "pretend.pdf"))).rejects.toMatchObject({ code: "UNSUPPORTED_FORMAT" });
    await expect(readScoreFile(new File([], "empty.xml"))).rejects.toMatchObject({ code: "EMPTY_FILE" });
    await expect(readScoreFile(new File([new Uint8Array(MAX_SCORE_FILE_BYTES + 1)], "large.pdf"))).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends scans to the local converter and propagates the abort signal", async () => {
    const fetchMock = vi.fn().mockResolvedValue(responseXml());
    vi.stubGlobal("fetch", fetchMock);
    const onConverting = vi.fn();
    const signal = new AbortController().signal;
    await expect(readScoreFile(pdf, { signal, onConverting })).resolves.toBe(xml);
    expect(onConverting).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith("/api/scores/convert", expect.objectContaining({ method: "POST", body: pdf, signal }));
  });

  it("opens the converter's compressed MusicXML response", async () => {
    const zip = new JSZip().file("score.musicxml", xml);
    const bytes = await zip.generateAsync({ type: "uint8array" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(bytes as Uint8Array<ArrayBuffer>)));
    await expect(readScoreFile(pdf)).resolves.toBe(xml);
  });

  it("reports converter errors in plain language", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ code: "NO_SCORE_FOUND", message: "No se reconocieron notas." }, { status: 422 })));
    await expect(readScoreFile(pdf)).rejects.toMatchObject({ code: "NO_SCORE_FOUND", userMessage: "No se reconocieron notas." });
  });

  it("does not upload a cancelled import", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    controller.abort();
    await expect(readScoreFile(pdf, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
