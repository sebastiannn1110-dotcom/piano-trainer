export const MAX_SCORE_FILE_BYTES = 20 * 1024 * 1024;
export const SCORE_CONVERSION_TIMEOUT_MS = 180_000;

export class ScoreImportError extends Error {
  constructor(
    readonly code: string,
    readonly userMessage: string,
  ) {
    super(userMessage);
    this.name = "ScoreImportError";
  }
}

export type ScoreFileFormat = "musicxml" | "mxl" | "pdf" | "png" | "jpg" | "tiff" | "bmp";
export type ScanFormat = Exclude<ScoreFileFormat, "musicxml" | "mxl">;

/** Detect contents, not the extension or the MIME supplied by the browser. */
export function detectScoreFileFormat(bytes: Uint8Array): ScoreFileFormat | null {
  const starts = (...signature: number[]) => signature.every((value, i) => bytes[i] === value);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "pdf";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (starts(0x49, 0x49, 0x2a, 0) || starts(0x4d, 0x4d, 0, 0x2a)) return "tiff";
  if (starts(0x42, 0x4d)) return "bmp";
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "mxl";
  const text = new TextDecoder().decode(bytes).trimStart();
  if (text.startsWith("<")) return "musicxml";
  return null;
}

export function validateScoreFileSize(size: number): void {
  if (!Number.isFinite(size) || size <= 0) {
    throw new ScoreImportError("EMPTY_FILE", "El archivo está vacío. Elige una partitura con contenido.");
  }
  if (size > MAX_SCORE_FILE_BYTES) {
    throw new ScoreImportError("FILE_TOO_LARGE", "El archivo supera los 20 MB. Usa una partitura más pequeña o divide el PDF.");
  }
}
