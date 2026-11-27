import { serverFeatures } from "@/core/server/server-profile";
import { accessConfigured } from "@/core/security/personal-access";
import { readFile } from "node:fs/promises";
import path from "node:path";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  if (!serverFeatures().audio) {
    const ok = process.env.NODE_ENV !== "production" || accessConfigured();
    return Response.json({status:ok ? "ok" : "unavailable"}, {status:ok ? 200 : 503,headers:{"Cache-Control":"no-store"}});
  }
  try {
    const token = (await readFile(path.join(process.env.PIANO_AUDIO_DATA ?? path.join(process.cwd(),".local/audio"), "token"),"utf8")).trim();
    const response = await fetch(`http://127.0.0.1:${Number(process.env.PIANO_AUDIO_PORT ?? 8766)}/ready`, {headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000),cache:"no-store"});
    const report = await response.json() as {ready?:boolean};
    const ok = response.ok && report.ready === true;
    return Response.json({status:ok ? "ok" : "unavailable"}, {status:ok ? 200 : 503,headers:{"Cache-Control":"no-store"}});
  } catch {return Response.json({status:"unavailable"}, {status:503,headers:{"Cache-Control":"no-store"}});}
}
