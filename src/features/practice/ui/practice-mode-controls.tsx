"use client";

import { useId, useSyncExternalStore } from "react";
import type { PracticeRuntimeController } from "@/features/practice/application/practice-runtime-controller";
import type { RhythmPracticeController } from "@/features/practice/application/rhythm-practice-controller";
import { RHYTHM_PRESETS } from "@/features/practice/domain/rhythm-policy";
import styles from "./practice-mode-controls.module.css";

const SPEED_PRESETS = [25, 50, 75, 100] as const;

function bpm(value: number | null): string {
  return value === null
    ? "—"
    : new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 }).format(value);
}

export function PracticeModeControls({
  runtime,
  rhythm,
  onModeChange,preparationInSeconds=false,
}: {
  readonly preparationInSeconds?:boolean;
  readonly runtime: PracticeRuntimeController;
  readonly rhythm: RhythmPracticeController;
  readonly onModeChange?: (mode: "learning" | "rhythm") => void;
}) {
  const modeName = useId();
  const runtimeSnapshot = useSyncExternalStore(
    runtime.subscribe,
    runtime.getSnapshot,
    runtime.getServerSnapshot,
  );
  const rhythmSnapshot = useSyncExternalStore(
    rhythm.subscribe,
    rhythm.getSnapshot,
    rhythm.getServerSnapshot,
  );
  const preferences = runtimeSnapshot.preferences;
  const transportLocked =
    rhythmSnapshot.status === "count-in" || rhythmSnapshot.status === "running";
  const timelineSettingsLocked =
    transportLocked ||
    (rhythmSnapshot.status === "paused" &&
      rhythmSnapshot.counters.durationPending > 0);

  return (
    <section className={styles.root} aria-label="Modo y ajustes de práctica">
      <fieldset className={styles.modeSelector}>
        <legend>Modo de práctica</legend>
        <label>
          <input
            type="radio"
            name={modeName}
            value="learning"
            checked={runtimeSnapshot.mode === "learning"}
            onChange={() => onModeChange ? onModeChange("learning") : runtime.setMode("learning")}
          />
          <span>Aprendizaje</span>
          <small>Espera sin penalizar el tiempo</small>
        </label>
        <label>
          <input
            type="radio"
            name={modeName}
            value="rhythm"
            checked={runtimeSnapshot.mode === "rhythm"}
            onChange={() => onModeChange ? onModeChange("rhythm") : runtime.setMode("rhythm")}
          />
          <span>Ritmo</span>
          <small>Evalúa nota, momento y duración</small>
        </label>
      </fieldset>

      {runtimeSnapshot.mode === "rhythm" ? (
        <div className={styles.rhythmControls} data-testid="rhythm-settings">
          <div className={styles.tempoSummary} aria-label="Tempo de práctica">
            <span>Tempo original <strong>{bpm(rhythmSnapshot.originalBpm)} BPM</strong></span>
            <span>Tempo efectivo <strong>{bpm(rhythmSnapshot.effectiveBpm)} BPM</strong></span>
          </div>

          <div className={styles.speedControl}>
            <span className={styles.controlLabel}>Velocidad</span>
            <div className={styles.speedPresets} aria-label="Velocidades rápidas">
              {SPEED_PRESETS.map((speed) => (
                <button
                  key={speed}
                  type="button"
                  aria-pressed={preferences.speedPercent === speed}
                  disabled={timelineSettingsLocked}
                  onClick={() => runtime.setSpeedPercent(speed)}
                >
                  {speed}%
                </button>
              ))}
            </div>
            <label className={styles.sliderLabel}>
              <span>Velocidad de práctica: <strong>{preferences.speedPercent}%</strong></span>
              <input
                type="range"
                min="25"
                max="150"
                step="1"
                value={preferences.speedPercent}
                disabled={timelineSettingsLocked}
                aria-label="Velocidad de práctica"
                onChange={(event) =>
                  runtime.setSpeedPercent(Number(event.currentTarget.value))
                }
              />
            </label>
          </div>

          <div className={styles.optionGrid}>
            <label className={styles.switchLabel}>
              <input
                type="checkbox"
                checked={preferences.metronomeEnabled}
                onChange={(event) =>
                  void runtime.setMetronomeEnabled(event.currentTarget.checked)
                }
              />
              <span>Metrónomo</span>
            </label>
            <label className={styles.sliderLabel}>
              <span>Volumen: {Math.round(preferences.metronomeVolume * 100)}%</span>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={Math.round(preferences.metronomeVolume * 100)}
                disabled={!preferences.metronomeEnabled}
                aria-label="Volumen del metrónomo"
                onChange={(event) =>
                  runtime.setMetronomeVolume(
                    Number(event.currentTarget.value) / 100,
                  )
                }
              />
            </label>
            <label className={styles.switchLabel} hidden={preparationInSeconds}>
              <input
                type="checkbox"
                checked={preferences.countInEnabled}
                disabled={timelineSettingsLocked}
                onChange={(event) =>
                  runtime.setCountInEnabled(event.currentTarget.checked)
                }
              />
              <span>Cuenta de entrada · 1 compás</span>
            </label>
            <label className={styles.selectLabel}>
              <span>Tolerancia</span>
              <select
                aria-label="Tolerancia rítmica"
                value={preferences.timingPreset}
                disabled={timelineSettingsLocked}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (
                    value === "beginner" ||
                    value === "normal" ||
                    value === "strict"
                  ) {
                    runtime.setTimingPreset(value);
                  }
                }}
              >
                {Object.values(RHYTHM_PRESETS).map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label} · ±{preset.timingToleranceMs} ms
                  </option>
                ))}
              </select>
            </label>
          </div>
          {transportLocked ? (
            <p className={styles.lockHint}>Pausa o reinicia para cambiar velocidad, cuenta o tolerancia.</p>
          ) : timelineSettingsLocked ? (
            <p className={styles.lockHint}>Suelta las teclas y el pedal para cambiar estos ajustes durante la pausa.</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
