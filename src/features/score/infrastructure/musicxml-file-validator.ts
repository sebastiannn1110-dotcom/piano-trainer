export const MAX_MUSICXML_FILE_SIZE_BYTES = 5 * 1024 * 1024;

export type MusicXmlFileValidationErrorCode =
  | "EMPTY_FILE"
  | "FILE_READ_FAILED"
  | "FILE_TOO_LARGE"
  | "UNSUPPORTED_FILE_EXTENSION";

export class MusicXmlFileValidationError extends Error {
  constructor(
    readonly code: MusicXmlFileValidationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MusicXmlFileValidationError";
  }
}

export interface MusicXmlFileLike {
  readonly name: string;
  readonly size: number;
  readonly type?: string;
  text(): Promise<string>;
}

export interface MusicXmlFileMetadata {
  readonly extension: ".musicxml" | ".xml";
  readonly mimeType: string;
  readonly unexpectedMimeType: boolean;
}

const ACCEPTED_MIME_TYPES = new Set([
  "",
  "application/octet-stream",
  "application/vnd.recordare.musicxml+xml",
  "application/xml",
  "text/plain",
  "text/xml",
]);

export function validateMusicXmlFileMetadata(
  file: Pick<MusicXmlFileLike, "name" | "size" | "type">,
): MusicXmlFileMetadata {
  const extensionMatch = /\.(musicxml|xml)$/i.exec(file.name.trim());
  if (extensionMatch === null) {
    throw new MusicXmlFileValidationError(
      "UNSUPPORTED_FILE_EXTENSION",
      "Only .musicxml and .xml files are accepted",
    );
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new MusicXmlFileValidationError("EMPTY_FILE", "MusicXML file is empty");
  }
  if (file.size > MAX_MUSICXML_FILE_SIZE_BYTES) {
    throw new MusicXmlFileValidationError(
      "FILE_TOO_LARGE",
      "MusicXML file exceeds the 5 MiB limit",
    );
  }
  const mimeType = file.type?.trim().toLowerCase() ?? "";
  return Object.freeze({
    extension: extensionMatch[1]?.toLowerCase() === "musicxml" ? ".musicxml" : ".xml",
    mimeType,
    unexpectedMimeType: !ACCEPTED_MIME_TYPES.has(mimeType),
  });
}

/** Validates metadata and contents, returning safe text for the domain parser. */
export async function validateMusicXmlFile(file: MusicXmlFileLike): Promise<string> {
  validateMusicXmlFileMetadata(file);
  let contents: string;
  try {
    contents = await file.text();
  } catch (error) {
    throw new MusicXmlFileValidationError(
      "FILE_READ_FAILED",
      error instanceof Error ? error.message : "Could not read MusicXML file",
    );
  }
  if (contents.trim().length === 0) {
    throw new MusicXmlFileValidationError("EMPTY_FILE", "MusicXML file is empty");
  }
  if (new TextEncoder().encode(contents).byteLength > MAX_MUSICXML_FILE_SIZE_BYTES) {
    throw new MusicXmlFileValidationError(
      "FILE_TOO_LARGE",
      "MusicXML file contents exceed the 5 MiB limit",
    );
  }
  return contents;
}

