import { describe, expect, it } from "vitest";
import {
  MAX_MUSICXML_FILE_SIZE_BYTES,
  MusicXmlFileValidationError,
  validateMusicXmlFile,
  validateMusicXmlFileMetadata,
  type MusicXmlFileLike,
} from "./musicxml-file-validator";

function file(
  overrides: Partial<MusicXmlFileLike> = {},
): MusicXmlFileLike {
  return {
    name: "exercise.musicxml",
    size: 10,
    type: "application/vnd.recordare.musicxml+xml",
    text: async () => "<score-partwise/>",
    ...overrides,
  };
}

describe("MusicXML file validation", () => {
  it("accepts .musicxml and .xml case-insensitively", async () => {
    await expect(validateMusicXmlFile(file())).resolves.toBe("<score-partwise/>");
    expect(validateMusicXmlFileMetadata(file({ name: "SCORE.XML" })).extension).toBe(
      ".xml",
    );
  });

  it("treats MIME as diagnostic rather than rejecting valid extensions", () => {
    expect(
      validateMusicXmlFileMetadata(file({ type: "application/x-custom-score" }))
        .unexpectedMimeType,
    ).toBe(true);
  });

  it.each([
    [file({ name: "score.mxl" }), "UNSUPPORTED_FILE_EXTENSION"],
    [file({ size: 0 }), "EMPTY_FILE"],
    [file({ size: MAX_MUSICXML_FILE_SIZE_BYTES + 1 }), "FILE_TOO_LARGE"],
  ] as const)("rejects invalid metadata", (candidate, code) => {
    try {
      validateMusicXmlFileMetadata(candidate);
      throw new Error("Expected metadata validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(MusicXmlFileValidationError);
      expect((error as MusicXmlFileValidationError).code).toBe(code);
    }
  });

  it("rejects empty, oversized and unreadable file contents", async () => {
    await expect(
      validateMusicXmlFile(file({ text: async () => "   " })),
    ).rejects.toMatchObject({ code: "EMPTY_FILE" });
    await expect(
      validateMusicXmlFile(
        file({
          text: async () => "x".repeat(MAX_MUSICXML_FILE_SIZE_BYTES + 1),
        }),
      ),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
    await expect(
      validateMusicXmlFile(
        file({
          text: async () => {
            throw new Error("disk unavailable");
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "FILE_READ_FAILED" });
  });
});

