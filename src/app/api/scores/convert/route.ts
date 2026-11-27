import { serverFeatures } from "@/core/server/server-profile";
import { protectRequest, withinLimit, isLocalAccess } from "@/core/security/personal-access";
import { convertScanToMusicXml } from "@/features/score/infrastructure/audiveris-converter.server";
import { detectScoreFileFormat, MAX_SCORE_FILE_BYTES, ScoreImportError, validateScoreFileSize } from "@/features/score/infrastructure/score-file-format";

export const runtime = "nodejs";

// One local OMR job at a time: keep native recognition within the laptop's memory.
let converting = false;

function failure(code: string, message: string, status: number): Response {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readLimitedBody(request: Request): Promise<Uint8Array> {
  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > MAX_SCORE_FILE_BYTES) validateScoreFileSize(declaredSize);
  const reader = request.body?.getReader();
  if (reader === undefined) validateScoreFileSize(0);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (reader !== undefined) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_SCORE_FILE_BYTES) {
        await reader.cancel();
        validateScoreFileSize(length);
      }
      chunks.push(value);
    }
  } finally {
    reader?.releaseLock();
  }
  validateScoreFileSize(length);
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function POST(request: Request): Promise<Response> {
  const denied = protectRequest(request); if (denied) return denied;
  if (!serverFeatures().omr) return failure("FEATURE_UNAVAILABLE", "Convierte PDF e imágenes en la aplicación local y después importa el MusicXML/MXL en esta versión web.", 503);
  if (request.headers.get("x-piano-import") !== "1") return failure("INVALID_ORIGIN", "Importa el archivo desde esta aplicación.", 403);
  if (!isLocalAccess(request) && !withinLimit("omr", 6, 60_000)) return failure("RATE_LIMIT", "Espera un minuto antes de convertir otra partitura.", 429);
  if (converting) return failure("CONVERTER_BUSY", "Hay otra partitura convirtiéndose. Espera un momento y vuelve a intentarlo.", 429);
  converting = true;
  try {
    const bytes = await readLimitedBody(request);
    const format = detectScoreFileFormat(bytes.subarray(0, 4096));
    if (format === null || format === "musicxml" || format === "mxl") {
      return failure("UNSUPPORTED_FORMAT", "El conversor admite PDF e imágenes PNG, JPG, TIFF o BMP de partituras.", 415);
    }
    const result = await convertScanToMusicXml(bytes, format, request.signal);
    return new Response(result as Uint8Array<ArrayBuffer>, {
      headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (request.signal.aborted) return failure("CONVERSION_CANCELLED", "Conversión cancelada.", 499);
    if (error instanceof ScoreImportError) {
      return failure(error.code, error.userMessage,
        error.code === "FILE_TOO_LARGE" ? 413 : error.code === "CONVERTER_NOT_INSTALLED" ? 503 : 422);
    }
    return failure("CONVERSION_FAILED", "No pudimos convertir el archivo. Prueba con una partitura más nítida.", 500);
  } finally {
    converting = false;
  }
}
