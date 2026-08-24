"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertIcon, InfoIcon, NoteIcon } from "@/components/icons";
import { IndexedDbScorePreferencesRepository } from "@/features/score/application/score-preferences";
import {
  BUILT_IN_SCORES,
} from "@/features/score/application/built-in-scores";
import {
  ScoreSession,
  type ScoreSessionSnapshot,
} from "@/features/score/application/score-session";
import { VirtualKeyboard } from "@/features/keyboard/ui/virtual-keyboard";
import type { MidiController } from "@/features/midi/application/midi-controller";
import {
  parseMusicXml,
  validateMusicXmlFile,
} from "@/features/score/infrastructure";
import { OsmdScoreView } from "./osmd-score-view";
import styles from "./score-practice-workspace.module.css";

export interface ScorePracticeWorkspaceProps {
  readonly midiController: MidiController;
  readonly session?: ScoreSession;
}

const EMPTY_EXPECTED_NOTES: readonly number[] = Object.freeze([]);

function createProductionSession(): ScoreSession {
  return new ScoreSession({
    preferences: new IndexedDbScorePreferencesRepository(),
    parse: (xml, sourceName) => parseMusicXml(xml, { sourceName }),
    readFile: validateMusicXmlFile,
  });
}

function currentPositionLabel(snapshot: ScoreSessionSnapshot): string {
  const event = snapshot.expectedEvent;
  if (event !== null) {
    return `Compás ${event.displayMeasureNumber} · pulso ${String(event.beat)} · evento ${String((snapshot.position?.eventIndex ?? 0) + 1)} de ${String(snapshot.visibleTimeline.length)}`;
  }
  const measure = snapshot.document?.score.measures[snapshot.position?.measureIndex ?? -1];
  return measure === undefined
    ? "Sin posición musical"
    : `Compás ${measure.displayNumber} · sin ataque esperado`;
}

function BuiltInAndImportControls({
  snapshot,
  session,
}: {
  readonly snapshot: ScoreSessionSnapshot;
  readonly session: ScoreSession;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const imported = snapshot.document !== null && snapshot.selectedBuiltInId === null;

  return (
    <div className={styles.sourceControls}>
      <label>
        <span>Partitura</span>
        <select
          aria-label="Ejercicio MusicXML"
          value={snapshot.selectedBuiltInId ?? (imported ? "imported" : "")}
          disabled={snapshot.status === "loading"}
          onChange={(event) => {
            if (event.currentTarget.value !== "imported") {
              void session.loadBuiltIn(event.currentTarget.value);
            }
          }}
        >
          {snapshot.selectedBuiltInId === null && !imported ? (
            <option value="">Elige una partitura</option>
          ) : null}
          {BUILT_IN_SCORES.map((score) => (
            <option key={score.id} value={score.id}>
              {score.title}
            </option>
          ))}
          {imported ? (
            <option value="imported">Importada · {snapshot.document?.sourceName}</option>
          ) : null}
        </select>
      </label>

      <input
        ref={inputRef}
        className={styles.fileInput}
        type="file"
        accept=".musicxml,.xml,application/vnd.recordare.musicxml+xml,application/xml,text/xml"
        aria-label="Archivo MusicXML"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file !== undefined) {
            void session.importFile(file);
          }
          event.currentTarget.value = "";
        }}
      />
      <button
        className={styles.importButton}
        type="button"
        onClick={() => inputRef.current?.click()}
      >
        Importar partitura
      </button>
    </div>
  );
}

function SegmentedControls({
  snapshot,
  session,
}: {
  readonly snapshot: ScoreSessionSnapshot;
  readonly session: ScoreSession;
}) {
  const viewName = useId();
  const handName = useId();
  return (
    <div className={styles.segmentedGroups}>
      <fieldset className={styles.segmented}>
        <legend>Vista</legend>
        <label>
          <input
            type="radio"
            name={viewName}
            value="score"
            checked={snapshot.preferences.viewMode === "score"}
            onChange={() => session.setViewMode("score")}
          />
          Pentagrama
        </label>
        <label>
          <input
            type="radio"
            name={viewName}
            value="score-keyboard"
            checked={snapshot.preferences.viewMode === "score-keyboard"}
            onChange={() => session.setViewMode("score-keyboard")}
          />
          Pentagrama + teclado
        </label>
      </fieldset>

      <fieldset className={styles.segmented}>
        <legend>Foco de manos</legend>
        {(
          [
            ["right", "Derecha"],
            ["left", "Izquierda"],
            ["both", "Ambas"],
          ] as const
        ).map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name={handName}
              value={value}
              checked={snapshot.preferences.handFocus === value}
              onChange={() => session.setHandFocus(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <label className={styles.zoomControl}>
        <span>Zoom</span>
        <select
          aria-label="Zoom del pentagrama"
          value={snapshot.preferences.zoom}
          onChange={(event) => {
            const zoom = Number(event.currentTarget.value);
            if (zoom === 80 || zoom === 100 || zoom === 120 || zoom === 140) {
              session.setZoom(zoom);
            }
          }}
        >
          {[80, 100, 120, 140].map((zoom) => (
            <option key={zoom} value={zoom}>
              {zoom}%
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function ScoreNavigation({
  snapshot,
  session,
}: {
  readonly snapshot: ScoreSessionSnapshot;
  readonly session: ScoreSession;
}) {
  const score = snapshot.document?.score ?? null;
  const position = snapshot.position;
  const eventIndex = position?.eventIndex ?? -1;
  const currentMeasure = position?.measureIndex ?? 0;
  const hasTimeline = snapshot.visibleTimeline.length > 0;

  return (
    <nav className={styles.navigation} aria-label="Navegación por la partitura">
      <div className={styles.navigationButtons}>
        <button
          type="button"
          onClick={() => session.previousMeasure()}
          disabled={score === null || currentMeasure <= 0}
          aria-label="Compás anterior"
          title="Compás anterior"
        >
          <span aria-hidden="true">|◀</span>
          <span>Compás</span>
        </button>
        <button
          type="button"
          onClick={() => session.previous()}
          disabled={!hasTimeline || eventIndex <= 0}
          aria-label="Nota o acorde anterior"
          title="Nota o acorde anterior"
        >
          <span aria-hidden="true">◀</span>
          <span>Anterior</span>
        </button>
        <button
          className={styles.playButton}
          type="button"
          onClick={() => session.togglePlayback()}
          disabled={!hasTimeline}
          aria-label={snapshot.isPlaying ? "Pausar navegación" : "Reproducir navegación"}
          aria-pressed={snapshot.isPlaying}
          title={snapshot.isPlaying ? "Pausar navegación" : "Reproducir navegación"}
        >
          <span aria-hidden="true">{snapshot.isPlaying ? "Ⅱ" : "▶"}</span>
          <span>{snapshot.isPlaying ? "Pausar" : "Recorrer"}</span>
        </button>
        <button
          type="button"
          onClick={() => session.next()}
          disabled={!hasTimeline || eventIndex >= snapshot.visibleTimeline.length - 1}
          aria-label="Siguiente nota o acorde"
          title="Siguiente nota o acorde"
        >
          <span aria-hidden="true">▶</span>
          <span>Siguiente</span>
        </button>
        <button
          type="button"
          onClick={() => session.nextMeasure()}
          disabled={score === null || currentMeasure >= score.measures.length - 1}
          aria-label="Compás siguiente"
          title="Compás siguiente"
        >
          <span aria-hidden="true">▶|</span>
          <span>Compás</span>
        </button>
      </div>

      <div className={styles.positionControls}>
        <p data-testid="score-position">{currentPositionLabel(snapshot)}</p>
        {score !== null ? (
          <label>
            <span>Ir al compás</span>
            <select
              aria-label="Ir al compás"
              value={currentMeasure}
              onChange={(event) => session.goToMeasure(Number(event.currentTarget.value))}
            >
              {score.measures.map((measure) => (
                <option key={measure.id} value={measure.index}>
                  {measure.displayNumber}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </nav>
  );
}

export function ScorePracticeWorkspace({
  midiController,
  session: injectedSession,
}: ScorePracticeWorkspaceProps) {
  const [ownedSession] = useState(createProductionSession);
  const session = injectedSession ?? ownedSession;
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getServerSnapshot,
  );

  useEffect(() => {
    void session.initialize();
    return () => session.dispose();
  }, [session]);

  const expectedMidiNumbers =
    snapshot.expectedEvent?.midiNumbers ?? EMPTY_EXPECTED_NOTES;
  const score = snapshot.document?.score ?? null;
  const warningKey = useMemo(
    () => score?.warnings.map((warning) => warning.code).join("|") ?? "",
    [score],
  );

  return (
    <section className={styles.workspace} aria-labelledby="score-practice-title">
      <header className={styles.header}>
        <div>
          <p className="eyebrow">Fase 3 · Pentagrama interactivo</p>
          <h1 id="score-practice-title">
            {score?.title ?? "Prepara tu partitura"}
          </h1>
          <p>
            Navega por notas, acordes y compases. El NUX sigue reflejándose en el teclado sin evaluar ni avanzar la partitura.
          </p>
        </div>
        <span className={styles.phaseBadge}>
          <NoteIcon /> MusicXML · modelo propio
        </span>
      </header>

      <div className={styles.toolbar} aria-label="Controles de práctica">
        <BuiltInAndImportControls snapshot={snapshot} session={session} />
        <SegmentedControls snapshot={snapshot} session={session} />
      </div>

      {snapshot.storageWarning !== null ? (
        <p className={styles.storageWarning} role="status">
          <InfoIcon /> {snapshot.storageWarning}
        </p>
      ) : null}

      {snapshot.importError !== null ? (
        <div
          className={styles.importError}
          role={snapshot.importError.kind === "import" ? "alert" : "status"}
          data-score-error-kind={snapshot.importError.kind}
        >
          <AlertIcon />
          <div>
            <strong>{snapshot.importError.message}</strong>
            <span>La partitura anterior se mantiene sin cambios.</span>
            <details>
              <summary>Detalle técnico</summary>
              <code>{snapshot.importError.code}: {snapshot.importError.detail}</code>
            </details>
          </div>
        </div>
      ) : null}

      {snapshot.status === "loading" ? (
        <p className={styles.loading} role="status" aria-live="polite">
          Preparando MusicXML y modelo musical…
        </p>
      ) : null}

      {snapshot.document !== null ? (
        <>
          <OsmdScoreView
            score={snapshot.document.score}
            musicXml={snapshot.document.xml}
            expectedEvent={snapshot.expectedEvent}
            zoomPercent={snapshot.preferences.zoom}
            hand={snapshot.preferences.handFocus}
          />
          <ScoreNavigation snapshot={snapshot} session={session} />

          {warningKey.length > 0 ? (
            <details className={styles.parserWarnings}>
              <summary>
                {String(score?.warnings.length ?? 0)} advertencias del subset MusicXML
              </summary>
              <ul>
                {score?.warnings.map((warning, index) => (
                  <li key={`${warning.code}-${String(index)}`}>
                    <code>{warning.code}</code> · {warning.message}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : snapshot.status !== "loading" ? (
        <div className={styles.emptyScore}>
          <NoteIcon />
          <strong>Aún no hay una partitura disponible.</strong>
          <span>Elige un ejercicio incluido o importa un archivo .musicxml/.xml.</span>
        </div>
      ) : null}

      {snapshot.preferences.viewMode === "score-keyboard" ? (
        <VirtualKeyboard
          controller={midiController}
          expectedMidiNumbers={expectedMidiNumbers}
        />
      ) : null}
    </section>
  );
}
