"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  useRef,
  type ReactNode,
  useSyncExternalStore,
} from "react";
import { AlertIcon, NoteIcon } from "@/components/icons";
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
} from "@/features/score/infrastructure";
import type { ScoreRendererStatus } from "@/features/score/infrastructure/score-renderer";
import { OsmdScoreView } from "./osmd-score-view";
import styles from "./score-practice-workspace.module.css";
import { readScoreFile } from "@/features/score/infrastructure/score-file-reader";
import { ScoreFileDropzone } from "./score-file-dropzone";
import { LearningHub } from "@/features/learning/ui/learning-hub";
import { LEARNING_SONGS } from "@/features/learning/domain/learning-songs";
import { readLearningState, saveCheckpoint, saveImportedScore, PERSONAL_TARGET_ID, type ImportedScore, type LearningCheckpoint } from "@/features/learning/application/learning-storage";
import { SongLibrary } from "@/features/transcription/infrastructure/library";
import { ScoreSynthesizer } from "@/features/transcription/infrastructure/playback";
import { scoreToPreview } from "@/features/learning/application/score-preview";
import { PersonalSessionControl } from "@/core/security/personal-session-control";
import { CascadeView } from "@/features/cascade/ui/cascade-view";
import { KeyboardGeometryStore } from "@/features/cascade/application/keyboard-geometry-store";
import { useNotationPreferences, notationPreferencesStore } from "@/features/notation/application/notation-preferences";
import { formatInstructionNotes } from "@/features/notation/domain/note-names";
import { AudioStudio } from "@/features/transcription/ui/audio-studio";

export interface ScorePracticeWorkspaceProps {
  readonly midiController: MidiController;
  readonly area?: "learn" | "library" | "create" | "settings" | "practice";
  readonly onAreaChange?: (area: "learn" | "library" | "create" | "settings" | "practice") => void;
  readonly settingsPanel?: ReactNode;
  readonly session?: ScoreSession;
  readonly practicePreferencesRepository?: PracticePreferencesRepository;
  readonly metronome?: Metronome;
}

function createProductionSession(): ScoreSession {
  return new ScoreSession({
    preferences: new IndexedDbScorePreferencesRepository(),
    parse: (xml, sourceName) => parseMusicXml(xml, { sourceName }),
    readFile: readScoreFile,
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
  session, onImported,
}: {
  readonly snapshot: ScoreSessionSnapshot;
  readonly session: ScoreSession;
  readonly onImported?: () => void;
}) {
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

      <ScoreFileDropzone session={session} snapshot={snapshot} {...(onImported ? {onImported} : {})} />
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
  const handName = useId();
  return (
    <div className={styles.segmentedGroups}>
      <fieldset className={styles.segmented}>
        <legend>Foco de manos</legend>
        {(
          [
            ["left", "Izquierda"],
            ["right", "Derecha"],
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
        <span>Tamaño</span>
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
        <p>{currentPositionLabel(snapshot)}</p>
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
      return "Leyendo y comprobando el archivo…";
    case "converting":
      return "Reconociendo las notas y convirtiendo a MusicXML… Puede tardar unos minutos. Puedes elegir otra partitura para cancelar.";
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
  area = "practice", onAreaChange, settingsPanel,
}: ScorePracticeWorkspaceProps) {
  const [ownedSession] = useState(createProductionSession);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [importTarget, setImportTarget] = useState(false);
  const [importedRecord, setImportedRecord] = useState<ImportedScore | null>(null);
  const [notice, setNotice] = useState("");
  const [examplePlaying, setExamplePlaying] = useState(false);
  const [soundMode, setSoundMode] = useState<"example" | "accompaniment">("example");
  const [legacyLibrary] = useState(() => new SongLibrary());
  const [synth] = useState(() => new ScoreSynthesizer());
  const activeDocument = useRef<string | null>(null);
  const pendingListen = useRef(false);
  const operation = useRef(0);
  const [visitId] = useState(() => String(Date.now()) + Math.random().toString(36).slice(2));
  const [importBaseline, setImportBaseline] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [showLegacyLibrary, setShowLegacyLibrary] = useState(true);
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
  const presentation = useNotationPreferences();
  const keyboardGeometry = useMemo(() => new KeyboardGeometryStore(), []);
  const readyDocument = useRef<string | null>(null);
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
    const key = session.getSnapshot().document?.key ?? null;
    if (status === "ready") readyDocument.current = key;
    // Rebuilding a representation must never suspend an already valid musical session.
    practiceRuntime.runtimeController.setRendererReady(key !== null && readyDocument.current === key);
  }, [practiceRuntime, session]);
  useEffect(() => {
    if (presentation.view === "cascade" && snapshot.document) {
      readyDocument.current = snapshot.document.key;
      practiceRuntime.runtimeController.setRendererReady(true);
    }
  }, [presentation.view, snapshot.document, practiceRuntime]);

  const learningState = useSyncExternalStore(practiceRuntime.learningController.subscribe, practiceRuntime.learningController.getSnapshot, practiceRuntime.learningController.getServerSnapshot);
  const rhythmState = useSyncExternalStore(practiceRuntime.rhythmController.subscribe, practiceRuntime.rhythmController.getSnapshot, practiceRuntime.rhythmController.getServerSnapshot);
  const score = snapshot.document?.score ?? null;
  const activeSong = LEARNING_SONGS.find(song => song.id === activeId);
  const notation = useMemo(() => score ? scoreToPreview(score) : null, [score]);
  const songRange = useMemo<readonly [number, number] | undefined>(() => notation?.notes.length ? [Math.min(...notation.notes.map(n => n.midi)), Math.max(...notation.notes.map(n => n.midi))] : undefined, [notation]);
  const noteLabels = useMemo(() => Object.fromEntries((score?.measures[snapshot.expectedEvent?.measureIndex ?? 0]?.events ?? []).filter(n => n.kind === "note" && snapshot.expectedEvent?.noteIds.includes(n.id)).map(n => n.kind === "note" ? [n.midiNumber, n.displayName] : []) ?? []), [score, snapshot.expectedEvent]);
  const stopExample = useCallback(() => { synth.stop(); setExamplePlaying(false); }, [synth]);
  const switchArea = useCallback((next: typeof area) => { stopExample(); practiceRuntime.learningController.setPaused(true); practiceRuntime.rhythmController.pause(); onAreaChange?.(next); }, [stopExample, practiceRuntime, onAreaChange]);
  const audioVisibility = useCallback((visible: boolean) => { if (!visible) onAreaChange?.("practice"); }, [onAreaChange]);

  useEffect(() => {
    if (area !== "practice") { synth.stop(); practiceRuntime.learningController.setPaused(true); practiceRuntime.rhythmController.pause(); }
    return () => { synth.stop(); };
  }, [area, synth, practiceRuntime]);
  useEffect(() => {
    let hand = session.getSnapshot().preferences.handFocus;
    let speed = practiceRuntime.runtimeController.getSnapshot().preferences.speedPercent;
    const sync = () => { const nextHand = session.getSnapshot().preferences.handFocus; const nextSpeed = practiceRuntime.runtimeController.getSnapshot().preferences.speedPercent;
      if (nextHand !== hand || nextSpeed !== speed) { hand = nextHand; speed = nextSpeed; stopExample(); }
    };
    const a = session.subscribe(sync), b = practiceRuntime.runtimeController.subscribe(sync);
    return () => { a(); b(); };
  }, [session, practiceRuntime, stopExample]);
  useEffect(() => { const unsubscribe = synth.subscribePlaying(setExamplePlaying); return () => { unsubscribe(); void synth.release(); }; }, [synth]);

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (document.hidden && area === "practice") {
        stopExample();
        practiceRuntime.learningController.setPaused(true);
        practiceRuntime.rhythmController.pause();
      }
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => document.removeEventListener("visibilitychange", pauseWhenHidden);
  }, [area, practiceRuntime, stopExample]);

  const playExample = useCallback(() => {
    if (!notation) return;
    practiceRuntime.learningController.setPaused(true); practiceRuntime.rhythmController.pause();
    const range = session.getSnapshot().range;
    const measures = session.getSnapshot().document!.score.measures;
    const start = range ? measures.slice(0, range.startMeasure).reduce((sum,m) => sum + m.durationBeats,0) : 0;
    const end = range ? measures.slice(0, range.endMeasure+1).reduce((sum,m) => sum + m.durationBeats,0) : notation.lengthBeats;
    setSoundMode("example"); setExamplePlaying(true);
    void synth.play(notation, session.getSnapshot().preferences.handFocus, start, end, false, beat => { if (beat >= end) setExamplePlaying(false); }, practiceRuntime.runtimeController.getSnapshot().preferences.speedPercent).catch(error => { setExamplePlaying(false); setNotice(String(error)); });
  }, [notation, practiceRuntime, session, synth]);
  function playOtherHand() {
    const state = session.getSnapshot();
    if (!notation || state.preferences.handFocus === "both") { setNotice("Elige izquierda o derecha para escuchar la otra mano."); return; }
    setSoundMode("accompaniment");
    const start = state.expectedEvent?.onsetBeats ?? 0;
    void synth.play(notation, state.preferences.handFocus === "left" ? "right" : "left", start, notation.lengthBeats, false, () => {}, runtimeSnapshot.preferences.speedPercent).catch(error => setNotice(String(error)));
  }
  useEffect(() => { if (pendingListen.current && (rendererStatus === "ready" || presentation.view === "cascade") && notation) { pendingListen.current = false; playExample(); } }, [rendererStatus, presentation.view, notation, playExample]);

  useEffect(() => {
    if (!activeId) return;
    const documentKey = activeDocument.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Map<string, LearningCheckpoint>();
    const save = (checkpoint: LearningCheckpoint) => {
      if (!activeId.startsWith("learning-") && activeId !== PERSONAL_TARGET_ID) void legacyLibrary.get(activeId).then(song => song ? legacyLibrary.progress(activeId, {at:checkpoint.at ?? Date.now(),hand:checkpoint.hand,mode:checkpoint.mode,measure:checkpoint.measure,completedEvents:checkpoint.completedEvents,noteAccuracy:checkpoint.accuracy,rhythmScore:checkpoint.rhythmScore ?? null,durationScore:checkpoint.durationScore ?? null}) : undefined).catch(() => setNotice("No se pudo actualizar el progreso de la biblioteca de audio."));
      void saveCheckpoint(checkpoint).catch(() => setNotice("No se pudo guardar el progreso. La práctica sigue disponible."));
    };
    const flush = () => { clearTimeout(timer); for (const checkpoint of pending.values()) save(checkpoint); pending.clear(); };
    const capture = () => {
      const state = session.getSnapshot();
      if (!state.document || state.document.key !== documentKey || (state.position?.eventIndex ?? -1) < 0) return;
      const learning = practiceRuntime.learningController.getSnapshot();
      const rhythm = practiceRuntime.rhythmController.getSnapshot();
      const runtime = practiceRuntime.runtimeController.getSnapshot();
      const isLearning = runtime.mode === "learning";
      const checkpoint: LearningCheckpoint = {songId:activeId,hand:state.preferences.handFocus,measure:state.position?.measureIndex ?? 0,eventIndex:state.position?.eventIndex ?? 0,
        tempo:(state.document.score.tempo?.bpm ?? 72) * runtime.preferences.speedPercent / 100,speedPercent:runtime.preferences.speedPercent,
        completedEvents:isLearning ? learning.counters.completedEvents : state.visibleTimeline.filter(target => target.midiNumbers.every(midi => rhythm.evaluations.some(e => e.type === "attack" && e.pitchResult === "correct" && e.expectedEventId === target.id && e.midiNumber === midi))).length,
        totalEvents:state.visibleTimeline.length,accuracy:isLearning ? learning.counters.accuracy : rhythm.counters.noteAccuracy,
        errors:isLearning ? learning.counters.incorrectAttempts : rhythm.counters.incorrectPitch + rhythm.counters.extraNotes,...(isLearning ? {} : {omissions:rhythm.counters.missedNotes}),rhythmScore:isLearning ? null : rhythm.counters.rhythmScore,durationScore:isLearning ? null : rhythm.counters.durationScore,mode:runtime.mode,
        runId:visitId + ":" + (isLearning ? learning.runId : rhythm.runId),completed:isLearning ? learning.completed : rhythm.completed,...(state.range ? {range:state.range} : {}),at:Date.now()};
      pending.set(`${checkpoint.hand}:${checkpoint.runId}`,checkpoint);
      clearTimeout(timer); timer = setTimeout(flush,180);
    };
    const unsub = [session.subscribe(capture),practiceRuntime.learningController.subscribe(capture),practiceRuntime.rhythmController.subscribe(capture),practiceRuntime.runtimeController.subscribe(capture)];
    unsub.push(practiceRuntime.learningController.subscribeToCompletedRuns(run => {
      const state = session.getSnapshot();
      if (run.scoreKey !== documentKey) return;
      flush();
      save({songId:activeId,hand:run.hand,measure:state.position?.measureIndex ?? 0,eventIndex:state.position?.eventIndex ?? 0,tempo:(state.document?.score.tempo?.bpm ?? 72) * practiceRuntime.runtimeController.getSnapshot().preferences.speedPercent / 100,speedPercent:practiceRuntime.runtimeController.getSnapshot().preferences.speedPercent,completedEvents:run.counters.completedEvents,totalEvents:run.counters.totalEvents,accuracy:run.counters.accuracy,errors:run.counters.incorrectAttempts,mode:"learning",runId:visitId+":"+run.runId,completed:true,...(run.range ? {range:run.range} : {}),at:Date.now()});
    }));
    window.addEventListener("pagehide",flush);
    capture();
    return () => { flush(); unsub.forEach(fn => fn()); window.removeEventListener("pagehide",flush); };
  }, [activeId, practiceRuntime, session, visitId, legacyLibrary]);

  async function openSong(id: string, options: {hand?: "left"|"right"|"both";startMeasure?:number;endMeasure?:number;speedPercent?:number;listen?:boolean;resume?:boolean} = {}) {
    const generation = ++operation.current;
    stopExample(); if (options.listen) void synth.prepare().catch(error => setNotice(String(error))); setImportedRecord(null); setActiveId(null);
    practiceRuntime.runtimeController.setMode("learning"); practiceRuntime.learningController.setRepeat(false);
    await session.loadBuiltIn(id);
    if (generation !== operation.current || session.getSnapshot().selectedBuiltInId !== id) return;
    const documentKey = session.getSnapshot().document?.key;
    const learningHistory = options.resume ? await readLearningState() : undefined;
    if (generation !== operation.current || session.getSnapshot().document?.key !== documentKey) return;
    const stored = learningHistory?.checkpoints[id];
    const hand = options.hand ?? learningHistory?.last?.hand ?? "both";
    const saved = stored?.[hand];
    session.setHandFocus(hand);
    const range = options.startMeasure !== undefined ? {startMeasure:options.startMeasure,endMeasure:options.endMeasure ?? options.startMeasure} : saved?.range ?? null;
    session.setPracticeRange(range);
    practiceRuntime.runtimeController.setSpeedPercent(options.speedPercent ?? saved?.speedPercent ?? 100);
    if (saved) session.goToExpectedEventIndex(saved.eventIndex);
    activeDocument.current = session.getSnapshot().document!.key;
    setActiveId(id); pendingListen.current = options.listen ?? false;
    practiceRuntime.learningController.setPaused(Boolean(options.listen));
    onAreaChange?.("practice");
  }
  async function openImported(record: ImportedScore) {
    const generation = ++operation.current;
    stopExample(); setActiveId(null);
    await session.importFile(new File([record.xml], `${record.id}.musicxml`, {type:"application/xml"}));
    if (generation !== operation.current || session.getSnapshot().importError) return;
    const documentKey = session.getSnapshot().document?.key;
    const state = await readLearningState();
    if (generation !== operation.current || session.getSnapshot().document?.key !== documentKey) return;
    const last = state.last?.songId === record.id ? state.last : undefined;
    practiceRuntime.runtimeController.setMode("learning");
    session.setHandFocus(last?.hand ?? "both");
    session.setPracticeRange(last?.range ?? null);
    if (last) { session.goToExpectedEventIndex(last.eventIndex); practiceRuntime.runtimeController.setSpeedPercent(last.speedPercent); }
    activeDocument.current = session.getSnapshot().document!.key;
    setActiveId(record.id); setImportedRecord(record); practiceRuntime.learningController.setPaused(record.pendingReview); onAreaChange?.("practice");
  }
  async function keepImported() {
    const document = session.getSnapshot().document;
    if (!document) return;
    try {
      const record = await saveImportedScore({...(importTarget ? {id:PERSONAL_TARGET_ID} : {}),title:importTarget ? "Mia & Sebastian’s Theme — Justin Hurwitz — La La Land" : document.score.title,xml:document.xml,sourceName:document.sourceName,pendingReview:true,provenance:"Archivo aportado por el usuario; revisar procedencia y notas antes de practicar."});
      activeDocument.current = document.key; setActiveId(record.id); setImportedRecord(record); setImportTarget(false); practiceRuntime.learningController.setPaused(true); onAreaChange?.("practice");
    } catch(error) { setNotice(String(error)); }
  }
  const selectedScoreDiagnostic = snapshot.requestedBuiltInId ?? snapshot.selectedBuiltInId ?? snapshot.document?.sourceName ?? "ninguna";
  const errors = <>{notice && <p role="alert">{notice}</p>}{snapshot.storageWarning && <p role="status">{snapshot.storageWarning}</p>}{runtimeSnapshot.storageWarning && <p role="status">{runtimeSnapshot.storageWarning}</p>}{snapshot.importError && <div className={styles.importError} role="alert" data-score-error-kind={snapshot.importError.kind}><AlertIcon/><div><strong>{snapshot.importError.message}</strong>{snapshot.document && <span>La partitura anterior se mantiene sin cambios.</span>}<details><summary>Ver diagnóstico</summary>{snapshot.importError.detail}</details>{snapshot.retryAvailable && <button onClick={() => void session.retry()}>Reintentar</button>}</div></div>}</>;
  return <section className={area === "practice" ? styles.focused : styles.workspace} aria-label="Piano Trainer" data-practice-view={presentation.view} data-score-session-state={snapshot.status} data-score-selection={selectedScoreDiagnostic}>
    {area !== "practice" && snapshot.document && <button className={styles.returnPractice} onClick={() => { practiceRuntime.learningController.setPaused(false); onAreaChange?.("practice"); }}>Volver a la práctica</button>}
    {(area === "learn" || area === "library") && <LearningHub area={area} onFilterChange={setShowLegacyLibrary} onOpen={(id, options) => void openSong(id, options)} onOpenImported={record => void openImported(record)} onImportTarget={() => { setImportTarget(true); setImportBaseline(snapshot.document?.key ?? null); switchArea("create"); }} />}
    {area === "settings" && <><h1>Ajustes</h1><p>Tu piano y tus preferencias, en un solo lugar.</p>{settingsPanel}<PersonalSessionControl/><VirtualKeyboard controller={midiController} store={practiceRuntime.keyboardStore}/><details><summary>Ver diagnóstico de partitura</summary><dl><dt>Estado</dt><dd>{snapshot.status}</dd><dt>Renderizador</dt><dd>{rendererStatus}</dd><dt>Partitura</dt><dd>{selectedScoreDiagnostic}</dd></dl></details></>}
    {(area === "create" || area === "library") && <>
      {area === "create" && <section className={styles.importPanel}><h1>{importTarget ? "Importar mi partitura · Mia & Sebastian’s Theme" : "Crear partitura"}</h1><p>Importa una partitura o prepara una desde audio. Conserva el archivo original y revisa sus notas.</p><BuiltInAndImportControls snapshot={snapshot} session={session} onImported={() => setImportBaseline(null)}/>{errors}{isScorePreparing(snapshot.status) && <p role="status">{preparationLabel(snapshot)}</p>}{snapshot.document && snapshot.selectedBuiltInId === null && snapshot.document.key !== importBaseline && !snapshot.importError && <button onClick={() => void keepImported()}>Guardar y revisar partitura</button>}</section>}
      <div hidden={area === "library" && !showLegacyLibrary}><AudioStudio key={area} initialView={area} session={session} learning={practiceRuntime.learningController} rhythm={practiceRuntime.rhythmController} runtime={practiceRuntime.runtimeController} onVisibilityChange={audioVisibility} onPracticeSong={song => { activeDocument.current = session.getSnapshot().document?.key ?? null; setActiveId(song.id); setImportedRecord(null); }}/></div>
      {area === "library" && <details className={styles.importPanel}><summary>Ejercicios técnicos anteriores · práctica libre</summary>{BUILT_IN_SCORES.filter(song => !song.id.startsWith("learning-")).map(song => <button key={song.id} onClick={() => void openSong(song.id)}>{song.title}</button>)}</details>}
    </>}
    {area === "practice" && <>
      <header className={styles.practiceHeader}><button onClick={() => switchArea("library")}>Biblioteca</button><div><h1 id="score-practice-title">{score?.title ?? "Elige una canción"}</h1><span>{activeSong ? `Nivel ${activeSong.level} · ${formatInstructionNotes(activeSong.key, presentation)} · ${activeSong.meter}` : "Práctica libre"}</span></div><button onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen().catch(() => setNotice("Tu navegador no permite pantalla completa.")); }}>Pantalla completa</button></header>
      <div className={styles.presentationControls} aria-label="Presentación musical">
        <fieldset><legend>Vista</legend>{([['score','Partitura'],['cascade','Cascada']] as const).map(([view,label]) => <button key={view} aria-pressed={presentation.view === view} onClick={() => notationPreferencesStore.setPreferences({view})}>{label}</button>)}</fieldset>
        <label>Nombres<select aria-label="Nombres de notas" value={presentation.names} onChange={e => notationPreferencesStore.setPreferences({names:e.target.value as 'solfege'|'letters'})}><option value="solfege">Do–Re–Mi</option><option value="letters">C–D–E</option></select></label>
        <label className={styles.octaveControl}><input type="checkbox" aria-label="Mostrar octava" checked={presentation.showOctave} onChange={e => notationPreferencesStore.setPreferences({showOctave:e.target.checked})}/> <span><span className={styles.mobileOmit}>Mostrar </span>octava</span></label>
      </div>
      <div className={styles.essentialControls} aria-label="Controles de práctica">
        <SegmentedControls snapshot={snapshot} session={session}/>
        <label><span>Modo</span><select aria-label="Modo de práctica" value={runtimeSnapshot.mode} onChange={e => { stopExample(); session.setPracticeRange(null); practiceRuntime.learningController.setRepeat(false); practiceRuntime.runtimeController.setMode(e.target.value as "learning"|"rhythm"); }}><option value="learning">Espera</option><option value="rhythm">Ritmo</option></select></label>
        <label><span>Velocidad</span><select aria-label="Velocidad" disabled={rhythmState.status === "running" || rhythmState.status === "count-in"} value={runtimeSnapshot.preferences.speedPercent} onChange={e => practiceRuntime.runtimeController.setSpeedPercent(Number(e.target.value))}>{[...new Set([25,50,60,75,80,90,100,110,120,150,runtimeSnapshot.preferences.speedPercent])].sort((a,b) => a-b).map(speed => <option key={speed} value={speed}>{speed}%</option>)}</select></label>
        <button onClick={() => examplePlaying ? stopExample() : playExample()} disabled={!score}>{examplePlaying ? soundMode === "example" ? "Detener ejemplo" : "Detener acompañamiento" : "Escuchar ejemplo"}</button>
        <button aria-expanded={optionsOpen} onClick={() => setOptionsOpen(!optionsOpen)} aria-label="Fragmento y opciones"><span className={styles.mobileOmit}>Fragmento y </span>opciones</button>
        {optionsOpen && <div className={styles.optionsPanel}><button onClick={() => setOptionsOpen(false)}>Cerrar opciones</button><button disabled={snapshot.preferences.handFocus === "both"} onClick={playOtherHand}>Escuchar la otra mano</button><small>El acompañamiento suena libremente desde tu posición; no entra al evaluador ni espera tus notas.</small><label>Fragmento<select aria-label="Fragmento de práctica" disabled={runtimeSnapshot.mode === "rhythm"} value={snapshot.range ? `${snapshot.range.startMeasure}-${snapshot.range.endMeasure}` : "all"} onChange={e => { const [start,end] = e.target.value.split("-").map(Number); session.setPracticeRange(e.target.value === "all" ? null : {startMeasure:start!,endMeasure:end!}); }}><option value="all">Pieza completa</option>{(activeSong?.fragments ?? []).map(f => <option key={f.startMeasure} value={`${f.startMeasure}-${f.endMeasure}`}>{f.label}</option>)}</select></label>{score && <div className={styles.rangeFields}><label>Desde compás<select aria-label="Inicio del fragmento" disabled={runtimeSnapshot.mode !== "learning"} value={snapshot.range?.startMeasure ?? 0} onChange={e => { const startMeasure = Number(e.target.value); session.setPracticeRange({startMeasure,endMeasure:Math.max(startMeasure,snapshot.range?.endMeasure ?? score.measures.length-1)}); }}>{score.measures.map(m => <option key={m.id} value={m.index}>{m.displayNumber}</option>)}</select></label><label>Hasta compás<select aria-label="Final del fragmento" disabled={runtimeSnapshot.mode !== "learning"} value={snapshot.range?.endMeasure ?? score.measures.length-1} onChange={e => { const endMeasure = Number(e.target.value); session.setPracticeRange({startMeasure:Math.min(endMeasure,snapshot.range?.startMeasure ?? 0),endMeasure}); }}>{score.measures.map(m => <option key={m.id} value={m.index}>{m.displayNumber}</option>)}</select></label></div>}<label><input type="checkbox" checked={learningState.repeating} disabled={runtimeSnapshot.mode !== "learning"} onChange={e => practiceRuntime.learningController.setRepeat(e.target.checked)}/> Repetir fragmento</label>{runtimeSnapshot.mode === "rhythm" && <p>Ritmo evalúa la pieza completa; usa Espera para repetir fragmentos.</p>}{rendererStatus !== "error" && runtimeSnapshot.mode === "learning" && <ScoreNavigation snapshot={snapshot} session={session}/>}<PracticeModeControls runtime={practiceRuntime.runtimeController} rhythm={practiceRuntime.rhythmController}/><details><summary>Elegir ejercicio o importar</summary><BuiltInAndImportControls snapshot={snapshot} session={session}/></details>{score?.warnings.length ? <details><summary>Ver diagnóstico · {score.warnings.length} avisos</summary>{score.warnings.map((w,i) => <p key={i}>{w.message}</p>)}</details>:null}</div>}
      </div>
      <div className={styles.liveStatus}>{errors}{isScorePreparing(snapshot.status) && <p role="status">{preparationLabel(snapshot)}</p>}
        {importedRecord?.pendingReview ? <div role="status">Pendiente de revisión: comprueba notas, octavas y manos. <button onClick={() => void saveImportedScore({...importedRecord,pendingReview:false}).then(record => {setImportedRecord(record); practiceRuntime.learningController.setPaused(false);})}>He revisado las notas</button></div> : null}
        <div className={styles.positionLine}><span data-testid="score-position">{currentPositionLabel(snapshot)}</span><span>{Math.round((snapshot.position?.eventIndex ?? 0) / Math.max(1,snapshot.visibleTimeline.length) * 100)}% recorrido</span>{activeSong && <span>♩ = {Math.round(activeSong.startTempo * runtimeSnapshot.preferences.speedPercent / 100)}</span>}</div>
        {runtimeSnapshot.mode === "learning" ? <PracticeStatus controller={practiceRuntime.learningController} onInteract={stopExample} expectedNoteLabels={noteLabels}/> : <RhythmPracticeStatus controller={practiceRuntime.rhythmController} expectedNoteLabels={noteLabels}/>}
      </div>
      <div className={styles.scoreArea}>{snapshot.document ? presentation.view === "cascade" ? <CascadeView session={session} learning={practiceRuntime.learningController} rhythm={practiceRuntime.rhythmController} mode={runtimeSnapshot.mode} geometryStore={keyboardGeometry}/> : <OsmdScoreView score={snapshot.document.score} musicXml={snapshot.document.xml} expectedEvent={snapshot.expectedEvent} zoomPercent={snapshot.preferences.zoom} hand={snapshot.preferences.handFocus} onStatusChange={handleRendererStatus} playbackPositionSource={runtimeSnapshot.mode === "rhythm" ? practiceRuntime.rhythmController : undefined} feedbackSource={runtimeSnapshot.mode === "learning" ? practiceRuntime.learningController : rhythmFeedbackSource}/> : <div className={styles.emptyScore}><NoteIcon/><strong>Selecciona una canción para comenzar.</strong><button onClick={() => switchArea("learn")}>Explorar las diez canciones</button></div>}</div>
      <VirtualKeyboard controller={midiController} store={practiceRuntime.keyboardStore} geometryStore={keyboardGeometry} attachedCascade={presentation.view === "cascade"} {...(songRange ? {songRange} : {})} expectedNoteLabels={noteLabels}/>
    </>}
  </section>;
}
