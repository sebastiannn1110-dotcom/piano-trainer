"use client";

import { PracticeHistoryRecorder } from "@/features/history/application/practice-history-recorder";
import { ProgressPanel } from "@/features/history/ui/progress-panel";
import { AttemptTransport } from "@/features/practice/application/attempt-transport";
import { buildSilenceTimeline } from "@/features/practice/domain/silence-timeline";
import type { AttemptSummary, AttemptEvidence } from "@/features/history/domain/practice-attempt";
import {chatInbox} from "@/features/feedback/application/chat-inbox";
import {feedbackClient} from "@/features/feedback/application/feedback-client";
import { FeedbackHistoryPanel } from "@/features/feedback/ui/feedback-history-panel";
import { NoteColorToggle, NoteColorSettings } from "@/features/note-colors/ui/note-color-controls";
import { resolveExpectedNoteLabels } from "@/features/note-colors/domain/note-colors";
import { listImportedScores } from "@/features/learning/application/learning-storage";
import { OrientationToggle } from "@/components/app-orientation-shell";
import { MIN_ACOUSTIC_CONFIDENCE } from "@/features/input/domain/musical-input";
import { MusicalInputRouter } from "@/features/input/application/musical-input-router";
import { MusicalInputControls, MicrophoneStatusLine, MicrophoneSettings } from "@/features/input/ui/musical-input-controls";
import { useServerFeatures } from "@/core/server/use-server-features";
import { ImportedHandEditor } from "./imported-hand-editor";
import { editMusicXmlHands } from "@/features/score/infrastructure/musicxml-hand-edit";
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
import { CascadePracticeStage } from "@/features/cascade/ui/cascade-practice-stage";
import { KeyboardHeightDivider } from "@/features/keyboard/ui/keyboard-height-divider";
import { ThemeToggle } from "@/components/theme-toggle";
import { useNotationPreferences, notationPreferencesStore } from "@/features/notation/application/notation-preferences";
import { formatInstructionNotes } from "@/features/notation/domain/note-names";
import { AudioStudio } from "@/features/transcription/ui/audio-studio";

export interface ScorePracticeWorkspaceProps {
  readonly midiController: MidiController;
  readonly area?: "learn" | "library" | "progress" | "create" | "settings" | "practice";
  readonly onAreaChange?: (area: "learn" | "library" | "progress" | "create" | "settings" | "practice") => void;
  readonly settingsPanel?: ReactNode;
  readonly session?: ScoreSession;
  readonly practicePreferencesRepository?: PracticePreferencesRepository;
  readonly metronome?: Metronome;
}

const COMPACT_LAYOUT = "(max-width: 1099px), (max-height: 479px)";
function compactLayoutSnapshot() { return typeof window.matchMedia === "function" ? window.matchMedia(COMPACT_LAYOUT).matches : false; }
function subscribeCompactLayout(notify: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(COMPACT_LAYOUT);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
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
  session, onImported, omrEnabled,
}: {
  readonly snapshot: ScoreSessionSnapshot;
  readonly session: ScoreSession;
  readonly onImported?: () => void;
  readonly omrEnabled: boolean;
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

      <ScoreFileDropzone session={session} snapshot={snapshot} omrEnabled={omrEnabled} {...(onImported ? {onImported} : {})} />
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


    </div>
  );
}

function ScoreNavigation({
  snapshot,
  session,onNavigate,
}: {
  readonly snapshot: ScoreSessionSnapshot;
  readonly session: ScoreSession;
  readonly onNavigate:()=>void;
}) {
  const score = snapshot.document?.score ?? null;
  const position = snapshot.position;
  const eventIndex = position?.eventIndex ?? -1;
  const currentMeasure = position?.measureIndex ?? 0;
  const hasTimeline = snapshot.visibleTimeline.length > 0;

  return (
    <nav className={styles.navigation} aria-label="Navegación por la partitura" onClickCapture={onNavigate} onChangeCapture={onNavigate}>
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
  const capabilities = useServerFeatures();
  const [ownedSession] = useState(createProductionSession);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [importTarget, setImportTarget] = useState(false);
  const [importedRecord, setImportedRecord] = useState<ImportedScore | null>(null);
  const [notice, setNotice] = useState("");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackAttemptId,setFeedbackAttemptId]=useState<string|null>(null);
  const [examplePlaying, setExamplePlaying] = useState(false);
  const [soundMode, setSoundMode] = useState<"example" | "accompaniment">("example");
  const [legacyLibrary] = useState(() => new SongLibrary());
  const [synth] = useState(() => new ScoreSynthesizer());
  const activeDocument = useRef<string | null>(null);
  const pendingListen = useRef(false);
  const flushPracticeProgress = useRef<(() => Promise<void>) | null>(null);
  const operation = useRef(0);
  const [visitId] = useState(() => String(Date.now()) + Math.random().toString(36).slice(2));
  const [importBaseline, setImportBaseline] = useState<string | null>(null);
  const [settingsTab, setSettingsTab] = useState<"practice" | "view" | "keyboard" | "advanced">("practice");
  const musicColumnRef = useRef<HTMLDivElement>(null);
  const [musicHeight, setMusicHeight] = useState(500);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const settingsPanelRef = useRef<HTMLElement>(null);
  const overlaySettings = useSyncExternalStore(subscribeCompactLayout, compactLayoutSnapshot, () => false);
  const [showLegacyLibrary, setShowLegacyLibrary] = useState(true);
  const session = injectedSession ?? ownedSession;
  const practiceRuntime = useMemo(() => {
    const keyboardStore = new VirtualKeyboardStore(midiController);
    const input = new MusicalInputRouter(midiController);
    const learningController = new PracticeController({
      requireExplicitStart: true,
      musicalInput: input,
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
    const history = new PracticeHistoryRecorder({learningController,rhythmController,runtimeController,scoreSession:session,input,explicitStarts:true});
    const attempt = new AttemptTransport({
      ready:()=>input.getSnapshot().ready && session.getSnapshot().status==="ready" && learningController.getSnapshot().rendererReady && !runtimeController.getSnapshot().restoring,
      prepareAudio:async()=>{if(runtimeController.getSnapshot().preferences.metronomeEnabled&&input.getSnapshot().kind==="midi")await rhythmController.prepareMetronomeFromUserGesture();},
      begin:async resume=>{
        if(resume){if(runtimeController.getSnapshot().mode==="learning")learningController.setPaused(false);else rhythmController.resume();}
        else {
          history.endAttempt();
          if(runtimeController.getSnapshot().mode==="learning")learningController.startAttempt();
          else if(!await rhythmController.startExercise(true))return false;
          history.beginAttempt();
        }
        window.dispatchEvent(new Event("piano-trainer-follow-practice"));
        return true;
      },
      pause:()=>{learningController.setPaused(true);rhythmController.pause();},
      finish:status=>{history.endAttempt(status);learningController.disarm();rhythmController.pause();},
    });
    return {
      attempt,
      history,
      input,
      keyboardStore,
      learningController,
      rhythmController,
      runtimeController,
      ownedMetronome,
      metronome,
    };
  }, [
    injectedMetronome,
    midiController,
    practicePreferencesRepository,
    session,
  ]);
  const historyState=useSyncExternalStore(practiceRuntime.history.subscribe,practiceRuntime.history.getSnapshot,practiceRuntime.history.getServerSnapshot);
  const inbox=useSyncExternalStore(chatInbox.subscribe,chatInbox.getSnapshot,chatInbox.getServerSnapshot);
  const feedbackState=useSyncExternalStore(feedbackClient.subscribe,feedbackClient.getSnapshot,feedbackClient.getServerSnapshot);
  const unreadMessages=inbox.messages.filter(message=>!message.read);
  const unread=unreadMessages.length;
  const unreadLabel=[unreadMessages.some(m=>m.kind==="local")?"Resumen disponible":"",unreadMessages.some(m=>m.kind==="ai")?"Respuesta del profesor disponible":""].filter(Boolean).join(". ");
  useEffect(()=>{void chatInbox.load();void feedbackClient.load();},[]);
  useEffect(()=>{chatInbox.observe(historyState.entries,feedbackState.records,feedbackState.loading);},[historyState.entries,feedbackState.records,feedbackState.loading,inbox.loaded]);
  const presentation = useNotationPreferences();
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
  const attemptState=useSyncExternalStore(practiceRuntime.attempt.subscribe,practiceRuntime.attempt.getSnapshot,practiceRuntime.attempt.getServerSnapshot);
  useEffect(()=>{practiceRuntime.learningController.setPracticePreferences(runtimeSnapshot.preferences);practiceRuntime.learningController.setMetronome(practiceRuntime.metronome);},[practiceRuntime,runtimeSnapshot.preferences]);
  const waitPositionSource=useMemo(()=>({subscribe:practiceRuntime.learningController.subscribe,getSnapshot:practiceRuntime.learningController.getPlaybackSnapshot,getServerSnapshot:practiceRuntime.learningController.getPlaybackSnapshot}),[practiceRuntime]);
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
    practiceRuntime.input.start();
    const syncSource = () => {
      const source = practiceRuntime.input.getSnapshot();
      practiceRuntime.keyboardStore.setInputSource(source.kind);
      practiceRuntime.rhythmController.setMidiInputEnabled(source.kind === "midi");
      if (!source.ready) practiceRuntime.keyboardStore.setDetectedNotes([]);
    };
    const syncPause = () => practiceRuntime.input.microphone.setEvaluationPaused(practiceRuntime.runtimeController.getSnapshot().mode !== "learning" || practiceRuntime.learningController.getSnapshot().paused);
    const subscriptions = [practiceRuntime.input.subscribe(syncSource),practiceRuntime.input.microphone.subscribe(() => {if (!practiceRuntime.input.microphone.getSnapshot().captureActive) practiceRuntime.keyboardStore.setDetectedNotes([]);}),practiceRuntime.learningController.subscribe(syncPause),practiceRuntime.runtimeController.subscribe(syncPause),practiceRuntime.input.microphone.subscribeFrames(frame => {
      if (practiceRuntime.input.getSnapshot().kind === "microphone") practiceRuntime.keyboardStore.setDetectedNotes(frame.uncertain ? [] : frame.pitches.filter(p => p.confidence >= MIN_ACOUSTIC_CONFIDENCE).map(p => p.midi));
    })];
    syncSource();syncPause();
    void practiceRuntime.history.start();
    void practiceRuntime.runtimeController.start();
    return () => {
      practiceRuntime.attempt.dispose();
      practiceRuntime.history.stop();
      subscriptions.forEach(unsubscribe => unsubscribe());
      practiceRuntime.runtimeController.stop();
      practiceRuntime.input.stop();
      practiceRuntime.keyboardStore.stop();
      session.stop();
      void practiceRuntime.ownedMetronome?.release();
    };
  }, [practiceRuntime, session]);

  useEffect(()=>{
    const fingerprint=()=>JSON.stringify([session.getSnapshot().document?.key,session.getSnapshot().document?.score.source.contentHash,session.getSnapshot().preferences.handFocus,session.getSnapshot().range,practiceRuntime.runtimeController.getSnapshot().mode,practiceRuntime.runtimeController.getSnapshot().preferences.speedPercent,practiceRuntime.runtimeController.getSnapshot().preferences.timingPreset,practiceRuntime.runtimeController.getSnapshot().preferences.preparationSeconds,practiceRuntime.runtimeController.getSnapshot().preferences.restToleranceMs,practiceRuntime.runtimeController.getSnapshot().preferences.respectRests,practiceRuntime.input.getSnapshot().kind]);
    let previous=fingerprint();
    const sync=()=>{
      const next=fingerprint();
      if(next!==previous){previous=next;practiceRuntime.attempt.finish("interrupted");}
      if(!practiceRuntime.input.getSnapshot().ready)practiceRuntime.attempt.pause();
    };
    const a=session.subscribe(sync),b=practiceRuntime.runtimeController.subscribe(sync),c=practiceRuntime.input.subscribe(sync);
    return()=>{a();b();c();};
  },[practiceRuntime,session]);

  useEffect(() => { practiceRuntime.history.setPracticeVisible(area === "practice"); }, [area, practiceRuntime]);
  useEffect(() => { practiceRuntime.history.setSongIdentity(activeId,snapshot.document?.key); }, [activeId,snapshot.document?.key,practiceRuntime]);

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
  useEffect(()=>{
    if(attemptState.phase!=="running")return;
    const completed=runtimeSnapshot.mode==="learning"?learningState.completed:rhythmState.completed;
    const paused=runtimeSnapshot.mode==="learning"?learningState.paused:rhythmState.status==="paused";
    if(completed)practiceRuntime.attempt.complete();
    else if(paused)practiceRuntime.attempt.pause();
  },[attemptState.phase,learningState.completed,learningState.paused,rhythmState.completed,rhythmState.status,runtimeSnapshot.mode,practiceRuntime]);
  const score = snapshot.document?.score ?? null;
  const activeSong = LEARNING_SONGS.find(song => song.id === activeId);
  const notation = useMemo(() => score ? scoreToPreview(score) : null, [score]);
  const songRange = useMemo<readonly [number, number] | undefined>(() => {
    const notes = snapshot.visibleTimeline.flatMap(event => event.midiNumbers);
    return notes.length ? [Math.min(...notes), Math.max(...notes)] : undefined;
  }, [snapshot.visibleTimeline]);
  const noteLabels = useMemo(() => resolveExpectedNoteLabels((score?.measures[snapshot.expectedEvent?.measureIndex ?? 0]?.events ?? []).filter(n => n.kind === "note" && snapshot.expectedEvent?.noteIds.includes(n.id)).flatMap(n => n.kind === "note" ? [{midiNumber:n.midiNumber,displayName:n.displayName}] : [])), [score, snapshot.expectedEvent]);
  const stopExample = useCallback(() => { synth.stop(); setExamplePlaying(false); }, [synth]);
  const switchArea = useCallback((next: typeof area) => { if (next !== "practice" && next !== "settings") practiceRuntime.input.stopMicrophone(); stopExample(); practiceRuntime.learningController.setPaused(true); practiceRuntime.rhythmController.pause(); onAreaChange?.(next); }, [stopExample, practiceRuntime, onAreaChange]);
  const audioVisibility = useCallback((visible: boolean) => { if (!visible) onAreaChange?.("practice"); }, [onAreaChange]);

  useEffect(() => {
    if (area !== "practice" && area !== "settings") practiceRuntime.input.stopMicrophone();
    if (area !== "practice") { practiceRuntime.attempt.pause(); synth.stop(); practiceRuntime.learningController.setPaused(true); practiceRuntime.rhythmController.pause(); }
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
  useEffect(() => { const unsubscribe = synth.subscribePlaying(playing => {setExamplePlaying(playing);practiceRuntime.input.suppressPlayback(playing);}); return () => { unsubscribe(); void synth.release(); }; }, [synth,practiceRuntime]);

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (document.hidden && area === "practice") {
        practiceRuntime.attempt.pause();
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
    practiceRuntime.input.suppressPlayback(true);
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
    if (practiceRuntime.input.getSnapshot().kind === "microphone") {
      practiceRuntime.learningController.setPaused(true);practiceRuntime.rhythmController.pause();practiceRuntime.input.suppressPlayback(true);
    }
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
    const writes = new Set<Promise<unknown>>();
    const save = (checkpoint: LearningCheckpoint) => {
      if (!activeId.startsWith("learning-") && activeId !== PERSONAL_TARGET_ID) void legacyLibrary.get(activeId).then(song => song ? legacyLibrary.progress(activeId, {at:checkpoint.at ?? Date.now(),hand:checkpoint.hand,mode:checkpoint.mode,measure:checkpoint.measure,completedEvents:checkpoint.completedEvents,noteAccuracy:checkpoint.accuracy,rhythmScore:checkpoint.rhythmScore ?? null,durationScore:checkpoint.durationScore ?? null}) : undefined).catch(() => setNotice("No se pudo actualizar el progreso de la biblioteca de audio."));
      const write = saveCheckpoint(checkpoint);
      writes.add(write);
      void write.then(() => writes.delete(write), () => {writes.delete(write); setNotice("No se pudo guardar el progreso. La práctica sigue disponible.");});
    };
    const flush = async () => {
      clearTimeout(timer);
      for (const checkpoint of pending.values()) save(checkpoint);
      pending.clear();
      await Promise.all(writes);
    };
    const flushQuietly = () => { void flush().catch(() => setNotice("No se pudo guardar el progreso. La práctica sigue disponible.")); };
    flushPracticeProgress.current = flush;
    const capture = () => {
      const state = session.getSnapshot();
      if (!state.document || state.document.key !== documentKey || (state.position?.eventIndex ?? -1) < 0) return;
      const learning = practiceRuntime.learningController.getSnapshot();
      const rhythm = practiceRuntime.rhythmController.getSnapshot();
      const runtime = practiceRuntime.runtimeController.getSnapshot();
      const isLearning = runtime.mode === "learning";
      const inputSource = isLearning && learning.performanceEvents.some(event=>event.inputSource === "microphone") ? learning.performanceEvents.some(event=>event.inputSource !== "microphone") ? "mixed" : "microphone" : "midi";
      const checkpoint: LearningCheckpoint = {inputSource,scoreVersion:state.document.score.source.contentHash,songId:activeId,hand:state.preferences.handFocus,measure:state.position?.measureIndex ?? 0,eventIndex:state.position?.eventIndex ?? 0,
        tempo:(state.document.score.tempo?.bpm ?? 72) * runtime.preferences.speedPercent / 100,speedPercent:runtime.preferences.speedPercent,
        completedEvents:isLearning ? learning.counters.completedEvents : state.visibleTimeline.filter(target => target.midiNumbers.every(midi => rhythm.evaluations.some(e => e.type === "attack" && e.pitchResult === "correct" && e.expectedEventId === target.id && e.midiNumber === midi))).length,
        totalEvents:state.visibleTimeline.length,accuracy:isLearning ? learning.counters.accuracy : rhythm.counters.noteAccuracy,
        errors:isLearning ? learning.counters.incorrectAttempts : rhythm.counters.incorrectPitch + rhythm.counters.extraNotes,...(isLearning ? {} : {omissions:rhythm.counters.missedNotes}),rhythmScore:isLearning ? null : rhythm.counters.rhythmScore,durationScore:isLearning ? null : rhythm.counters.durationScore,mode:runtime.mode,
        runId:visitId + ":" + (isLearning ? learning.runId : rhythm.runId),completed:isLearning ? learning.completed : rhythm.completed,...(state.range ? {range:state.range} : {}),at:Date.now()};
      pending.set(`${checkpoint.hand}:${checkpoint.runId}`,checkpoint);
      clearTimeout(timer); timer = setTimeout(flushQuietly,180);
    };
    const unsub = [session.subscribe(capture),practiceRuntime.learningController.subscribe(capture),practiceRuntime.rhythmController.subscribe(capture),practiceRuntime.runtimeController.subscribe(capture)];
    unsub.push(practiceRuntime.learningController.subscribeToCompletedRuns(run => {
      const state = session.getSnapshot();
      if (run.scoreKey !== documentKey) return;
      flushQuietly();
      save({... (state.document ? {scoreVersion:state.document.score.source.contentHash} : {}),songId:activeId,inputSource:run.inputSource ?? "midi",hand:run.hand,measure:state.position?.measureIndex ?? 0,eventIndex:state.position?.eventIndex ?? 0,tempo:(state.document?.score.tempo?.bpm ?? 72) * practiceRuntime.runtimeController.getSnapshot().preferences.speedPercent / 100,speedPercent:practiceRuntime.runtimeController.getSnapshot().preferences.speedPercent,completedEvents:run.counters.completedEvents,totalEvents:run.counters.totalEvents,accuracy:run.counters.accuracy,errors:run.counters.incorrectAttempts,mode:"learning",runId:visitId+":"+run.runId,completed:true,...(run.range ? {range:run.range} : {}),at:Date.now()});
    }));
    window.addEventListener("pagehide",flushQuietly);
    capture();
    return () => { flushQuietly(); unsub.forEach(fn => fn()); window.removeEventListener("pagehide",flushQuietly); if (flushPracticeProgress.current === flush) flushPracticeProgress.current = null; };
  }, [activeId, snapshot.document?.key, importedRecord?.updatedAt, practiceRuntime, session, visitId, legacyLibrary]);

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
    practiceRuntime.learningController.disarm();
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
    setActiveId(record.id); setImportedRecord(record); practiceRuntime.learningController.disarm(); onAreaChange?.("practice");
  }
  async function keepImported() {
    const document = session.getSnapshot().document;
    if (!document) return;
    try {
      const record = await saveImportedScore({...(importTarget ? {id:PERSONAL_TARGET_ID} : {}),title:importTarget ? "Mia & Sebastian’s Theme — Justin Hurwitz — La La Land" : document.score.title,xml:document.xml,sourceName:document.sourceName,pendingReview:true,provenance:"Archivo aportado por el usuario; revisar procedencia y notas antes de practicar."});
      activeDocument.current = document.key; setActiveId(record.id); setImportedRecord(record); setImportTarget(false); practiceRuntime.learningController.setPaused(true); onAreaChange?.("practice");
    } catch(error) { setNotice(String(error)); }
  }
  const inputState = useSyncExternalStore(practiceRuntime.input.subscribe, practiceRuntime.input.getSnapshot, practiceRuntime.input.getServerSnapshot);
  const settingsCoverMusic = presentation.settingsOpen && overlaySettings;
  useEffect(() => {
    if (area === "practice" && settingsCoverMusic) {
      practiceRuntime.attempt.pause();
      synth.stop(); practiceRuntime.learningController.setPaused(true); practiceRuntime.rhythmController.pause();
    }
  }, [area, settingsCoverMusic, learningState.paused, rhythmState.status, practiceRuntime, synth]);
  useEffect(() => {
    const column = musicColumnRef.current;
    if (!column || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(entries => { const height = entries[0]?.contentRect.height; if (height) setMusicHeight(height); });
    observer.observe(column);
    return () => observer.disconnect();
  }, [area]);
  const displayedKeyboardHeight = Math.max(80, Math.min(presentation.keyboardHeight, musicHeight - 220));
  function setSettingsOpen(open: boolean) {
    if (!open && settingsPanelRef.current?.contains(document.activeElement)) settingsButton.current?.focus();
    notationPreferencesStore.setPreferences({ settingsOpen: open });
  }
  function togglePractice() {
    stopExample();
    if(attemptState.phase === "preparing"){practiceRuntime.attempt.cancel();return;}
    if(attemptState.phase === "running"){practiceRuntime.attempt.pause();return;}
    if(runtimeSnapshot.preferences.hideSettingsOnStart !== false)setSettingsOpen(false);
    if(attemptState.phase === "completed")practiceRuntime.attempt.finish();
    const seconds=attemptState.phase === "paused" && !runtimeSnapshot.preferences.resumePreparation ? 0 : runtimeSnapshot.preferences.preparationSeconds ?? 3;
    void practiceRuntime.attempt.start(seconds);
  }
  const running = attemptState.phase === "running";
  const writtenSilences=useMemo(()=>snapshot.document?buildSilenceTimeline(snapshot.document.score,snapshot.preferences.handFocus).spans:[],[snapshot.document,snapshot.preferences.handFocus]);
  const rhythmRest=runtimeSnapshot.mode==="rhythm"&&running?writtenSilences.find(span=>span.startBeat<=rhythmState.scoreBeat&&span.endBeat>rhythmState.scoreBeat):null;
  const practiceButtonLabel = attemptState.phase === "preparing" ? "Cancelar preparación" : running ? "Pausar" : attemptState.phase === "paused" ? "Reanudar" : "Empezar";
  function restartPractice() {
    stopExample();practiceRuntime.attempt.finish();
    if(runtimeSnapshot.mode === "learning"){practiceRuntime.learningController.restartExercise();practiceRuntime.learningController.disarm();}
    else practiceRuntime.rhythmController.stopExercise();
  }
  function changeMode(mode: "learning" | "rhythm") {
    if (mode === "rhythm" && inputState.kind === "microphone") {setNotice("El modo Ritmo requiere Piano MIDI. Con micrófono puedes practicar en Espera.");return;}
    stopExample();
    session.setPracticeRange(null);
    practiceRuntime.learningController.setRepeat(false);
    practiceRuntime.runtimeController.setMode(mode);
    if (settingsCoverMusic) {
      practiceRuntime.learningController.setPaused(true);
      practiceRuntime.rhythmController.pause();
    }
  }
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (typeof document.documentElement.requestFullscreen === "function") void document.documentElement.requestFullscreen().catch(() => setNotice("La pantalla completa no está disponible. Puedes usar Concentración."));
    else setNotice("La pantalla completa no está disponible. Puedes usar Concentración.");
  }
  async function saveHands(changes: Readonly<Record<string, "left" | "right" | "auto">>) {
    const document = session.getSnapshot().document;
    if (!document || !importedRecord) return;
    stopExample(); practiceRuntime.learningController.setPaused(true); practiceRuntime.rhythmController.pause();
    const xml = editMusicXmlHands(document.xml, document.score, changes);
    await flushPracticeProgress.current?.();
    const record = await saveImportedScore({...importedRecord, xml, pendingReview:true});
    await session.importFile(new File([xml], record.sourceName, {type:"application/xml"}));
    if (session.getSnapshot().importError) throw new Error("La revisión quedó guardada, pero no se pudo abrir. Reintenta desde Biblioteca.");
    activeDocument.current = session.getSnapshot().document!.key;
    setImportedRecord(record);
    practiceRuntime.learningController.setPaused(true);
  }
  async function practiceEvidence(attempt:AttemptSummary,evidence:AttemptEvidence) {
    if(evidence.attemptId!==attempt.id || evidence.measure===null || !Number.isInteger(evidence.measure) || evidence.measure<0) throw new Error("El fragmento no corresponde a este intento.");
    stopExample();
    practiceRuntime.learningController.setPaused(true);practiceRuntime.rhythmController.pause();
    if(session.getSnapshot().document?.score.source.contentHash!==attempt.scoreVersion) {
      if(BUILT_IN_SCORES.some(item=>item.id===attempt.scoreId)) await openSong(attempt.scoreId,{hand:attempt.hand,speedPercent:attempt.speedPercent});
      else {
        const imported=(await listImportedScores()).find(item=>item.id===attempt.scoreId);
        if(imported) {
          if(parseMusicXml(imported.xml).source.contentHash!==attempt.scoreVersion) throw new Error("La partitura cambió desde este intento. Abre su versión original para practicar este fragmento.");
          await openImported(imported);
        } else {
          const song=await legacyLibrary.get(attempt.scoreId);
          if(!song || parseMusicXml(song.musicXml).source.contentHash!==attempt.scoreVersion) throw new Error("No se encuentra esta versión de la partitura en tu biblioteca.");
          await session.importFile(new File([song.musicXml],"fragmento.musicxml",{type:"application/xml"}));
          activeDocument.current=session.getSnapshot().document?.key??null;setActiveId(song.id);setImportedRecord(null);
        }
      }
    }
    const document=session.getSnapshot().document;
    if(!document || document.score.source.contentHash!==attempt.scoreVersion || evidence.measure>=document.score.measures.length) throw new Error("No se pudo validar el fragmento en la versión musical actual.");
    practiceRuntime.runtimeController.setMode("learning");practiceRuntime.learningController.setRepeat(false);
    session.setHandFocus(attempt.hand);session.setPracticeRange({startMeasure:evidence.measure,endMeasure:evidence.measure});session.goToMeasure(evidence.measure);
    practiceRuntime.runtimeController.setSpeedPercent(attempt.speedPercent);practiceRuntime.learningController.setPaused(true);
    setNotice("Fragmento listo en Espera. Pulsa Empezar cuando estés preparado.");onAreaChange?.("practice");
  }
  function resetView() { notationPreferencesStore.resetView(); session.setZoom(100); }
  const selectedScoreDiagnostic = snapshot.requestedBuiltInId ?? snapshot.selectedBuiltInId ?? snapshot.document?.sourceName ?? "ninguna";
  const professorButton = <button className={styles.chatButton} aria-label={`Profesor de piano${unread?`, ${unread} mensajes sin leer. ${unreadLabel}`:""}`} title="Profesor de piano" onClick={() => {setFeedbackAttemptId(null);setFeedbackOpen(true);}}><svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M20 11a8 8 0 0 1-8 8H5l-3 3V11a9 9 0 0 1 18 0Z"/><path d="M7 10h8M7 14h5"/></svg>{unread>0&&<span className={styles.unreadDot} aria-hidden="true"/>}</button>;
  const errors = <>{attemptState.error && <p role="alert">{attemptState.error}</p>}{notice && <p role="alert">{notice}</p>}{snapshot.storageWarning && <p role="status">{snapshot.storageWarning}</p>}{runtimeSnapshot.storageWarning && <p role="status">{runtimeSnapshot.storageWarning}</p>}{snapshot.importError && <div className={styles.importError} role="alert" data-score-error-kind={snapshot.importError.kind}><AlertIcon/><div><strong>{snapshot.importError.message}</strong>{snapshot.document && <span>La partitura anterior se mantiene sin cambios.</span>}<details><summary>Ver diagnóstico</summary>{snapshot.importError.detail}</details>{snapshot.retryAvailable && <button onClick={() => void session.retry()}>Reintentar</button>}</div></div>}</>;
  return <section className={area === "practice" ? styles.focused : styles.workspace} aria-label="Piano Trainer" data-concentration={presentation.concentration} data-settings-open={presentation.settingsOpen} data-practice-view={presentation.view} data-score-session-state={snapshot.status} data-score-selection={selectedScoreDiagnostic}>
    {area !== "practice" && snapshot.document && <button className={styles.returnPractice} onClick={() => { onAreaChange?.("practice"); }}>Volver a la práctica</button>}
    {area !== "practice" && professorButton}
    {area === "progress" && <ProgressPanel entries={historyState.entries} onRepeat={attempt=>{void practiceEvidence(attempt,{id:"repeat",attemptId:attempt.id,kind:"completed",count:0,measure:0,expectedEventId:null,noteIds:[],midiNumbers:[],label:"Repetir"}).then(()=>{session.setPracticeRange(null);practiceRuntime.runtimeController.setMode(attempt.mode);setNotice("Canción lista. Pulsa Empezar cuando estés preparado.");}).catch(error=>setNotice(String(error)));}} onFragment={(attempt,evidence)=>{void practiceEvidence(attempt,evidence).catch(error=>setNotice(String(error)));}} onFeedback={attempt=>{setFeedbackAttemptId(attempt.id);setFeedbackOpen(true);}}/>}
    {area === "progress" && historyState.error && <p role="alert">{historyState.error} Exporta tu biblioteca desde Ajustes para conservar una copia.</p>}
    {(area === "learn" || area === "library") && <LearningHub area={area} onFilterChange={setShowLegacyLibrary} onOpen={(id, options) => void openSong(id, options)} onOpenImported={record => void openImported(record)} onImportTarget={() => { setImportTarget(true); setImportBaseline(snapshot.document?.key ?? null); switchArea("create"); }} />}
    {area === "settings" && <><h1>Ajustes</h1><p>Tu piano y tus preferencias, en un solo lugar.</p>{settingsPanel}<PersonalSessionControl/><NoteColorSettings/><MusicalInputControls input={practiceRuntime.input} onMidiSettings={()=>{}}/><MicrophoneStatusLine input={practiceRuntime.input}/><MicrophoneSettings input={practiceRuntime.input}/><VirtualKeyboard controller={midiController} store={practiceRuntime.keyboardStore}/><details><summary>Ver diagnóstico de partitura</summary><dl><dt>Estado</dt><dd>{snapshot.status}</dd><dt>Renderizador</dt><dd>{rendererStatus}</dd><dt>Partitura</dt><dd>{selectedScoreDiagnostic}</dd></dl></details></>}
    {(area === "create" || area === "library") && <>
      {area === "create" && <section className={styles.importPanel}><h1>{importTarget ? "Importar mi partitura · Mia & Sebastian’s Theme" : "Crear partitura"}</h1><p>{capabilities.features?.audio ? "Importa una partitura o prepara una desde audio." : "Importa una partitura MusicXML o MXL."} Conserva el archivo original y revisa sus notas.</p><BuiltInAndImportControls snapshot={snapshot} session={session} omrEnabled={capabilities.features?.omr === true} onImported={() => setImportBaseline(null)}/>{errors}{isScorePreparing(snapshot.status) && <p role="status">{preparationLabel(snapshot)}</p>}{snapshot.document && snapshot.selectedBuiltInId === null && snapshot.document.key !== importBaseline && !snapshot.importError && <button onClick={() => void keepImported()}>Guardar y revisar partitura</button>}</section>}
      {area === "create" && capabilities.features === null && <p role="status">{capabilities.failed ? <>No se pudo comprobar la disponibilidad del servidor. MusicXML y MXL siguen disponibles. <button onClick={capabilities.retry}>Reintentar comprobación</button></> : "Comprobando las funciones disponibles…"}</p>}
      {area === "create" && capabilities.features?.audio === false && <aside className={styles.importPanel}><h2>Audio y PDF en tu equipo</h2><p>Esta versión gratuita conserva la práctica, las 100 canciones y la biblioteca de este navegador. Para transcribir audio o convertir PDF e imágenes, utiliza Piano Trainer en tu computador y trae aquí la partitura MusicXML o una copia de tu biblioteca.</p></aside>}
      {(area === "library" || capabilities.features?.audio === true) && <div hidden={area === "library" && !showLegacyLibrary}><AudioStudio key={area} initialView={area} session={session} learning={practiceRuntime.learningController} rhythm={practiceRuntime.rhythmController} runtime={practiceRuntime.runtimeController} onVisibilityChange={audioVisibility} onPracticeSong={song => { activeDocument.current = session.getSnapshot().document?.key ?? null; setActiveId(song.id); setImportedRecord(null); }}/></div>}
      {area === "library" && <details className={styles.importPanel}><summary>Ejercicios técnicos anteriores · práctica libre</summary>{BUILT_IN_SCORES.filter(song => !song.id.startsWith("learning-")).map(song => <button key={song.id} onClick={() => void openSong(song.id)}>{song.title}</button>)}</details>}
    </>}
    {area === "practice" && <>
      <header className={styles.practiceHeader} hidden={presentation.concentration}>
        <button onClick={() => switchArea("library")} aria-label="Volver a Biblioteca">‹ <span>Biblioteca</span></button>
        <div><h1 id="score-practice-title" title={score?.title}>{score?.title ?? "Elige una canción"}</h1><span>{activeSong ? `Nivel ${activeSong.level} · ${formatInstructionNotes(activeSong.key, presentation)} · ${activeSong.meter}` : "Práctica libre"}</span></div>
        <ThemeToggle/><button className={styles.fullscreenButton} onClick={fullscreen}>Pantalla completa</button>
      </header>
      <div className={styles.attemptStrip} aria-live="polite" data-testid="attempt-state" data-phase={attemptState.phase}>
        <strong>{attemptState.phase==="preparing" ? attemptState.remainingSeconds || "¡Ya!" : attemptState.phase==="running" ? attemptState.activeMs<750?"¡Ya!":"En práctica" : attemptState.phase==="paused" ? "En pausa" : attemptState.phase==="completed" ? "Pasada completada" : "Prepara tu piano y pulsa Empezar"}</strong>
        <span title="Excluye preparación y pausas">Práctica activa {Math.floor(attemptState.activeMs/60000)}:{String(Math.floor(attemptState.activeMs/1000)%60).padStart(2,"0")}</span>
        {runtimeSnapshot.preferences.visualCounter!==false && running && <span>Pulso {runtimeSnapshot.mode==="rhythm" ? rhythmState.beatInMeasure?.toFixed(1) : learningState.waitPosition?.beatInMeasure.toFixed(1) ?? snapshot.expectedEvent?.beat ?? 1}</span>}
      </div>
      {runtimeSnapshot.mode==="learning" && learningState.waitPosition?.silence && attemptState.phase==="running" && <p className={styles.silenceLine} role="status">{learningState.waitPosition.restarting?"Silencio interrumpido: suelta las teclas y repite el intervalo":"Silencio"} · {(learningState.waitPosition.remainingMs/1000).toFixed(1)} s{inputState.kind==="microphone"||runtimeSnapshot.preferences.respectRests===false?" · guía, no evaluado":""}</p>}
      {rhythmRest&&<p className={styles.silenceLine} role="status">{rhythmRest.total?"Silencio":"Silencio de una voz; las demás continúan"} · compás {rhythmState.measureIndex+1}{!rhythmRest.total||runtimeSnapshot.preferences.respectRests===false?" · guía, no evaluado":" · respeta las teclas en reposo"}</p>}
      {attemptState.error&&<p role="alert">{attemptState.error}</p>}
      <div className={styles.essentialControls} aria-label="Controles de práctica">
        <fieldset className={styles.viewSwitch}><legend className="sr-only">Vista</legend>{([["score","Partitura"],["cascade","Cascada"]] as const).map(([view,label]) => <button key={view} aria-pressed={presentation.view === view} onClick={() => notationPreferencesStore.setPreferences({view})}>{label}</button>)}</fieldset>
        {!presentation.concentration && !overlaySettings && <SegmentedControls snapshot={snapshot} session={session}/>}
        <button className={styles.primaryControl} aria-label={practiceButtonLabel} disabled={!score || (runtimeSnapshot.mode === "rhythm" && !rhythmState.midiConnected)} onClick={togglePractice}>{practiceButtonLabel}</button>
        <button ref={settingsButton} aria-label={presentation.settingsOpen ? "Ocultar ajustes" : "Mostrar ajustes"} aria-controls="practice-settings" aria-expanded={presentation.settingsOpen} onClick={() => setSettingsOpen(!presentation.settingsOpen)}><span className={styles.fullControlLabel} aria-hidden="true">{presentation.settingsOpen ? "Ocultar ajustes" : "Mostrar ajustes"}</span><span className={styles.compactControlLabel} aria-hidden="true">{presentation.settingsOpen ? "Cerrar ajustes" : "Ajustes"}</span></button>
        <button className={styles.concentrationButton} aria-label={presentation.concentration ? "Salir de concentración" : "Concentración"} aria-pressed={presentation.concentration} onClick={() => notationPreferencesStore.setPreferences({concentration:!presentation.concentration})}><span className={styles.fullControlLabel} aria-hidden="true">{presentation.concentration ? "Salir de concentración" : "Concentración"}</span><span className={styles.compactControlLabel} aria-hidden="true">{presentation.concentration ? "Salir" : "Enfocar"}</span></button>
        <NoteColorToggle/>{professorButton}<MusicalInputControls input={practiceRuntime.input} onMidiSettings={() => switchArea("settings")}/><OrientationToggle/>
      </div>
      <div className={styles.liveStatus}><MicrophoneStatusLine input={practiceRuntime.input} expectedNotes={snapshot.expectedEvent?.midiNumbers}/>{inputState.kind === "microphone" && runtimeSnapshot.mode === "rhythm" && <p>Ritmo permanece en pausa. <button onClick={()=>changeMode("learning")}>Usar Espera con micrófono</button></p>}{errors}{isScorePreparing(snapshot.status) && <p role="status">{preparationLabel(snapshot)}</p>}
        {importedRecord?.pendingReview && <div role="status">Pendiente de revisión: comprueba notas, octavas y manos. <button onClick={() => void saveImportedScore({...importedRecord,pendingReview:false}).then(record => {setImportedRecord(record); if (!settingsCoverMusic) practiceRuntime.learningController.setPaused(false);})}>He revisado las notas</button></div>}
        {runtimeSnapshot.mode === "learning" ? <PracticeStatus compact controller={practiceRuntime.learningController} onInteract={stopExample} expectedNoteLabels={noteLabels}/> : <RhythmPracticeStatus compact controller={practiceRuntime.rhythmController} expectedNoteLabels={noteLabels}/>}
        <span className={styles.positionLine} data-testid="score-position" title={currentPositionLabel(snapshot)}><span className="sr-only">{currentPositionLabel(snapshot)}</span><span aria-hidden="true">Compás {snapshot.expectedEvent?.displayMeasureNumber ?? rhythmState.displayMeasureNumber ?? "—"} · {Math.round((snapshot.position?.eventIndex ?? 0) / Math.max(1,snapshot.visibleTimeline.length) * 100)}%</span></span>
      </div>
      {(runtimeSnapshot.mode === "learning" ? learningState.completed : rhythmState.completed) && <button className={styles.feedbackSummaryLink} onClick={() => setFeedbackOpen(true)}>Ver resumen local y pedir feedback IA</button>}
      <div className={styles.practiceBody} data-panel-layout={overlaySettings ? "overlay" : "docked"}>
        <div ref={musicColumnRef} className={styles.musicColumn} inert={settingsCoverMusic}>
          {presentation.view === "cascade" && snapshot.document ? <CascadePracticeStage session={session} learning={practiceRuntime.learningController} rhythm={practiceRuntime.rhythmController} mode={runtimeSnapshot.mode} controller={midiController} keyboardStore={practiceRuntime.keyboardStore} variant={presentation.cascadeVariant} handsLayout={presentation.handsLayout} keyboardRange={presentation.keyboardRange} keyboardScale={presentation.keyboardScale} keyboardHeight={presentation.keyboardHeight} onKeyboardHeightChange={keyboardHeight => notationPreferencesStore.setPreferences({keyboardHeight})} anticipationBeats={presentation.anticipationBeats} perspectiveIntensity={presentation.perspectiveIntensity} expectedNoteLabels={noteLabels}/> : <>
            <div className={styles.scoreArea}>{snapshot.document ? <OsmdScoreView followOnAdvance={runtimeSnapshot.preferences.followOnAdvance??false} keyboardStore={practiceRuntime.keyboardStore} compact notationView={presentation.scoreLayout} score={snapshot.document.score} musicXml={snapshot.document.xml} expectedEvent={snapshot.expectedEvent} zoomPercent={snapshot.preferences.zoom} hand={snapshot.preferences.handFocus} onStatusChange={handleRendererStatus} playbackPositionSource={runtimeSnapshot.mode === "rhythm" ? practiceRuntime.rhythmController : waitPositionSource} feedbackSource={runtimeSnapshot.mode === "learning" ? practiceRuntime.learningController : rhythmFeedbackSource}/> : <div className={styles.emptyScore}><NoteIcon/><strong>Selecciona una canción para comenzar.</strong><button onClick={() => switchArea("learn")}>Explorar el recorrido</button></div>}</div>
            <div className={styles.keyboardArea}><KeyboardHeightDivider max={Math.max(80, Math.min(240, musicHeight - 220))} value={displayedKeyboardHeight} onChange={keyboardHeight => notationPreferencesStore.setPreferences({keyboardHeight})}/><VirtualKeyboard compact controller={midiController} store={practiceRuntime.keyboardStore} rangeMode={presentation.keyboardRange} onRangeModeChange={keyboardRange => notationPreferencesStore.setPreferences({keyboardRange})} scale={presentation.keyboardScale} keyHeight={displayedKeyboardHeight} {...(songRange ? {songRange} : {})} expectedNoteLabels={noteLabels}/></div>
          </>}
        </div>
        {settingsCoverMusic && <div className={styles.panelBackdrop} aria-hidden="true" onClick={() => setSettingsOpen(false)}/>}
        {presentation.settingsOpen && <aside ref={settingsPanelRef} id="practice-settings" className={styles.settingsPanel} aria-label="Ajustes de práctica" onKeyDown={event => { if (event.key === "Escape") {event.stopPropagation();setSettingsOpen(false);} }}>
          <div className={styles.settingsHeading}><h2>Ajustes de práctica</h2><p>{settingsCoverMusic ? "En pausa mientras el panel cubre las notas. Cierra los ajustes y pulsa Continuar." : "Personaliza tu espacio sin perder la posición."}</p></div>
          <div role="tablist" aria-label="Categorías de ajustes" className={styles.settingsTabs}>{([["practice","Práctica"],["view","Vista"],["keyboard","Teclado"],["advanced","Avanzado"]] as const).map(([tab,label]) => <button id={`tab-${tab}`} role="tab" key={tab} aria-selected={settingsTab===tab} tabIndex={settingsTab===tab ? 0 : -1} onKeyDown={event => { const tabs = ["practice","view","keyboard","advanced"] as const; const current = tabs.indexOf(tab); const next = event.key === "ArrowRight" ? (current+1)%4 : event.key === "ArrowLeft" ? (current+3)%4 : event.key === "Home" ? 0 : event.key === "End" ? 3 : -1; if (next < 0) return; event.preventDefault(); const selected = tabs[next]!; setSettingsTab(selected); document.getElementById(`tab-${selected}`)?.focus(); }} aria-controls={`settings-${tab}`} onClick={() => setSettingsTab(tab)}>{label}</button>)}</div>
          <div role="tabpanel" id={`settings-${settingsTab}`} aria-labelledby={`tab-${settingsTab}`} className={styles.settingsContent}>
            {settingsTab === "practice" && <>
              {inputState.kind === "microphone" && <MicrophoneSettings input={practiceRuntime.input}/>}
              {(overlaySettings || presentation.concentration) && <SegmentedControls snapshot={snapshot} session={session}/>}
              <button onClick={restartPractice}>Reiniciar ejercicio</button>
              <button disabled={attemptState.startedAtMs===null} onClick={()=>practiceRuntime.attempt.finish()}>Finalizar pasada</button>
              <label>Preparación en segundos<select aria-label="Cuenta atrás en segundos" value={[0,3,5,10].includes(runtimeSnapshot.preferences.preparationSeconds??3)?runtimeSnapshot.preferences.preparationSeconds??3:"custom"} onChange={event=>practiceRuntime.runtimeController.updatePreferences({preparationSeconds:event.target.value==="custom"?7:Number(event.target.value)})}><option value="0">Desactivada</option><option value="3">3 segundos</option><option value="5">5 segundos</option><option value="10">10 segundos</option><option value="custom">Personalizada</option></select></label>
              {![0,3,5,10].includes(runtimeSnapshot.preferences.preparationSeconds??3)&&<label>Segundos (1–60)<input type="number" min="1" max="60" value={runtimeSnapshot.preferences.preparationSeconds} onChange={event=>practiceRuntime.runtimeController.updatePreferences({preparationSeconds:Math.max(1,Number(event.target.value))})}/></label>}
              <label><input type="checkbox" checked={runtimeSnapshot.preferences.resumePreparation??false} onChange={event=>practiceRuntime.runtimeController.updatePreferences({resumePreparation:event.target.checked})}/>Cuenta previa al reanudar</label>
              <label><input type="checkbox" checked={runtimeSnapshot.preferences.visualCounter!==false} onChange={event=>practiceRuntime.runtimeController.updatePreferences({visualCounter:event.target.checked})}/>Contador visual</label>
              <label><input type="checkbox" checked={runtimeSnapshot.preferences.metronomeEnabled} disabled={inputState.kind==="microphone"} onChange={event=>void practiceRuntime.runtimeController.setMetronomeEnabled(event.target.checked)}/>Metrónomo</label>
              {inputState.kind==="microphone"&&<small>Usa el contador visual: los clics pueden confundirse con ataques del micrófono.</small>}
              <label><input type="checkbox" checked={runtimeSnapshot.preferences.respectRests!==false} onChange={event=>practiceRuntime.runtimeController.updatePreferences({respectRests:event.target.checked})}/>Respetar silencios</label>
              <label>Tolerancia de silencio (ms)<input type="number" min="0" max="250" step="10" value={runtimeSnapshot.preferences.restToleranceMs??80} onChange={event=>practiceRuntime.runtimeController.updatePreferences({restToleranceMs:Number(event.target.value)})}/></label>
              <label><input type="checkbox" checked={runtimeSnapshot.preferences.followOnAdvance??false} onChange={event=>practiceRuntime.runtimeController.updatePreferences({followOnAdvance:event.target.checked})}/>Recuperar seguimiento al siguiente avance</label>
              <label><input type="checkbox" checked={runtimeSnapshot.preferences.hideSettingsOnStart!==false} onChange={event=>practiceRuntime.runtimeController.updatePreferences({hideSettingsOnStart:event.target.checked})}/>Ocultar ajustes al empezar</label>
              {runtimeSnapshot.mode === "rhythm" && rhythmState.status !== "idle" && <button onClick={() => practiceRuntime.rhythmController.stopExercise()}>Detener ritmo</button>}
              <label>Modo<select aria-label="Modo de práctica" value={runtimeSnapshot.mode} onChange={event => changeMode(event.target.value as "learning"|"rhythm")}><option value="learning">Espera</option><option value="rhythm" disabled={inputState.kind === "microphone"}>Ritmo · MIDI</option></select></label>
              <label>Velocidad<select aria-label="Velocidad" disabled={rhythmState.status === "running" || rhythmState.status === "count-in" || rhythmState.counters.durationPending > 0} value={runtimeSnapshot.preferences.speedPercent} onChange={event => practiceRuntime.runtimeController.setSpeedPercent(Number(event.target.value))}>{[...new Set([25,50,60,75,80,90,100,110,120,150,runtimeSnapshot.preferences.speedPercent])].sort((a,b)=>a-b).map(speed=><option key={speed} value={speed}>{speed}%</option>)}</select></label>
              <button onClick={() => examplePlaying ? stopExample() : playExample()} disabled={!score}>{examplePlaying ? soundMode === "example" ? "Detener ejemplo" : "Detener acompañamiento" : "Escuchar ejemplo"}</button>
              <button disabled={snapshot.preferences.handFocus === "both"} onClick={playOtherHand}>Escuchar la otra mano</button>
              <small>El ejemplo y el acompañamiento no se cuentan como intentos.</small>
              <label>Fragmento<select aria-label="Fragmento de práctica" disabled={runtimeSnapshot.mode === "rhythm"} value={snapshot.range ? `${snapshot.range.startMeasure}-${snapshot.range.endMeasure}` : "all"} onChange={event => {const [start,end]=event.target.value.split("-").map(Number);session.setPracticeRange(event.target.value === "all" ? null : {startMeasure:start!,endMeasure:end!});}}><option value="all">Pieza completa</option>{activeSong?.fragments.map(fragment=><option key={fragment.startMeasure} value={`${fragment.startMeasure}-${fragment.endMeasure}`}>{fragment.label}</option>)}</select></label>
              {score && <div className={styles.rangeFields}><label>Desde compás<select aria-label="Inicio del fragmento" disabled={runtimeSnapshot.mode !== "learning"} value={snapshot.range?.startMeasure ?? 0} onChange={event => {const startMeasure=Number(event.target.value);session.setPracticeRange({startMeasure,endMeasure:Math.max(startMeasure,snapshot.range?.endMeasure ?? score.measures.length-1)});}}>{score.measures.map(measure=><option key={measure.id} value={measure.index}>{measure.displayNumber}</option>)}</select></label><label>Hasta compás<select aria-label="Final del fragmento" disabled={runtimeSnapshot.mode !== "learning"} value={snapshot.range?.endMeasure ?? score.measures.length-1} onChange={event => {const endMeasure=Number(event.target.value);session.setPracticeRange({startMeasure:Math.min(endMeasure,snapshot.range?.startMeasure ?? 0),endMeasure});}}>{score.measures.map(measure=><option key={measure.id} value={measure.index}>{measure.displayNumber}</option>)}</select></label></div>}
              <label className={styles.checkLabel}><input type="checkbox" checked={learningState.repeating} disabled={runtimeSnapshot.mode !== "learning"} onChange={event => practiceRuntime.learningController.setRepeat(event.target.checked)}/>Repetir fragmento</label>
              {runtimeSnapshot.mode === "rhythm" && <small>Ritmo evalúa la pieza completa. Usa Espera para repetir fragmentos.</small>}
            </>}
            {settingsTab === "view" && <>
              <NoteColorSettings/>
              <label>Nombres<select aria-label="Nombres de notas" value={presentation.names} onChange={event => notationPreferencesStore.setPreferences({names:event.target.value as "solfege"|"letters"})}><option value="solfege">Do–Re–Mi</option><option value="letters">C–D–E</option></select></label>
              <label className={styles.checkLabel}><input type="checkbox" aria-label="Mostrar octava" checked={presentation.showOctave} onChange={event => notationPreferencesStore.setPreferences({showOctave:event.target.checked})}/>Mostrar octava</label>
              <fieldset className={styles.variantChoices}><legend>Variante de cascada</legend>{([["classic","Clásica","▥"],["perspective","Perspectiva","◭"],["hands","Manos separadas","▥ ▥"]] as const).map(([cascadeVariant,label,preview])=><button key={cascadeVariant} aria-pressed={presentation.cascadeVariant===cascadeVariant} onClick={() => notationPreferencesStore.setPreferences({view:"cascade",cascadeVariant})}><span className={styles.variantPreview} aria-hidden="true">{preview}</span>{label}</button>)}</fieldset>
              <label>Anticipación: {presentation.anticipationBeats} pulsos<input type="range" aria-label="Anticipación de la cascada" min="4" max="12" step="1" value={presentation.anticipationBeats} onChange={event => notationPreferencesStore.setPreferences({anticipationBeats:Number(event.target.value)})}/></label>
              {presentation.cascadeVariant === "perspective" && <label>Profundidad<input type="range" aria-label="Intensidad de perspectiva" min="0" max="0.65" step="0.05" value={presentation.perspectiveIntensity} onChange={event => notationPreferencesStore.setPreferences({perspectiveIntensity:Number(event.target.value)})}/></label>}
              {presentation.cascadeVariant === "hands" && <label>Distribución de manos<select aria-label="Distribución de manos" value={presentation.handsLayout} onChange={event => notationPreferencesStore.setPreferences({handsLayout:event.target.value as "auto"|"columns"|"rows"})}><option value="auto">Automática</option><option value="columns">Lado a lado</option><option value="rows">Apiladas</option></select></label>}
              <label>Tamaño de partitura<select aria-label="Zoom del pentagrama" value={snapshot.preferences.zoom} onChange={event => session.setZoom(Number(event.target.value) as 80|100|120|140)}>{[80,100,120,140].map(zoom=><option key={zoom} value={zoom}>{zoom}%</option>)}</select></label>
              <label>Partitura<select aria-label="Distribución de la partitura" value={presentation.scoreLayout} onChange={event => notationPreferencesStore.setPreferences({scoreLayout:event.target.value as "horizontal"|"systems"})}><option value="horizontal">Horizontal</option><option value="systems">Por sistemas</option></select></label>
              <button onClick={fullscreen}>Pantalla completa</button><ThemeToggle/><button onClick={resetView}>Restablecer vista</button>
            </>}
            {settingsTab === "keyboard" && <>
              <label>Registro<select aria-label="Rango visible del teclado" value={presentation.keyboardRange} onChange={event => notationPreferencesStore.setPreferences({keyboardRange:event.target.value as "song"|"full"})}><option value="song">Automático · canción y mano</option><option value="full">88 teclas · La0–Do8</option></select></label>
              <label>Ancho de teclas<input type="range" aria-label="Tamaño del teclado" min="0.75" max="1.5" step="0.05" value={presentation.keyboardScale} onChange={event => notationPreferencesStore.setPreferences({keyboardScale:Number(event.target.value)})}/></label>
              <fieldset className={styles.heightPresets}><legend>Reparto del espacio</legend>{([[110,"Más notas"],[140,"Equilibrado"],[210,"Teclado grande"]] as const).map(([keyboardHeight,label])=><button key={keyboardHeight} aria-pressed={presentation.keyboardHeight===keyboardHeight} onClick={() => notationPreferencesStore.setPreferences({keyboardHeight})}>{label}</button>)}</fieldset>
              <label>Altura del teclado<input type="range" aria-label="Altura del teclado" min="80" max="240" step="5" value={presentation.keyboardHeight} onChange={event => notationPreferencesStore.setPreferences({keyboardHeight:Number(event.target.value)})}/></label>
              <p>El teclado es una guía visual de las 88 teclas. Desliza para recorrerlo; el rango no limita lo que recibe tu piano.</p>
              <p>◇ Esperada · ✓ Correcta · ✕ Incorrecta · S Pedal · ≈ Detectada por micrófono.</p>
            </>}
            {settingsTab === "advanced" && <>
              <PracticeModeControls runtime={practiceRuntime.runtimeController} rhythm={practiceRuntime.rhythmController} onModeChange={changeMode} preparationInSeconds/>
              {runtimeSnapshot.mode === "learning" && rendererStatus !== "error" && <ScoreNavigation snapshot={snapshot} session={session} onNavigate={()=>practiceRuntime.attempt.finish()}/>}
              <details><summary>Elegir ejercicio o importar</summary><BuiltInAndImportControls snapshot={snapshot} session={session} omrEnabled={capabilities.features?.omr === true}/></details>
              {score && importedRecord && <ImportedHandEditor key={score.id} score={score} onEditing={() => {stopExample();practiceRuntime.learningController.setPaused(true);practiceRuntime.rhythmController.pause();}} onSave={saveHands}/>}
              <button onClick={() => switchArea("library")}>Revisar mis partituras y manos</button>
              <button onClick={() => switchArea("settings")}>Ver diagnóstico MIDI</button>
              {score?.warnings.length ? <details><summary>Ver diagnóstico de partitura · {score.warnings.length} avisos</summary>{score.warnings.map((warning,index)=><p key={index}>{warning.message}</p>)}</details> : null}
            </>}
          </div>
        </aside>}
      </div>
    </>}
    <FeedbackHistoryPanel key={feedbackAttemptId??"latest"} selectedAttemptId={feedbackAttemptId} open={feedbackOpen} onClose={() => setFeedbackOpen(false)} recorder={practiceRuntime.history} onPracticeEvidence={practiceEvidence}/>
  </section>;
}
