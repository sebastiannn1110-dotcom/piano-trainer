"use client";

import { useSyncExternalStore } from "react";
import type {
  PracticeController,
  PracticeSnapshot,
} from "@/features/practice/application";
import { formatFeedbackNote } from "@/features/notation/domain/note-names";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import styles from "./practice-status.module.css";

// Compatibility helper for non-react consumers. Live UI uses the shared preference.
export function spanishMidiNote(midiNumber: number): string {
  return formatFeedbackNote(midiNumber);
}

function feedbackKind(snapshot: PracticeSnapshot): string {
  if (snapshot.completed) {
    return "completed";
  }
  return snapshot.historicalExtra ? "incorrect" : snapshot.lastResult?.type ?? "idle";
}

function feedbackText(snapshot: PracticeSnapshot, noteName: (midi: number) => string): string {
  const noteList = (notes: readonly number[]) => notes.map(noteName).join(" + ");
  if (snapshot.completed) {
    return "✓ Ejercicio completado.";
  }
  if (snapshot.paused) {
    return snapshot.inputKind === "microphone" ? "Evaluación pausada. Si el micrófono está activo, puedes seguir viendo notas detectadas." : "Evaluación pausada. El teclado físico sigue activo.";
  }
  if (snapshot.historicalExtra) return `✕ Nota adicional detectada en el ataque anterior: ${noteName(snapshot.historicalExtra.midiNumber)}.`;
  const result = snapshot.lastResult;
  if (result?.type === "incorrect") {
    return `✕ ${snapshot.inputKind === "microphone" ? "Nota detectada:" : "Tocaste"} ${noteName(result.midiNumber)} · se esperaba ${noteList(result.missingMidiNumbers)}.`;
  }
  if (result?.type === "partial") {
    return `${result.matchedMidiNumbers.map((note) => `${noteName(note)} ✓`).join(" · ")} · falta ${noteList(result.missingMidiNumbers)}.`;
  }
  if (result?.type === "correct") {
    return `✓ Correcta: ${noteList(result.matchedMidiNumbers)}.`;
  }
  if (!snapshot.inputReady) {
    if (snapshot.inputKind === "microphone") return "Activa y calibra el micrófono para comenzar.";
    return "Conecta y selecciona Digital Piano para comenzar la evaluación.";
  }
  if (snapshot.expectedMidiNumbers.length === 0) {
    return "Selecciona una partitura con un ataque esperado.";
  }
  return `Toca ${noteList(snapshot.expectedMidiNumbers)}. La aplicación esperará sin penalizar el tiempo.`;
}

function percentage(value: number | null): string {
  return value === null
    ? "—"
    : new Intl.NumberFormat("es-CO", {
        style: "percent",
        maximumFractionDigits: 1,
      }).format(value);
}

export function PracticeStatus({
  controller, onInteract, expectedNoteLabels, compact = false,
}: {
  readonly controller: PracticeController;
  readonly onInteract?: () => void;
  readonly compact?: boolean;
  readonly expectedNoteLabels?: Readonly<Record<number, string>>;
}) {
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getServerSnapshot,
  );
  const preferences = useNotationPreferences();
  const noteName = (midi: number) => formatFeedbackNote(expectedNoteLabels?.[midi] ?? midi, preferences);
  const counters = snapshot.counters;

  return (
    <section
      className={`${styles.panel} ${compact ? styles.compact : ""}`}
      aria-labelledby="practice-mode-title"
      data-testid="practice-status"
      data-practice-state={
        snapshot.completed ? "completed" : snapshot.paused ? "paused" : "active"
      }
    >
      <div className={styles.heading}>
        <div>
          <p className="eyebrow">{snapshot.inputKind === "microphone" ? "Evaluación por ataques acústicos estimados" : "Evaluación por ataques MIDI"}</p>
          <h2 id="practice-mode-title">Modo: Aprendizaje</h2>
        </div>
        <span className={styles.mode}>
          {snapshot.completed
            ? "Ejercicio completado"
            : snapshot.paused
              ? "Evaluación pausada"
              : "Evaluación activa"}
        </span>
      </div>

      <p
        className={styles.feedback}
        data-testid="practice-feedback"
        data-feedback={feedbackKind(snapshot)}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {compact && !snapshot.historicalExtra && !snapshot.lastResult && !snapshot.completed && snapshot.expectedMidiNumbers.length ? `${snapshot.paused ? "En pausa · " : "Toca "}${snapshot.expectedMidiNumbers.map(noteName).join(" + ")}` : feedbackText(snapshot, noteName)}
      </p>

      <div className={styles.controls} hidden={compact}>
        {!snapshot.completed ? (
          <button type="button" onClick={() => { onInteract?.(); controller.togglePaused(); }}>
            {snapshot.paused ? "Activar evaluación" : "Pausar evaluación"}
          </button>
        ) : null}
        <button type="button" onClick={() => { onInteract?.(); controller.restartExercise(); }}>
          Reiniciar ejercicio
        </button>
      </div>

      <details className={styles.results} hidden={!snapshot.completed}><summary>Ver resultados de esta pasada</summary>
      {snapshot.completed && <p>En Espera se evalúan los ataques: terminar no acredita ritmo ni duración. {counters.incorrectAttempts} intentos incorrectos.</p>}
      <dl className={styles.metrics} aria-label="Resumen de esta sesión">
        <div>
          <dt>Aciertos</dt>
          <dd data-testid="practice-correct-attempts">{String(counters.correctAttempts)}</dd>
        </div>
        <div>
          <dt>Errores</dt>
          <dd data-testid="practice-incorrect-attempts">{String(counters.incorrectAttempts)}</dd>
        </div>
        <div>
          <dt>Extras</dt>
          <dd>{String(counters.extraNotes)}</dd>
        </div>
        <div>
          <dt>Eventos</dt>
          <dd>{String(counters.completedEvents)} / {String(counters.totalEvents)}</dd>
        </div>
        <div>
          <dt>{snapshot.performanceEvents.some(event=>event.inputSource === "microphone") ? "Precisión de ataques · incluye estimaciones acústicas" : "Precisión"}</dt>
          <dd data-testid="practice-accuracy">{percentage(counters.accuracy)}</dd>
        </div>
      </dl>
      </details>
    </section>
  );
}
