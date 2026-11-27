"use client";

import { useSyncExternalStore } from "react";
import type {
  RhythmLiveFeedback,
  RhythmPracticeController,
  RhythmPracticeSnapshot,
} from "@/features/practice/application/rhythm-practice-controller";
import { formatFeedbackNote } from "@/features/notation/domain/note-names";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import styles from "./practice-status.module.css";

function percentage(value: number | null): string {
  return value === null
    ? "—"
    : new Intl.NumberFormat("es-CO", {
        style: "percent",
        maximumFractionDigits: 1,
      }).format(value);
}

function durationLabel(result: "short" | "ok" | "long" | null): string {
  if (result === "short") return "demasiado corta";
  if (result === "long") return "demasiado larga";
  if (result === "ok") return "correcta";
  return "sin evaluar";
}

function feedbackText(
  feedback: RhythmLiveFeedback | null,
  snapshot: RhythmPracticeSnapshot,
  noteName: (midi: number) => string,
): string {
  const noteList = (notes: readonly number[]) => notes.map(noteName).join(" + ");
  if (feedback === null) {
    if (!snapshot.midiConnected) {
      return "Conecta y selecciona Digital Piano antes de iniciar Ritmo.";
    }
    return "El reloj avanza sin esperar. Toca cada nota cerca de su pulso y suéltala al completar su duración.";
  }
  if (feedback.kind === "missed") {
    return `○ Nota omitida: ${noteList(feedback.result.midiNumbers)}. El reloj continúa.`;
  }
  if (feedback.kind === "duration") {
    const result = feedback.result;
    return `Duración de ${noteName(result.midiNumber)}: ${durationLabel(result.durationResult)} · ${String(Math.round(result.effectiveSoundingDurationMs))} ms de ${result.expectedDurationMs === null ? "—" : `${String(Math.round(result.expectedDurationMs))} ms`}${result.usedSustain ? " con sustain" : ""}.`;
  }
  const result = feedback.result;
  if (result.pitchResult !== "correct") {
    const expected = snapshot.expectedMidiNumbers.length === 0
      ? "la nota indicada"
      : noteList(snapshot.expectedMidiNumbers);
    return `✕ Tocaste ${noteName(result.midiNumber)} · altura ${result.pitchResult === "extra" ? "extra" : "incorrecta"}; se esperaba ${expected}. El reloj continúa.`;
  }
  if (result.chord?.result === "tooWide") {
    return `◇ ${noteName(result.midiNumber)} correcta; acorde demasiado separado: ${String(Math.round(result.chord.spreadMs))} ms (máximo ${String(Math.round(result.chord.toleranceMs))} ms).`;
  }
  const offset = Math.round(Math.abs(result.timingOffsetMs ?? 0));
  if (result.timingResult === "early") {
    return `↤ ${noteName(result.midiNumber)} correcta, pero anticipada ${String(offset)} ms.`;
  }
  if (result.timingResult === "late") {
    return `↦ ${noteName(result.midiNumber)} correcta, pero tarde ${String(offset)} ms.`;
  }
  return `✓ ${noteName(result.midiNumber)} correcta y a tiempo.`;
}

function feedbackKind(feedback: RhythmLiveFeedback | null): string {
  if (feedback === null) return "idle";
  if (feedback.kind === "missed") return "missed";
  if (feedback.kind === "duration") return feedback.result.durationResult ?? "idle";
  if (feedback.result.chord?.result === "tooWide") return "chord-wide";
  return feedback.result.pitchResult === "correct"
    ? (feedback.result.timingResult ?? "correct")
    : "incorrect";
}

function phaseLabel(snapshot: RhythmPracticeSnapshot): string {
  if (snapshot.status === "count-in") {
    return `Cuenta de entrada · ${String(snapshot.countInRemaining)}`;
  }
  if (snapshot.status === "running") {
    return `Compás ${snapshot.displayMeasureNumber ?? "—"} · pulso ${String(Math.floor(snapshot.beatInMeasure))}`;
  }
  if (snapshot.status === "paused") {
    return snapshot.autoPausedByDisconnect
      ? "Pausa automática · piano desconectado"
      : "Práctica pausada";
  }
  if (snapshot.status === "completed") return "Sesión completada";
  return "Preparado";
}

export function RhythmPracticeStatus({
  controller, expectedNoteLabels, compact = false,
}: {
  readonly controller: RhythmPracticeController;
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
  const active = snapshot.status === "running" || snapshot.status === "count-in";

  return (
    <section
      className={`${styles.panel} ${compact ? styles.compact : ""}`}
      aria-labelledby="rhythm-mode-title"
      data-testid="rhythm-practice-status"
      data-transport-state={snapshot.status}
      data-count-in-remaining={snapshot.countInRemaining}
      data-musical-beat={snapshot.scoreBeat.toFixed(3)}
      data-measure={snapshot.measureIndex}
      data-metronome-beat={snapshot.metronomeBeat ?? ""}
      data-metronome-accent={String(snapshot.metronomeAccent)}
      data-metronome-tick-count={snapshot.metronomeTickCount}
    >
      <div className={styles.heading}>
        <div>
          <p className="eyebrow">Altura · momento · duración</p>
          <h2 id="rhythm-mode-title">Modo: Ritmo</h2>
        </div>
        <span className={styles.mode} data-testid="rhythm-phase">
          {phaseLabel(snapshot)}
        </span>
      </div>

      <div className={styles.transport} aria-label="Posición del reloj musical">
        <span>Original <strong>{snapshot.originalBpm ?? "—"} BPM</strong></span>
        <span>Efectivo <strong>{snapshot.effectiveBpm ?? "—"} BPM</strong></span>
        <span>Compás <strong>{snapshot.displayMeasureNumber ?? "—"}</strong></span>
        <span>Pulso <strong>{Math.max(1, Math.floor(snapshot.beatInMeasure))}</strong></span>
      </div>

      {snapshot.preferences.metronomeEnabled && snapshot.metronomeReady === false ? (
        <p
          className={styles.metronomeWarning}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="rhythm-metronome-warning"
        >
          ⚠ El metrónomo no pudo iniciar el audio. La práctica continúa sin clic.
        </p>
      ) : null}

      <p
        className={styles.feedback}
        data-testid="rhythm-feedback"
        data-feedback={feedbackKind(snapshot.lastFeedback)}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {feedbackText(snapshot.lastFeedback, snapshot, noteName)}
      </p>

      <div className={styles.controls} hidden={compact} aria-label="Transporte de Ritmo">
        {snapshot.status === "idle" ? (
          <button
            type="button"
            disabled={!snapshot.canStart}
            onClick={() => void controller.startExercise()}
          >
            ▶ Iniciar ritmo
          </button>
        ) : null}
        {snapshot.status === "completed" ? (
          <button type="button" onClick={() => void controller.restartExercise()}>
            ▶ Practicar de nuevo
          </button>
        ) : null}
        {active ? (
          <button type="button" onClick={() => controller.pause()}>
            Ⅱ Pausar
          </button>
        ) : null}
        {snapshot.status === "paused" ? (
          <button
            type="button"
            disabled={!snapshot.midiConnected}
            onClick={() => controller.resume()}
          >
            ▶ Reanudar
          </button>
        ) : null}
        {snapshot.status !== "idle" && snapshot.status !== "completed" ? (
          <button type="button" onClick={() => void controller.restartExercise()}>
            ↺ Reiniciar
          </button>
        ) : null}
        {snapshot.status !== "idle" ? (
          <button type="button" onClick={() => controller.stopExercise()}>
            ■ Detener
          </button>
        ) : null}
      </div>

      <details className={styles.results} hidden={!snapshot.completed}><summary>Ver resultados de esta pasada</summary>
      <dl className={`${styles.metrics} ${styles.rhythmMetrics}`} aria-label="Puntuación separada de esta sesión">
        <div>
          <dt>Notas</dt>
          <dd data-testid="rhythm-note-score">{percentage(counters.noteAccuracy)}</dd>
        </div>
        <div>
          <dt>Ritmo</dt>
          <dd data-testid="rhythm-timing-score">{percentage(counters.rhythmScore)}</dd>
        </div>
        <div>
          <dt>Duración</dt>
          <dd data-testid="rhythm-duration-score">{percentage(counters.durationScore)}</dd>
        </div>
        <div>
          <dt>A tiempo</dt>
          <dd>{String(counters.onTime)}</dd>
        </div>
        <div>
          <dt>Anticipadas / tarde</dt>
          <dd>{String(counters.early)} / {String(counters.late)}</dd>
        </div>
        <div>
          <dt>Omitidas</dt>
          <dd data-testid="rhythm-missed-notes">{String(counters.missedNotes)}</dd>
        </div>
      </dl>

      {snapshot.completed ? (
        <div
          className={styles.sessionSummary}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="rhythm-session-summary"
        >
          <p>
            Sesión terminada · {String(counters.correctPitch)} notas correctas de {String(counters.expectedNotes)} · {String(counters.durationOk)} duraciones correctas.
          </p>
          <dl aria-label="Contadores finales de la sesión">
            <div>
              <dt>Correctas</dt>
              <dd>{String(counters.correctPitch)}</dd>
            </div>
            <div>
              <dt>Incorrectas</dt>
              <dd>{String(counters.incorrectPitch)}</dd>
            </div>
            <div>
              <dt>Omitidas</dt>
              <dd>{String(counters.missedNotes)}</dd>
            </div>
            <div>
              <dt>Extras</dt>
              <dd>{String(counters.extraNotes)}</dd>
            </div>
            <div>
              <dt>Anticipadas</dt>
              <dd>{String(counters.early)}</dd>
            </div>
            <div>
              <dt>Tardías</dt>
              <dd>{String(counters.late)}</dd>
            </div>
          </dl>
        </div>
      ) : null}
      </details>
    </section>
  );
}
