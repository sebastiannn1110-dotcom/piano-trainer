import { serverFeatures } from "@/core/server/server-profile";
import { redactServerDiagnostics } from "@/core/security/diagnostic-redaction";
import { protectRequest, withinLimit, isLocalAccess } from "@/core/security/personal-access";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_BYTES = 100 * 1024 * 1024;
let uploading = false;

async function proxy(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const url = new URL(request.url);
  const denied = protectRequest(request); if (denied) return denied;
  if (!serverFeatures().audio) return Response.json({code:"FEATURE_UNAVAILABLE", error:"La transcripción de audio se ejecuta en la aplicación local. Esta versión web conserva la biblioteca, el entrenamiento y la importación de MusicXML/MXL."}, {status:503,headers:{"Cache-Control":"no-store"}});
  const segments = (await context.params).path;
  const endpoint = segments.join("/");
  if (!/^(health|sources|jobs|sources\/url|(?:sources|jobs)\/[a-f0-9-]{16,64}(?:\/(?:audio|cancel|retry|acquire))?)$/.test(endpoint)) {
    return Response.json({ error: "Ruta de audio no válida." }, { status: 404 });
  }
  const cancellation = /^jobs\/[a-f0-9-]{16,64}\/cancel$/.test(endpoint) || /^sources\/[a-f0-9-]{16,64}\/cancel$/.test(endpoint);
  if (!isLocalAccess(request) && request.method === "POST" && !cancellation && !withinLimit("audio-mutations", 30, 60_000)) return Response.json({error:"Demasiadas operaciones. Espera un minuto."}, {status:429,headers:{"Retry-After":"60"}});
  if (!isLocalAccess(request) && endpoint === "health" && !withinLimit("audio-diagnostic", 8, 60_000)) return Response.json({error:"Espera un minuto antes de volver a consultar el diagnóstico."}, {status:429,headers:{"Retry-After":"60"}});
  const upload = request.method === "POST" && endpoint === "sources";
  if (upload && uploading) return Response.json({error:"Ya hay un archivo subiendo. Espera a que termine."}, {status:429});
  if (upload) uploading = true;
  try {
    const root = process.env.PIANO_AUDIO_DATA ?? path.join(process.cwd(), ".local/audio");
    const token = (await readFile(path.join(root, "token"), "utf8")).trim();
    let body: Uint8Array<ArrayBuffer> | undefined;
    if (request.method === "POST") {
      const limit = endpoint === "sources" ? MAX_BYTES : 16384;
      if (Number(request.headers.get("content-length")) > limit) return Response.json({ error: "El archivo supera 100 MB." }, { status: 413 });
      const reader = request.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader) for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.length;
        if (size > limit) { await reader.cancel(); return Response.json({ error: "Entrada demasiado grande." }, { status: 413 }); }
        chunks.push(next.value);
      }
      body = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
    }
    const port = Number(process.env.PIANO_AUDIO_PORT ?? 8766);
    const upstream = await fetch(`http://127.0.0.1:${port}/${endpoint}${url.search}`, {
      method: request.method, headers: { Authorization: `Bearer ${token}`, "Content-Type": request.headers.get("content-type") ?? "application/json" },
      body: body ?? null, signal: AbortSignal.timeout(90_000), cache: "no-store",
    });
    if (!isLocalAccess(request) && upstream.headers.get("content-type")?.includes("application/json")) {
      return Response.json(redactServerDiagnostics(await upstream.json()), {status:upstream.status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
    }
    return new Response(upstream.body, { status: upstream.status, headers: { "Content-Type": upstream.headers.get("content-type") ?? "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return Response.json({ error: "El servicio de audio no está disponible. Tu biblioteca y la práctica siguen disponibles. Consulta el diagnóstico del servidor." }, { status: 503 });
  } finally {
    if (upload) uploading = false;
  }
}
export const GET = proxy;
export const POST = proxy;
