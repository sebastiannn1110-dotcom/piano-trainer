"use client";

import { useEffect } from "react";
import { logger } from "@/core/logging/logger";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logger.error("Unhandled application error", error, { digest: error.digest });
  }, [error]);

  return (
    <main className="error-page">
      <section className="error-card" role="alert">
        <p className="eyebrow">Algo no salió como esperábamos</p>
        <h1>No pudimos cargar Piano Trainer</h1>
        <p>Tu información local no se ha eliminado. Puedes volver a intentarlo.</p>
        <button type="button" onClick={reset}>
          Volver a intentar
        </button>
      </section>
    </main>
  );
}
