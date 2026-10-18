"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AlertIcon, InfoIcon, NoteIcon } from "@/components/icons";
import { IndexedDbScorePreferencesRepository } from "@/features/score/application/score-preferences";
import {
  BUILT_IN_SCORES,
} from "@/features/score/application/built-in-scores";
import {
  ScoreSession,
  isScorePreparing,
  type ScoreSessionSnapshot,
} from "@/features/score/application/score-session";
import { VirtualKeyboard } from "@/features/keyboard/ui/virtual-keyboard";
import { VirtualKeyboardStore } from "@/features/keyboard/application/virtual-keyboard-store";
import type { MidiController } from "@/features/midi/application/midi-controller";
import { PracticeController } from "@/features/practice/application";
import {
  DEFAULT_PRACTICE_PREFERENCES,
  IndexedDbPracticePreferencesRepository,
  type PracticePreferencesRepository,
} from "@/features/practice/application/practice-preferences";
import { PracticeRuntimeController } from "@/features/practice/application/practice-runtime-controller";
import { RhythmPracticeController } from "@/features/practice/application/rhythm-practice-controller";
import type { Metronome } from "@/features/practice/infrastructure/web-audio-metronome";
import { WebAudioMetronome } from "@/features/practice/infrastructure/web-audio-metronome";
import { PracticeModeControls } from "@/features/practice/ui/practice-mode-controls";
import { PracticeStatus } from "@/features/practice/ui";
import { RhythmPracticeStatus } from "@/features/practice/ui/rhythm-practice-status";
import {
  parseMusicXml,
  validateMusicXmlFile,
} from "@/features/score/infrastructure";
import type { ScoreRendererStatus } from "@/features/score/infrastructure/score-renderer";
import { OsmdScoreView } from "./osmd-score-view";
import styles from "./score-practice-workspace.module.css";

export interface ScorePracticeWorkspaceProps {
  readonly midiController: MidiController;
  readonly session?: ScoreSession;
  readonly practicePreferencesRepository?: PracticePreferencesRepository;
  readonly metronome?: Metronome;
}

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
  const selectedValue =
    snapshot.requestedBuiltInId ??
    snapshot.selectedBuiltInId ??
    (imported ? "imported" : "");

  return (
    <div className={styles.sourceControls}>
      <label>
        <span>Partitura</span>
        <select
          aria-label="Ejercicio MusicXML"
          value={selectedValue}
          onChange={(event) => {
            if (event.currentTarget.value !== "imported") {
              void session.loadBuiltIn(event.currentTarget.value);
            }
          }}
        >
          {selectedValue === "" ? (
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

function preparationLabel(snapshot: ScoreSessionSnapshot): string {
  switch (snapshot.status) {
    case "fetching":
      return "Descargando la partitura MusicXML…";
    case "validating":
      return "Validando la partitura MusicXML…";
    case "parsing":
      return "Interpretando el modelo musical…";
    case "preparing":
      return "Preparando notas y acordes esperados…";
    default:
      return "Preparando la partitura…";
  }
}

export function ScorePracticeWorkspace({
  midiController,
  session: injectedSession,
  practicePreferencesRepository,
  metronome: injectedMetronome,
}: ScorePracticeWorkspaceProps) {
  const [ownedSession] = useState(createProductionSession);
  const session = injectedSession ?? ownedSession;
  const practiceRuntime = useMemo(() => {
    const keyboardStore = new VirtualKeyboardStore(midiController);
    const learningController = new PracticeController({
      midiController,
      scoreSession: session,
      keyboard: keyboardStore,
    });
    const ownedMetronome =
      injectedMetronome === undefined ? new WebAudioMetronome() : null;
    const metronome: Metronome = injectedMetronome ?? ownedMetronome!;
    const rhythmController = new RhythmPracticeController({
      midiController,
      scoreSession: session,
      keyboard: keyboardStore,
      metronome,
      preferences: {
        ...DEFAULT_PRACTICE_PREFERENCES,
        mode: "rhythm",
      },
    });
    const runtimeController = new PracticeRuntimeController({
      learning: learningController,
      rhythm: rhythmController,
      scoreSession: session,
      preferences:
        practicePreferencesRepository ??
        new IndexedDbPracticePreferencesRepository(),
    });
    return {
      keyboardStore,
      learningController,
      rhythmController,
      runtimeController,
      ownedMetronome,
    };
  }, [
    injectedMetronome,
    midiController,
    practicePreferencesRepository,
    session,
  ]);
  const [rendererStatus, setRendererStatus] = useState<
    ScoreRendererStatus | "idle"
  >("idle");
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getServerSnapshot,
  );
  const runtimeSnapshot = useSyncExternalStore(
    practiceRuntime.runtimeController.subscribe,
    practiceRuntime.runtimeController.getSnapshot,
    practiceRuntime.runtimeController.getServerSnapshot,
  );
  const rhythmFeedbackSource = useMemo(
    () => ({
      subscribe: practiceRuntime.rhythmController.subscribeFeedback,
      getSnapshot: practiceRuntime.rhythmController.getFeedbackSnapshot,
      getServerSnapshot:
        practiceRuntime.rhythmController.getServerFeedbackSnapshot,
    }),
    [practiceRuntime.rhythmController],
  );

  useEffect(() => {
    void session.start();
    practiceRuntime.keyboardStore.start();
    void practiceRuntime.runtimeController.start();
    return () => {
      practiceRuntime.runtimeController.stop();
      practiceRuntime.keyboardStore.stop();
      session.stop();
      void practiceRuntime.ownedMetronome?.release();
    };
  }, [practiceRuntime, session]);

  const handleRendererStatus = useCallback((status: ScoreRendererStatus) => {
    setRendererStatus(status);
    practiceRuntime.runtimeController.setRendererReady(status === "ready");
  }, [practiceRuntime]);

  const score = snapshot.document?.score ?? null;
  const warningKey = useMemo(
    () => score?.warnings.map((warning) => warning.code).join("|") ?? "",
    [score],
  );
  const observableRendererStatus =
    snapshot.document === null ? "idle" : rendererStatus;
  const selectedScoreDiagnostic =
    snapshot.requestedBuiltInId ??
    snapshot.selectedBuiltInId ??
    (snapshot.document === null ? "ninguna" : snapshot.document.sourceName);

  return (
    <section
      className={styles.workspace}
      aria-labelledby="score-practice-title"
      data-score-session-state={snapshot.status}
      data-score-selection={selectedScoreDiagnostic}
    >
      <header className={styles.header}>
        <div>
          <p className="eyebrow">Fase 5 · Práctica musical</p>
          <h1 id="score-practice-title">
            {score?.title ?? "Prepara tu partitura"}
          </h1>
          <p>
            {runtimeSnapshot.mode === "learning"
              ? "Aprende sin prisa: la partitura espera cada nota correcta antes de avanzar."
              : "Practica con reloj musical: altura, momento y duración se evalúan por separado."}
          </p>
        </div>
        <span className={styles.phaseBadge}>
          <NoteIcon /> {runtimeSnapshot.mode === "learning" ? "Aprendizaje" : "Ritmo"} · MusicXML
        </span>
      </header>

      <div className={styles.toolbar} aria-label="Controles de práctica">
        <BuiltInAndImportControls snapshot={snapshot} session={session} />
        <SegmentedControls snapshot={snapshot} session={session} />
        <PracticeModeControls
          runtime={practiceRuntime.runtimeController}
          rhythm={practiceRuntime.rhythmController}
        />
      </div>

      {snapshot.storageWarning !== null ? (
        <p className={styles.storageWarning} role="status">
          <InfoIcon /> {snapshot.storageWarning}
        </p>
      ) : null}

      {runtimeSnapshot.storageWarning !== null ? (
        <p className={styles.storageWarning} role="status">
          <InfoIcon /> {runtimeSnapshot.storageWarning}
        </p>
      ) : null}

      {snapshot.importError !== null ? (
        <div
          className={styles.importError}
          role="alert"
          data-score-error-kind={snapshot.importError.kind}
        >
          <AlertIcon />
          <div>
            <strong>{snapshot.importError.message}</strong>
            {snapshot.document !== null ? (
              <span>La partitura anterior se mantiene sin cambios.</span>
            ) : null}
            <details>
              <summary>Detalle técnico</summary>
              <code>{snapshot.importError.code}: {snapshot.importError.detail}</code>
            </details>
            {snapshot.retryAvailable ? (
              <button type="button" onClick={() => void session.retry()}>
                Reintentar
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {isScorePreparing(snapshot.status) ? (
        <p className={styles.loading} role="status" aria-live="polite">
          {preparationLabel(snapshot)}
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
            onStatusChange={handleRendererStatus}
            feedbackSource={
              runtimeSnapshot.mode === "learning"
                ? practiceRuntime.learningController
                : rhythmFeedbackSource
            }
          />
          {runtimeSnapshot.mode === "learning" ? (
            <PracticeStatus controller={practiceRuntime.learningController} />
          ) : (
            <RhythmPracticeStatus
              controller={practiceRuntime.rhythmController}
            />
          )}
          {observableRendererStatus === "error" ||
          runtimeSnapshot.mode === "rhythm" ? null : (
            <ScoreNavigation snapshot={snapshot} session={session} />
          )}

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
      ) : !isScorePreparing(snapshot.status) ? (
        <div className={styles.emptyScore}>
          <NoteIcon />
          <strong>Selecciona una partitura para comenzar.</strong>
          <span>Elige un ejercicio incluido o importa un archivo .musicxml/.xml.</span>
        </div>
      ) : null}

      {process.env.NODE_ENV === "development" ? (
        <details className={styles.diagnostics}>
          <summary>Diagnóstico de partitura</summary>
          <dl>
            <div>
              <dt>Score state</dt>
              <dd>{snapshot.status}</dd>
            </div>
            <div>
              <dt>Score</dt>
              <dd>{selectedScoreDiagnostic}</dd>
            </div>
            <div>
              <dt>Parser</dt>
              <dd>{snapshot.document === null ? "pending" : "complete"}</dd>
            </div>
            <div>
              <dt>Events</dt>
              <dd>{String(snapshot.document?.timeline.length ?? 0)}</dd>
            </div>
            <div>
              <dt>Renderer</dt>
              <dd>{observableRendererStatus}</dd>
            </div>
            <div>
              <dt>Practice</dt>
              <dd>{runtimeSnapshot.mode}</dd>
            </div>
          </dl>
        </details>
      ) : null}

      {snapshot.preferences.viewMode === "score-keyboard" ? (
        <VirtualKeyboard
          controller={midiController}
          store={practiceRuntime.keyboardStore}
        />
      ) : null}
    </section>
  );
}
