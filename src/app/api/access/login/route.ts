import { NextResponse } from "next/server";
import { accessConfigured, createSession, SESSION_COOKIE, SESSION_SECONDS, validOrigin, verifyPassword, withinLimit } from "@/core/security/personal-access";
export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!accessConfigured()) return NextResponse.json({error:"Configura el acceso personal en el servidor antes de utilizar esta instalación."}, {status:503});
  if (!validOrigin(request)) return NextResponse.json({error:"Abre el acceso desde el dominio de Piano Trainer."}, {status:403});
  if (!withinLimit("login", 8, 60_000)) return NextResponse.json({error:"Demasiados intentos. Espera un minuto."}, {status:429, headers:{"Retry-After":"60"}});
  if (Number(request.headers.get("content-length")) > 2048) return new Response(null, {status:413});
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  if (reader) for (;;) { const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > 2048) { await reader.cancel(); return new Response(null,{status:413}); } chunks.push(next.value); }
  let password: unknown;
  try { password = (JSON.parse(Buffer.concat(chunks).toString()) as {password?:unknown}).password; } catch { return new Response(null,{status:400}); }
  if (typeof password !== "string" || !await verifyPassword(password)) return NextResponse.json({error:"La contraseña no es correcta."}, {status:401});
  const response = NextResponse.json({ok:true}, {headers:{"Cache-Control":"no-store"}});
  response.cookies.set(SESSION_COOKIE, createSession(), {httpOnly:true, secure:true, sameSite:"strict", path:"/", maxAge:SESSION_SECONDS});
  return response;
}
