"use client";

import { useEffect, useState } from "react";

interface ServerFeatures {
  readonly audio: boolean;
  readonly omr: boolean;
}

/** Capabilities are runtime server configuration, never a public build-time secret. */
export function useServerFeatures() {
  const [features, setFeatures] = useState<ServerFeatures | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/access/status", { signal: abort.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Capabilities unavailable");
        const value = await response.json() as { serverFeatures?: Partial<ServerFeatures> };
        if (typeof value.serverFeatures?.audio !== "boolean" || typeof value.serverFeatures.omr !== "boolean") throw new Error("Invalid capabilities");
        if (!abort.signal.aborted) {
          setFeatures({ audio: value.serverFeatures.audio, omr: value.serverFeatures.omr });
          setFailed(false);
        }
      } catch {
        if (!abort.signal.aborted) setFailed(true);
      }
    })();
    return () => abort.abort();
  }, [attempt]);
  return { features, failed, retry: () => { setFailed(false); setAttempt(value => value + 1); } };
}
