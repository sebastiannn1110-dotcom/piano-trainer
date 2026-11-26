import type JSZip from "jszip";
import { MAX_MUSICXML_FILE_SIZE_BYTES, validateMusicXmlFile } from "./musicxml-file-validator";
import { detectScoreFileFormat, ScoreImportError, validateScoreFileSize } from "./score-file-format";

export interface ScoreFileReadOptions {
  readonly signal?: AbortSignal;
  readonly onConverting?: () => void;
}

// JSZip exposes internalStream at runtime but omits it from JSZipObject's types.
interface EntryStream {
  on(event: "data", callback: (chunk: Uint8Array) => void): EntryStream;
  on(event: "error", callback: (error: Error) => void): EntryStream;
  on(event: "end", callback: () => void): EntryStream;
  pause(): EntryStream;
  resume(): EntryStream;
}

/** Stop inflating at the limit, including ZIPs with dishonest size metadata. */
function readZipEntry(entry: JSZip.JSZipObject, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const stream = (entry as JSZip.JSZipObject & {
      internalStream(type: "uint8array"): EntryStream;
    }).internalStream("uint8array");
    const chunks: Uint8Array[] = [];
    let size = 0;
    stream.on("data", (chunk) => {
      size += chunk.byteLength;
      if (size > limit) {
        stream.pause();
        chunks.length = 0;
        reject(new ScoreImportError("FILE_TOO_LARGE", "La partitura descomprimida supera el límite de 5 MB."));
        return;
      }
      chunks.push(chunk);
    }).on("error", reject).on("end", () => {
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      resolve(new TextDecoder().decode(bytes));
    }).resume();
  });
}

export async function unpackMusicXml(bytes: Uint8Array): Promise<string> {
  try {
    const { default: Zip } = await import("jszip");
    const zip = await Zip.loadAsync(bytes);
    if (Object.keys(zip.files).length > 256) {
      throw new ScoreImportError("INVALID_MXL", "El archivo comprimido contiene demasiados elementos.");
    }
    const container = zip.file("META-INF/container.xml");
    let path: string | null = null;
    if (container !== null) {
      const text = await readZipEntry(container, 64 * 1024);
      if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("Unsafe container XML");
      const document = new DOMParser().parseFromString(text, "application/xml");
      if (document.querySelector("parsererror")) throw new Error("Invalid container XML");
      const roots = Array.from(document.getElementsByTagNameNS("*", "rootfile"));
      path = (roots.find((root) => root.getAttribute("media-type") === "application/vnd.recordare.musicxml+xml") ?? roots[0])?.getAttribute("full-path") ?? null;
    } else {
      const candidates = Object.values(zip.files).filter((entry) =>
        !entry.dir && !entry.name.startsWith("META-INF/") && /\.(musicxml|xml)$/i.test(entry.name),
      );
      if (candidates.length === 1) path = candidates[0]!.name;
    }
    if (path === null || path.startsWith("/") || path.split(/[\\/]/).includes("..")) {
      throw new Error("No unambiguous MusicXML rootfile");
    }
    const score = zip.file(path);
    if (score === null) throw new Error("Missing MusicXML rootfile");
    return await readZipEntry(score, MAX_MUSICXML_FILE_SIZE_BYTES);
  } catch (error) {
    if (error instanceof ScoreImportError) throw error;
    throw new ScoreImportError("INVALID_MXL", "No encontramos una partitura MusicXML válida dentro del archivo comprimido.");
  }
}

export async function readScoreFile(file: File, options: ScoreFileReadOptions = {}): Promise<string> {
  validateScoreFileSize(file.size);
  options.signal?.throwIfAborted();
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new ScoreImportError("FILE_READ_FAILED", "No pudimos leer el archivo. Vuelve a seleccionarlo.");
  }
  options.signal?.throwIfAborted();
  const format = detectScoreFileFormat(bytes.subarray(0, 4096));
  if (format === null) {
    throw new ScoreImportError("UNSUPPORTED_FORMAT", "No podemos convertir este tipo de archivo. Arrastra una partitura MusicXML, MXL, PDF o una imagen PNG, JPG, TIFF o BMP. Los audios y documentos de texto no son compatibles.");
  }
  let xml: string;
  if (format === "musicxml") {
    xml = new TextDecoder().decode(bytes);
  } else if (format === "mxl") {
    xml = await unpackMusicXml(bytes);
  } else {
    options.onConverting?.();
    let response: Response;
    try {
      response = await fetch("/api/scores/convert", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Piano-Import": "1" },
        body: file,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error instanceof ScoreImportError) throw error;
      throw new ScoreImportError("CONVERSION_UNAVAILABLE", "No pudimos conectar con el conversor. Comprueba que la aplicación siga ejecutándose y vuelve a intentarlo.");
    }
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { code?: string; message?: string } | null;
      throw new ScoreImportError(error?.code ?? "CONVERSION_FAILED", error?.message ?? "No pudimos convertir esta partitura. Prueba con un PDF o una imagen más nítida.");
    }
    const converted = new Uint8Array(await response.arrayBuffer());
    validateScoreFileSize(converted.byteLength);
    xml = detectScoreFileFormat(converted.subarray(0, 4096)) === "mxl"
      ? await unpackMusicXml(converted)
      : new TextDecoder().decode(converted);
  }
  options.signal?.throwIfAborted();
  return validateMusicXmlFile({
    name: "partitura.musicxml",
    size: new TextEncoder().encode(xml).byteLength,
    text: async () => xml,
  });
}
