"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
export function PersonalSessionControl() {
  const router = useRouter(); const [enabled,setEnabled] = useState(false); const [error,setError] = useState("");
  useEffect(() => { const abort = new AbortController(); void fetch("/api/access/status",{signal:abort.signal}).then(response => response.json()).then((value:{private?:boolean}) => setEnabled(value.private === true)).catch(() => {}); return () => abort.abort(); },[]);
  if (!enabled) return null;
  return <div><button onClick={() => void fetch("/api/access/logout",{method:"POST"}).then(response => {if (!response.ok) throw new Error(); router.replace("/access"); router.refresh();}).catch(() => setError("No se pudo cerrar la sesión. Inténtalo de nuevo."))}>Cerrar sesión</button>{error && <p role="alert">{error}</p>}</div>;
}
