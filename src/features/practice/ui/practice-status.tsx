"use client";

import { useSyncExternalStore } from "react";
import type {
  PracticeController,
  PracticeSnapshot,
} from "@/features/practice/application";
import { describeMidiNote } from "@/features/midi/domain";
import styles from "./practice-status.module.css";

const SPANISH_PITCH_NAMES: Readonly<Record<string, string>> = Object.freeze({
  C: "Do",
  "C#": "Do sostenido",
  D: "Re",
  "D#": "Re sostenido",
  E: "Mi",
  F: "Fa",
  "F#": "Fa sostenido",
  G: "Sol",
  "G#": "Sol sostenido",
  A: "La",
  "A#": "La sostenido",
  B: "Si",
});

export function spanishMidiNote(midiNumber: number): string {
  const note = describeMidiNote(midiNumber);
  if (note === null) {
    return `MIDI ${String(midiNumber)}`;
  }
  const spanish = SPANISH_PITCH_NAMES[note.pitchClass] ?? note.pitchClass;
  return `${spanish} (${note.name})`;
}

function noteList(midiNumbers: readonly number[]): string {
  return midiNumbers.map(spanishMidiNote).join(" + ");
}

function feedbackKind(snapshot: PracticeSnapshot): string {
  if (snapshot.completed) {
    return "completed";
  }
  return snapshot.lastResult?.type ?? "idle";
}

function feedbackText(snapshot: PracticeSnapshot): string {
  if (snapshot.completed) {
    return "✓ Ejercicio completado.";
  }
  if (snapshot.paused) {
    return "Evaluación pausada. El teclado físico sigue activo.";
  }
  const result = snapshot.lastResult;
  if (result?.type === "incorrect") {
    return `✕ Tocaste ${spanishMidiNote(result.midiNumber)} · se esperaba ${noteList(result.missingMidiNumbers)}.`;
  }
  if (result?.type === "partial") {
    return `${result.matchedMidiNumbers.map((note) => `${spanishMidiNote(note)} ✓`).join(" · ")} · falta ${noteList(result.missingMidiNumbers)}.`;
  }
  if (result?.type === "correct") {
    return `✓ Correcta: ${noteList(result.matchedMidiNumbers)}.`;
  }
  if (!snapshot.midiConnected) {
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
  controller,
}: {
  readonly controller: PracticeController;
}) {
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getServerSnapshot,
  );
  const counters = snapshot.counters;

  return (
    <section
      className={styles.panel}
      aria-labelledby="practice-mode-title"
      data-testid="practice-status"
      data-practice-state={
        snapshot.completed ? "completed" : snapshot.paused ? "paused" : "active"
      }
    >
      <div className={styles.heading}>
        <div>
          <p className="eyebrow">Evaluación por ataques MIDI</p>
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
        {feedbackText(snapshot)}
      </p>

      <div className={styles.controls}>
        {!snapshot.completed ? (
          <button type="button" onClick={() => controller.togglePaused()}>
            {snapshot.paused ? "Activar evaluación" : "Pausar evaluación"}
          </button>
        ) : null}
        <button type="button" onClick={() => controller.restartExercise()}>
          Reiniciar ejercicio
        </button>
      </div>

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
          <dt>Precisión</dt>
          <dd data-testid="practice-accuracy">{percentage(counters.accuracy)}</dd>
        </div>
      </dl>
    </section>
  );
}
