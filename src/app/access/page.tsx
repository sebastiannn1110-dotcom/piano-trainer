"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
export default function AccessPage() {
  const router = useRouter();
  const [error,setError] = useState(""); const [busy,setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const password = new FormData(event.currentTarget).get("password");
    try { const response = await fetch("/api/access/login", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password})});
      const body = await response.json(); if (!response.ok) setError(body.error ?? "No se pudo abrir la sesión."); else { router.replace("/"); router.refresh(); }
    } catch {setError("No se pudo conectar. Inténtalo de nuevo.");} finally {setBusy(false);}
  }
  return <main style={{maxWidth:420,margin:"12vh auto",padding:24}}><h1>Piano Trainer</h1><p>Tu espacio personal para practicar.</p><form onSubmit={event => void submit(event)} style={{display:"grid",gap:16}}><label>Contraseña<input name="password" type="password" autoComplete="current-password" required maxLength={1024} style={{display:"block",width:"100%",padding:12,marginTop:8}}/></label><button disabled={busy} style={{padding:12}}>{busy ? "Abriendo…" : "Entrar"}</button>{error && <p role="alert">{error}</p>}</form></main>;
}
