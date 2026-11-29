import type {
  MidiController,
  MidiSnapshot,
} from "@/features/midi/application/midi-controller";
import type { MidiEvent, MidiNoteOnEvent } from "@/features/midi/domain";
import type {
  ScoreSession,
  ScoreSessionSnapshot,
} from "@/features/score/application/score-session";
import type { ExpectedEvent, Score } from "@/features/score/domain";
import type { PerformanceEvent } from "@/features/practice/domain/evaluation";
import {
  DurationTracker,
  type DurationAbortedAttack,
  type DurationMeasurement,
} from "@/features/practice/domain/duration-tracker";
import type {
  RhythmAttackEvaluation,
  RhythmEvaluation,
  RhythmMissedEvaluation,
  ScheduledRhythmNote,
} from "@/features/practice/domain/rhythm-evaluation";
import {
  RhythmEvaluator,
  type RhythmResolvedNoteState,
} from "@/features/practice/domain/rhythm-evaluator";
import { resolveRhythmPolicy } from "@/features/practice/domain/rhythm-policy";
import {
  buildRhythmTimeline,
  elapsedMsAtScoreBeat,
  scoreBeatAtElapsedMs,
  type RhythmBeatTick,
  type RhythmTimeline,
} from "@/features/practice/domain/rhythm-timeline";
import type { PracticePreferences } from "./practice-preferences";
import {
  PracticeClock,
  type MonotonicTimeSource,
  type PracticeClockSnapshot,
  type PracticeClockStatus,
} from "./practice-clock";
import type { Metronome } from "../infrastructure/web-audio-metronome";
import {buildSilenceTimeline,SilenceEvaluator,type SilenceMetrics} from "../domain/silence-timeline";

const WAKE_INTERVAL_MS = 50;
const AUDIO_LOOKAHEAD_MS = 120;
const FEEDBACK_DURATION_MS = 500;

type StoreListener = () => void;

type RhythmMidiSource = Pick<
  MidiController,
  "getSnapshot" | "subscribe" | "subscribeToEvents"
>;

type RhythmScoreSource = Pick<
  ScoreSession,
  | "getSnapshot"
  | "subscribe"
  | "restart"
  | "goToExpectedEventIndex"
>;

export interface RhythmWakeScheduler {
  schedule(callback: () => void, delayMs: number): () => void;
}

export interface RhythmKeyboardFeedback {
  setExpectedNotes(noteNumbers: readonly number[]): void;
  setEvaluationFeedback(
    correctNoteNumbers: readonly number[],
    incorrectNoteNumbers: readonly number[],
  ): void;
}

export interface RhythmPracticeControllerDependencies {
  readonly midiController: RhythmMidiSource;
  readonly scoreSession: RhythmScoreSource;
  readonly preferences: PracticePreferences;
  readonly metronome: Metronome;
  readonly keyboard?: RhythmKeyboardFeedback;
  readonly timeSource?: MonotonicTimeSource;
  readonly scheduler?: RhythmWakeScheduler;
}

export interface RhythmPracticeCounters {
  readonly correctPitch: number;
  readonly incorrectPitch: number;
  readonly extraNotes: number;
  readonly missedNotes: number;
  readonly expectedNotes: number;
  readonly early: number;
  readonly onTime: number;
  readonly late: number;
  readonly durationShort: number;
  readonly durationOk: number;
  readonly durationLong: number;
  readonly durationPending: number;
  readonly noteAccuracy: number | null;
  readonly rhythmScore: number | null;
  readonly durationScore: number | null;
}

export type RhythmLiveFeedback =
  | Readonly<{ readonly kind: "attack"; readonly result: RhythmAttackEvaluation }>
  | Readonly<{ readonly kind: "missed"; readonly result: RhythmMissedEvaluation }>
  | Readonly<{ readonly kind: "duration"; readonly result: DurationMeasurement }>;

export interface RhythmPracticeSnapshot {
  readonly silenceMetrics?: SilenceMetrics;
  readonly mode: "rhythm";
  readonly status: PracticeClockStatus;
  readonly started: boolean;
  readonly rendererReady: boolean;
  readonly midiConnected: boolean;
  readonly canStart: boolean;
  readonly completed: boolean;
  readonly runId: string;
  readonly preferences: PracticePreferences;
  readonly originalBpm: number | null;
  readonly effectiveBpm: number | null;
  readonly scoreElapsedMs: number;
  readonly scoreBeat: number;
  readonly measureIndex: number;
  readonly displayMeasureNumber: string | null;
  readonly beatInMeasure: number;
  readonly countInRemaining: number;
  readonly currentExpectedEventId: string | null;
  readonly expectedMidiNumbers: readonly number[];
  readonly evaluations: readonly RhythmEvaluation[];
  readonly performanceEvents: readonly PerformanceEvent[];
  readonly durations: readonly DurationMeasurement[];
  readonly lastFeedback: RhythmLiveFeedback | null;
  readonly metronomeReady: boolean | null;
  readonly metronomeTickCount: number;
  readonly metronomeBeat: number | null;
  readonly metronomeAccent: boolean;
  readonly autoPausedByDisconnect: boolean;
  readonly storageWarning: string | null;
  readonly counters: RhythmPracticeCounters;
}

export interface RhythmScoreFeedbackSnapshot {
  readonly performanceEvents: readonly PerformanceEvent[];
  readonly currentExpectedEventId: string | null;
  readonly correctNoteIds: readonly string[];
  readonly hasIncorrectScoreFeedback: boolean;
  readonly lastResult: { readonly type: string } | null;
}

const EMPTY_NUMBERS: readonly number[] = Object.freeze([]);
const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const EMPTY_EVALUATIONS: readonly RhythmEvaluation[] = Object.freeze([]);
const EMPTY_PERFORMANCE_EVENTS: readonly PerformanceEvent[] = Object.freeze([]);
const EMPTY_DURATIONS: readonly DurationMeasurement[] = Object.freeze([]);

const EMPTY_COUNTERS: RhythmPracticeCounters = Object.freeze({
  correctPitch: 0,
  incorrectPitch: 0,
  extraNotes: 0,
  missedNotes: 0,
  expectedNotes: 0,
  early: 0,
  onTime: 0,
  late: 0,
  durationShort: 0,
  durationOk: 0,
  durationLong: 0,
  durationPending: 0,
  noteAccuracy: null,
  rhythmScore: null,
  durationScore: null,
});

const INITIAL_FEEDBACK_SNAPSHOT: RhythmScoreFeedbackSnapshot = Object.freeze({
  performanceEvents: EMPTY_PERFORMANCE_EVENTS,
  currentExpectedEventId: null,
  correctNoteIds: EMPTY_STRINGS,
  hasIncorrectScoreFeedback: false,
  lastResult: null,
});

export const INITIAL_RHYTHM_PRACTICE_SNAPSHOT: RhythmPracticeSnapshot =
  Object.freeze({
    mode: "rhythm",
    status: "idle",
    started: false,
    rendererReady: false,
    midiConnected: false,
    canStart: false,
    completed: false,
    runId: "rhythm-0",
    preferences: Object.freeze({
      mode: "rhythm",
      speedPercent: 100,
      metronomeEnabled: false,
      metronomeVolume: 0.65,
      countInEnabled: true,
      timingPreset: "normal",
    }),
    originalBpm: null,
    effectiveBpm: null,
    scoreElapsedMs: 0,
    scoreBeat: 0,
    measureIndex: -1,
    displayMeasureNumber: null,
    beatInMeasure: 1,
    countInRemaining: 0,
    currentExpectedEventId: null,
    expectedMidiNumbers: EMPTY_NUMBERS,
    evaluations: EMPTY_EVALUATIONS,
    performanceEvents: EMPTY_PERFORMANCE_EVENTS,
    durations: EMPTY_DURATIONS,
    lastFeedback: null,
    metronomeReady: null,
    metronomeTickCount: 0,
    metronomeBeat: null,
    metronomeAccent: false,
    autoPausedByDisconnect: false,
    storageWarning: null,
    counters: EMPTY_COUNTERS,
  });

const browserTime: MonotonicTimeSource = Object.freeze({
  now: () => globalThis.performance?.now() ?? Date.now(),
});

const browserScheduler: RhythmWakeScheduler = Object.freeze({
  schedule(callback: () => void, delayMs: number) {
    const timeout = globalThis.setTimeout(callback, delayMs);
    return () => globalThis.clearTimeout(timeout);
  },
});

function operationalMidi(snapshot: MidiSnapshot): boolean {
  return (
    snapshot.status === "connected" &&
    snapshot.activeInput?.state === "connected" &&
    snapshot.activeInput.connection === "open" &&
    snapshot.listenerActive
  );
}

function immutableNumbers(values: Iterable<number>): readonly number[] {
  return Object.freeze([...new Set(values)].sort((left, right) => left - right));
}

function immutableStrings(values: Iterable<string>): readonly string[] {
  return Object.freeze([...new Set(values)]);
}

function physicalKey(channel: number, note: number): string {
  return `${String(channel)}:${String(note)}`;
}

function validMidiTimestamp(event: MidiEvent, fallback: number): number {
  if (event.timestamp !== null && Number.isFinite(event.timestamp)) {
    return Math.max(0, event.timestamp);
  }
  if (event.observedAt !== null && Number.isFinite(event.observedAt)) {
    return Math.max(0, event.observedAt);
  }
  return Math.max(0, fallback);
}

/**
 * Builds one playable target per event and physical pitch. MusicXML can carry
 * the same unison in several voices/staves, but a piano exposes only one key;
 * all equivalent heads therefore share one attack and the longest duration.
 */
export function buildRhythmSchedule(
  timeline: RhythmTimeline,
): readonly ScheduledRhythmNote[] {
  return Object.freeze(
    timeline.expectedEvents.flatMap((timedEvent) => {
      const physicalTargets = new Map<
        number,
        {
          scoreNoteIds: string[];
          expectedDurationMs: number;
        }
      >();
      for (const note of timedEvent.notes) {
        const target = physicalTargets.get(note.midiNumber);
        if (target === undefined) {
          physicalTargets.set(note.midiNumber, {
            scoreNoteIds: [note.noteId],
            expectedDurationMs: note.durationMs,
          });
        } else {
          target.scoreNoteIds.push(note.noteId);
          target.expectedDurationMs = Math.max(
            target.expectedDurationMs,
            note.durationMs,
          );
        }
      }
      return [...physicalTargets.entries()].map(([midiNumber, target]) => {
          const scoreNoteId = target.scoreNoteIds[0];
          if (scoreNoteId === undefined) {
            throw new Error("A rhythm target requires at least one score note");
          }
          return Object.freeze({
            expectedEventId: timedEvent.event.id,
            scoreNoteId,
            scoreNoteIds: Object.freeze([...target.scoreNoteIds]),
            midiNumber,
            expectedOnsetMs:
              timedEvent.onsetElapsedMs - timeline.scoreStartElapsedMs,
            expectedDurationMs: target.expectedDurationMs,
          });
        });
    }),
  );
}

function buildEvaluationTimeline(
  score: Score,
  expectedEvents: readonly ExpectedEvent[],
  preferences: PracticePreferences,
): RhythmTimeline {
  const options = {
    speedPercent: preferences.speedPercent,
    countIn: preferences.countInEnabled,
  } as const;
  const base = buildRhythmTimeline(score, expectedEvents, options);
  const policy = resolveRhythmPolicy(preferences.timingPreset);
  const evaluationDeadlineMs = buildRhythmSchedule(base).reduce(
    (latest, note) =>
      Math.max(
        latest,
        note.expectedOnsetMs + policy.associationWindowMs + 1,
        note.expectedOnsetMs +
          note.expectedDurationMs * policy.duration.maximumRatio +
          1,
      ),
    base.scoreDurationMs,
  );
  const completionTailMs = Math.max(
    0,
    evaluationDeadlineMs - base.scoreDurationMs,
  );
  return completionTailMs === 0
    ? base
    : buildRhythmTimeline(score, expectedEvents, {
        ...options,
        completionTailMs,
      });
}

function timingScore(
  evaluations: readonly RhythmEvaluation[],
  toleranceMs: number,
  associationMs: number,
): number | null {
  const values: number[] = [];
  for (const evaluation of evaluations) {
    if (evaluation.type === "missed") {
      values.push(...evaluation.midiNumbers.map(() => 0));
      continue;
    }
    if (
      evaluation.pitchResult !== "correct" ||
      evaluation.timingOffsetMs === null
    ) {
      continue;
    }
    const distance = Math.abs(evaluation.timingOffsetMs);
    values.push(
      distance <= toleranceMs
        ? 1
        : Math.max(
            0,
            1 -
              (distance - toleranceMs) /
                Math.max(1, associationMs - toleranceMs),
          ),
    );
  }
  return values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function soundingDurationScore(
  durations: readonly DurationMeasurement[],
  missedNotes: number,
): number | null {
  const values = durations.flatMap((duration) =>
    duration.expectedDurationMs === null
      ? []
      : [
          Math.min(
            duration.effectiveSoundingDurationMs,
            duration.expectedDurationMs,
          ) /
            Math.max(
              duration.effectiveSoundingDurationMs,
              duration.expectedDurationMs,
            ),
        ],
  );
  values.push(...Array.from({ length: missedNotes }, () => 0));
  return values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function eventForId(
  snapshot: ScoreSessionSnapshot,
  eventId: string | null,
): ExpectedEvent | null {
  return eventId === null
    ? null
    : snapshot.visibleTimeline.find((event) => event.id === eventId) ?? null;
}

/**
 * Rhythm-mode orchestration. One wake-loop derives every boundary from the
 * timer-free PracticeClock; MIDI evaluation remains synchronous and React is
 * only an observer of immutable snapshots.
 */
export class RhythmPracticeController {
  private readonly listeners = new Set<StoreListener>();
  private readonly feedbackListeners = new Set<StoreListener>();
  private readonly timeSource: MonotonicTimeSource;
  private readonly scheduler: RhythmWakeScheduler;
  private preferences: PracticePreferences;
  private snapshot: RhythmPracticeSnapshot;
  private feedbackSnapshot = INITIAL_FEEDBACK_SNAPSHOT;
  private timeline: RhythmTimeline | null = null;
  private clock: PracticeClock | null = null;
  private silenceEvaluator:SilenceEvaluator|null=null;
  private evaluator: RhythmEvaluator | null = null;
  private durationTracker: DurationTracker;
  private evaluations: RhythmEvaluation[] = [];
  private performanceEvents: PerformanceEvent[] = [];
  private durations: DurationMeasurement[] = [];
  private readonly heldPhysicalKeys = new Set<string>();
  private readonly correctFeedback = new Map<number, number>();
  private readonly incorrectFeedback = new Map<number, number>();
  private readonly correctNoteFeedback = new Map<string, number>();
  private feedbackExpectedEventId: string | null = null;
  private lastFeedback: RhythmLiveFeedback | null = null;
  private scheduledAudioTicks = new Set<number>();
  private logicalTickIndex = -1;
  private cursorEventIndex = -1;
  private metronomeTickCount = 0;
  private metronomeBeat: number | null = null;
  private metronomeAccent = false;
  private metronomeReady: boolean | null = null;
  private runSequence = 0;
  private rendererReady = false;
  private midiConnected = false;
  private midiInputEnabled = true;
  private autoPausedByDisconnect = false;
  private documentIdentity: ScoreSessionSnapshot["document"] = null;
  private handFocus: ScoreSessionSnapshot["preferences"]["handFocus"] | null =
    null;
  private storageWarning: string | null = null;
  private cancelWake: (() => void) | null = null;
  private unsubscribeMidiEvents: (() => void) | null = null;
  private unsubscribeMidiSnapshot: (() => void) | null = null;
  private unsubscribeScore: (() => void) | null = null;
  private started = false;
  private startRequestSequence = 0;

  constructor(
    private readonly dependencies: RhythmPracticeControllerDependencies,
  ) {
    this.timeSource = dependencies.timeSource ?? browserTime;
    this.scheduler = dependencies.scheduler ?? browserScheduler;
    this.preferences = Object.freeze({ ...dependencies.preferences });
    this.durationTracker = new DurationTracker(this.preferences.timingPreset);
    this.snapshot = Object.freeze({
      ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT,
      preferences: this.preferences,
    });
  }

  readonly subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): RhythmPracticeSnapshot => this.snapshot;
  /** Read the existing transport for animation; never advance the evaluator. */
  readonly getPresentationPosition = () => this.clock?.snapshot().position ?? null;
  readonly getServerSnapshot = (): RhythmPracticeSnapshot =>
    INITIAL_RHYTHM_PRACTICE_SNAPSHOT;

  readonly subscribeFeedback = (listener: StoreListener): (() => void) => {
    this.feedbackListeners.add(listener);
    return () => this.feedbackListeners.delete(listener);
  };

  readonly getFeedbackSnapshot = (): RhythmScoreFeedbackSnapshot =>
    this.feedbackSnapshot;
  readonly getServerFeedbackSnapshot = (): RhythmScoreFeedbackSnapshot =>
    INITIAL_FEEDBACK_SNAPSHOT;

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.unsubscribeScore = this.dependencies.scoreSession.subscribe(
      this.handleScoreSnapshot,
    );
    this.unsubscribeMidiSnapshot = this.dependencies.midiController.subscribe(
      this.handleMidiSnapshot,
    );
    this.unsubscribeMidiEvents =
      this.dependencies.midiController.subscribeToEvents(this.handleMidiEvent);
    this.syncMidiSnapshot();
    this.syncScoreSnapshot();
    this.publish();
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    this.started = false;
    this.startRequestSequence += 1;
    this.unsubscribeMidiEvents?.();
    this.unsubscribeMidiEvents = null;
    this.unsubscribeMidiSnapshot?.();
    this.unsubscribeMidiSnapshot = null;
    this.unsubscribeScore?.();
    this.unsubscribeScore = null;
    this.cancelWakeLoop();
    this.dependencies.metronome.silence();
    this.clock?.stop();
    this.markAbortedDurations(this.durationTracker.reset());
    this.heldPhysicalKeys.clear();
    this.clearFeedback();
  }

  setRendererReady(ready: boolean): void {
    if (this.rendererReady === ready) {
      return;
    }
    this.rendererReady = ready;
    if (!ready) {
      this.startRequestSequence += 1;
    }
    this.publish();
  }

  setStorageWarning(warning: string | null): void {
    this.storageWarning = warning;
    this.publish();
  }

  setPreferences(preferences: PracticePreferences): void {
    const previous = this.preferences;
    this.preferences = Object.freeze({ ...preferences, mode: "rhythm" });
    if (
      previous.timingPreset !== this.preferences.timingPreset ||
      previous.speedPercent !== this.preferences.speedPercent ||
      previous.countInEnabled !== this.preferences.countInEnabled
    ) {
      const status = this.clock?.snapshot().status ?? "idle";
      if (status === "idle" || status === "completed") {
        this.configureFromScore();
      } else if (
        status === "paused" &&
        this.durationTracker.getActiveCount() === 0
      ) {
        this.reconfigurePausedTimeline();
      }
    }
    if (!this.preferences.metronomeEnabled) {
      this.dependencies.metronome.silence();
      this.scheduledAudioTicks.clear();
    }
    this.publish();
  }

  async prepareMetronomeFromUserGesture(): Promise<boolean> {
    this.metronomeReady = await this.dependencies.metronome.prepareFromUserGesture();
    this.publish();
    return this.metronomeReady;
  }

  async startExercise(prepared = false): Promise<boolean> {
    const requestSequence = ++this.startRequestSequence;
    if (!this.started || !this.canStart()) {
      this.publish();
      return false;
    }
    if (this.preferences.metronomeEnabled && !prepared) {
      await this.prepareMetronomeFromUserGesture();
    }
    if (
      requestSequence !== this.startRequestSequence ||
      !this.started ||
      !this.canStart()
    ) {
      this.publish();
      return false;
    }
    this.dependencies.scoreSession.restart();
    this.configureFromScore();
    if(prepared && this.timeline){
      const score=this.dependencies.scoreSession.getSnapshot();
      if(score.document){this.timeline=buildRhythmTimeline(score.document.score,score.visibleTimeline,{speedPercent:this.preferences.speedPercent,countIn:false,completionTailMs:this.timeline.completionTailMs});this.clock=new PracticeClock(this.timeline,this.timeSource);}
    }
    const clock = this.clock;
    if (clock === null || this.timeline === null || this.evaluator === null) {
      return false;
    }
    this.runSequence += 1;
    const scoreState=this.dependencies.scoreSession.getSnapshot();
    this.silenceEvaluator=scoreState.document?new SilenceEvaluator(buildSilenceTimeline(scoreState.document.score,scoreState.preferences.handFocus).spans.map(span=>({id:span.id,measureIndex:span.measureIndex,total:span.total,startMs:elapsedMsAtScoreBeat(this.timeline!,span.startBeat)-this.timeline!.scoreStartElapsedMs,endMs:elapsedMsAtScoreBeat(this.timeline!,span.endBeat)-this.timeline!.scoreStartElapsedMs})),this.preferences.respectRests!==false,true,this.preferences.restToleranceMs??80):null;
    this.evaluations = [];
    this.performanceEvents = [];
    this.durations = [];
    this.evaluator.reset();
    this.durationTracker.reset();
    this.seedDurationPedalState();
    this.heldPhysicalKeys.clear();
    for(const key of this.dependencies.midiController.getSnapshot().pressedNotes){this.heldPhysicalKeys.add(physicalKey(key.channel-1,key.noteNumber));this.silenceEvaluator?.key("on",key.channel-1,key.noteNumber,-1);}
    this.clearFeedback(false);
    this.scheduledAudioTicks.clear();
    this.logicalTickIndex = -1;
    this.cursorEventIndex = -1;
    this.metronomeTickCount = 0;
    this.metronomeBeat = null;
    this.metronomeAccent = false;
    this.autoPausedByDisconnect = false;
    clock.restart();
    this.processWake();
    return true;
  }

  pause(): void {
    const clock = this.clock;
    if (clock === null || !["running", "count-in"].includes(clock.snapshot().status)) {
      return;
    }
    const at=clock.snapshot().position.scoreElapsedMs;
    for(const key of this.heldPhysicalKeys){const [channel,note]=key.split(":").map(Number);this.silenceEvaluator?.key("off",channel!,note!,at);}
    clock.pause();
    this.cancelWakeLoop();
    this.dependencies.metronome.silence();
    this.scheduledAudioTicks.clear();
    this.publish();
  }

  resume(): void {
    const clock = this.clock;
    if (clock === null || clock.snapshot().status !== "paused") {
      return;
    }
    this.autoPausedByDisconnect = false;
    const at=clock.snapshot().elapsedMs-(this.timeline?.scoreStartElapsedMs??0);
    for(const key of this.heldPhysicalKeys){const [channel,note]=key.split(":").map(Number);this.silenceEvaluator?.key("off",channel!,note!,at);}
    this.heldPhysicalKeys.clear();
    for(const key of this.dependencies.midiController.getSnapshot().pressedNotes){this.heldPhysicalKeys.add(physicalKey(key.channel-1,key.noteNumber));this.silenceEvaluator?.key("on",key.channel-1,key.noteNumber,at);}
    clock.resume();
    this.scheduledAudioTicks.clear();
    this.processWake();
  }

  stopExercise(): void {
    this.startRequestSequence += 1;
    this.cancelWakeLoop();
    this.dependencies.metronome.silence();
    this.clock?.stop();
    this.markAbortedDurations(this.durationTracker.reset());
    this.heldPhysicalKeys.clear();
    this.clearFeedback(false);
    this.dependencies.scoreSession.restart();
    this.publishFeedback();
    this.publish();
  }

  async restartExercise(): Promise<boolean> {
    this.stopExercise();
    return this.startExercise();
  }

  private readonly handleScoreSnapshot = (): void => {
    if (this.started) {
      this.syncScoreSnapshot();
    }
  };

  private readonly handleMidiSnapshot = (): void => {
    if (this.started) {
      this.syncMidiSnapshot();
    }
  };

  setMidiInputEnabled(enabled: boolean): void {
    if (enabled === this.midiInputEnabled) return;
    this.pause();
    this.midiInputEnabled = enabled;
    this.heldPhysicalKeys.clear();
    this.markAbortedDurations(this.durationTracker.disconnect());
    this.syncMidiSnapshot();
  }

  private readonly handleMidiEvent = (event: MidiEvent): void => {
    if (!this.started || !this.midiInputEnabled || this.clock === null) {
      return;
    }
    this.updatePhysicalLatch(event);
    const clockSnapshot = this.clock.snapshot();
    const midiAt = validMidiTimestamp(event, clockSnapshot.nowMs);
    const position = this.clock.scoreTimeAt(midiAt);
    const musicalTimeMs = Math.max(0, position.scoreElapsedMs);
    const activeEvaluation =
      midiAt >= (clockSnapshot.startedAtMs ?? Infinity) && !this.clock.wasPausedAt(midiAt) &&
      (clockSnapshot.status === "running" ||
        clockSnapshot.status === "completed") &&
      position.phase === "score";
    if(activeEvaluation&&(event.type==="note-on"||event.type==="note-off"))this.silenceEvaluator?.key(event.type==="note-on"&&event.velocity>0?"on":"off",event.channel,event.note,musicalTimeMs);

    if (event.type === "system-realtime" && event.realtimeType === "reset") {
      this.markAbortedDurations(this.durationTracker.reset());
      this.publish();
      return;
    }

    if (event.type === "note-on" && event.velocity > 0) {
      const key = physicalKey(event.channel, event.note);
      if (!this.heldPhysicalKeys.has(key)) {
        this.heldPhysicalKeys.add(key);
        if (activeEvaluation) {
          this.evaluateAttack(event, musicalTimeMs, clockSnapshot.nowMs);
        }
      }
      return;
    }

    // Control changes must reach the tracker even before the first attack.
    // In particular, pianists commonly press sustain just before playing; if
    // CC64 were gated on an already-active note, that pedal state would be
    // lost and the following Note Off would incorrectly end the sound.
    const measurements = this.durationTracker.handleMidiEvent(
      event,
      musicalTimeMs,
    );
    this.applyDurations(measurements, clockSnapshot.nowMs);
  };

  private updatePhysicalLatch(event: MidiEvent): void {
    if (
      event.type === "note-off" ||
      (event.type === "note-on" && event.velocity === 0)
    ) {
      this.heldPhysicalKeys.delete(physicalKey(event.channel, event.note));
      return;
    }
    if (event.type === "system-realtime" && event.realtimeType === "reset") {
      this.heldPhysicalKeys.clear();
      return;
    }
    if (
      event.type === "control-change" &&
      (event.controller === 120 || event.controller === 123)
    ) {
      const prefix = `${String(event.channel)}:`;
      for (const key of this.heldPhysicalKeys) {
        if (key.startsWith(prefix)) {
          this.heldPhysicalKeys.delete(key);
        }
      }
    }
  }

  private evaluateAttack(
    event: MidiNoteOnEvent,
    musicalTimeMs: number,
    nowMs: number,
  ): void {
    const evaluator = this.evaluator;
    if (evaluator === null) {
      return;
    }
    const result = evaluator.evaluateAttack({
      midiNumber: event.note,
      channel: event.channel,
      velocity: event.velocity,
      actualOnsetMs: musicalTimeMs,
    });
    this.evaluations.push(result);
    const scoreSnapshot = this.dependencies.scoreSession.getSnapshot();
    const expectedEvent = eventForId(scoreSnapshot, result.expectedEventId);
    const sequence = this.performanceEvents.length + 1;
    this.performanceEvents.push(
      Object.freeze({
        id: `rhythm-${String(this.runSequence)}/performance/${String(sequence)}`,
        runId: `rhythm-${String(this.runSequence)}`,
        sequence,
        generation: this.runSequence,
        scoreId: scoreSnapshot.document?.score.id ?? "unknown-score",
        expectedEventId: result.expectedEventId ?? "unmatched",
        expectedNoteIds: Object.freeze([...(expectedEvent?.noteIds ?? [])]),
        midiNumber: event.note,
        channel: event.channel,
        velocity: event.velocity,
        classification: result.pitchResult,
        completesEvent:
          result.pitchResult === "correct" &&
          (result.chord === null ||
            result.chord.matchedNoteCount === result.chord.expectedNoteCount),
        midiTimestamp: event.timestamp,
        observedAt: event.observedAt,
        evaluatedAt: musicalTimeMs,
        latencyMs: event.latencyMs,
        practiceMode: "rhythm",
        rhythmEvaluationId: result.id,
        scoreNoteId: result.scoreNoteId,
        pitchResult: result.pitchResult,
        expectedOnsetMs: result.expectedOnsetMs,
        actualAttackMs: result.actualOnsetMs,
        timingOffsetMs: result.timingOffsetMs,
        timingResult: result.timingResult ?? "not-evaluated",
        expectedDurationMs: result.expectedDurationMs,
        physicalKeyDurationMs: null,
        effectiveSoundingDurationMs: null,
        durationResult:
          result.pitchResult === "correct" ? "pending" : "not-evaluated",
      }),
    );
    this.lastFeedback = Object.freeze({ kind: "attack", result });
    if (result.pitchResult === "correct") {
      this.correctFeedback.set(event.note, nowMs + FEEDBACK_DURATION_MS);
      for (const scoreNoteId of result.scoreNoteIds) {
        this.correctNoteFeedback.set(
          scoreNoteId,
          nowMs + FEEDBACK_DURATION_MS,
        );
      }
      this.feedbackExpectedEventId = result.expectedEventId;
      const measurements = this.durationTracker.handleMidiEvent(
        event,
        musicalTimeMs,
        {
          attackId: result.id,
          expectedEventId: result.expectedEventId,
          scoreNoteId: result.scoreNoteId,
          expectedDurationMs: result.expectedDurationMs,
        },
      );
      this.applyDurations(measurements, nowMs, false);
    } else {
      this.incorrectFeedback.set(event.note, nowMs + FEEDBACK_DURATION_MS);
      this.feedbackExpectedEventId = result.expectedEventId;
    }
    this.publishFeedback();
    this.publish();
  }

  private applyDurations(
    measurements: readonly DurationMeasurement[],
    nowMs: number,
    publish = true,
  ): void {
    if (measurements.length === 0) {
      return;
    }
    this.durations.push(...measurements);
    const measurementByAttack = new Map(
      measurements.map((measurement) => [measurement.attackId, measurement]),
    );
    this.performanceEvents = this.performanceEvents.map((event) => {
      const measurement =
        event.rhythmEvaluationId === null
          ? undefined
          : measurementByAttack.get(event.rhythmEvaluationId);
      return measurement === undefined
        ? event
        : Object.freeze({
            ...event,
            physicalKeyDurationMs: measurement.physicalKeyDurationMs,
            effectiveSoundingDurationMs:
              measurement.effectiveSoundingDurationMs,
            durationResult: measurement.durationResult ?? "not-evaluated",
          });
    });
    const result = measurements.at(-1);
    if (result !== undefined) {
      this.lastFeedback = Object.freeze({ kind: "duration", result });
      this.correctFeedback.set(result.midiNumber, nowMs + FEEDBACK_DURATION_MS);
    }
    if (publish) {
      this.publishFeedback();
      this.publish();
    }
  }

  private markAbortedDurations(
    aborted: readonly DurationAbortedAttack[],
  ): void {
    if (aborted.length === 0) {
      return;
    }
    const attackIds = new Set(aborted.map((attack) => attack.attackId));
    this.performanceEvents = this.performanceEvents.map((event) =>
      event.rhythmEvaluationId !== null &&
      attackIds.has(event.rhythmEvaluationId)
        ? Object.freeze({ ...event, durationResult: "not-evaluated" as const })
        : event,
    );
  }

  private syncMidiSnapshot(): void {
    const connected = this.midiInputEnabled && operationalMidi(this.dependencies.midiController.getSnapshot());
    if (connected === this.midiConnected) {
      return;
    }
    this.midiConnected = connected;
    this.heldPhysicalKeys.clear();
    if (!connected) {
      this.startRequestSequence += 1;
      this.markAbortedDurations(this.durationTracker.disconnect());
      const status = this.clock?.snapshot().status;
      if (status === "running" || status === "count-in") {
        this.clock?.pause();
        this.autoPausedByDisconnect = true;
        this.cancelWakeLoop();
        this.dependencies.metronome.silence();
        this.scheduledAudioTicks.clear();
      }
    }
    this.publish();
  }

  private syncScoreSnapshot(): void {
    const score = this.dependencies.scoreSession.getSnapshot();
    const documentChanged = score.document !== this.documentIdentity;
    const handChanged = score.preferences.handFocus !== this.handFocus;
    this.documentIdentity = score.document;
    this.handFocus = score.preferences.handFocus;
    if (documentChanged || handChanged || this.timeline === null) {
      const active = this.clock?.snapshot().status;
      if (active === "running" || active === "count-in" || active === "paused") {
        this.stopExercise();
      }
      this.configureFromScore();
    }
    this.publish();
  }

  private configureFromScore(): void {
    const scoreSnapshot = this.dependencies.scoreSession.getSnapshot();
    const score = scoreSnapshot.document?.score;
    if (score === undefined || scoreSnapshot.status !== "ready") {
      this.timeline = null;
      this.clock = null;
      this.evaluator = null;
      this.durationTracker.reset();
      this.clearFeedback(false);
      this.publishFeedback();
      return;
    }
    const timeline = buildEvaluationTimeline(
      score,
      scoreSnapshot.visibleTimeline,
      this.preferences,
    );
    this.timeline = timeline;
    this.clock = new PracticeClock(timeline, this.timeSource);
    this.evaluator = new RhythmEvaluator(
      buildRhythmSchedule(timeline),
      this.preferences.timingPreset,
    );
    this.durationTracker = new DurationTracker(this.preferences.timingPreset);
    this.evaluations = [];
    this.performanceEvents = [];
    this.durations = [];
    this.cursorEventIndex = -1;
    this.logicalTickIndex = -1;
    this.scheduledAudioTicks.clear();
    this.clearFeedback(false);
    this.publishFeedback();
  }

  private reconfigurePausedTimeline(): void {
    const scoreSnapshot = this.dependencies.scoreSession.getSnapshot();
    const score = scoreSnapshot.document?.score;
    const previousTimeline = this.timeline;
    const clock = this.clock;
    if (
      score === undefined ||
      scoreSnapshot.status !== "ready" ||
      previousTimeline === null ||
      clock === null ||
      clock.snapshot().status !== "paused"
    ) {
      return;
    }

    const timeline = buildEvaluationTimeline(
      score,
      scoreSnapshot.visibleTimeline,
      this.preferences,
    );
    const evaluator = new RhythmEvaluator(
      buildRhythmSchedule(timeline),
      this.preferences.timingPreset,
    );
    const resolved = this.evaluations.flatMap<RhythmResolvedNoteState>(
      (evaluation) => {
        if (evaluation.type === "missed") {
          return evaluation.scoreNoteIds.map((scoreNoteId) => ({
            scoreNoteId,
            status: "missed" as const,
            attackMs: null,
          }));
        }
        if (
          evaluation.pitchResult !== "correct" ||
          evaluation.scoreNoteId === null
        ) {
          return [];
        }
        const scoreBeat = scoreBeatAtElapsedMs(
          previousTimeline,
          previousTimeline.scoreStartElapsedMs + evaluation.actualOnsetMs,
        );
        return evaluation.scoreNoteIds.map((scoreNoteId) => ({
            scoreNoteId,
            status: "matched" as const,
            attackMs: Math.max(
              0,
              elapsedMsAtScoreBeat(timeline, scoreBeat) -
                timeline.scoreStartElapsedMs,
            ),
          }));
      },
    );
    evaluator.restoreResolvedNotes(resolved, this.evaluations.length);
    this.durationTracker.setPolicy(this.preferences.timingPreset);

    this.timeline = timeline;
    this.evaluator = evaluator;
    const configured = clock.configure(timeline, {
      preserveMusicalPosition: true,
    });
    this.scheduledAudioTicks.clear();
    this.dependencies.metronome.silence();
    this.logicalTickIndex = timeline.beats.findLastIndex(
      (tick) => tick.elapsedMs <= configured.elapsedMs,
    );
    this.cursorEventIndex = timeline.expectedEvents.findLastIndex(
      (event) => event.onsetElapsedMs <= configured.elapsedMs,
    );
  }

  private processWake(): void {
    this.cancelWake = null;
    const clock = this.clock;
    const timeline = this.timeline;
    if (!this.started || clock === null || timeline === null) {
      return;
    }
    const clockSnapshot = clock.snapshot();
    this.expireFeedback(clockSnapshot.nowMs);
    this.scheduleMetronome(clockSnapshot, timeline);
    this.processLogicalTicks(clockSnapshot, timeline.beats);
    this.movePlayhead(clockSnapshot, timeline);
    if (clockSnapshot.position.scoreElapsedMs >= 0) {
      const missed = this.evaluator?.collectMissed(
        clockSnapshot.position.scoreElapsedMs,
      ) ?? [];
      this.applyMissed(missed);
    }
    this.publish();

    if (clockSnapshot.status === "running" || clockSnapshot.status === "count-in") {
      this.armWakeLoop();
    } else if (clockSnapshot.status === "completed") {
      this.dependencies.metronome.silence();
      this.scheduledAudioTicks.clear();
    }
  }

  private scheduleMetronome(
    clockSnapshot: PracticeClockSnapshot,
    timeline: RhythmTimeline,
  ): void {
    if (!this.preferences.metronomeEnabled || this.metronomeReady !== true) {
      return;
    }
    for (let index = 0; index < timeline.beats.length; index += 1) {
      const tick = timeline.beats[index];
      if (
        tick === undefined ||
        this.scheduledAudioTicks.has(index) ||
        tick.elapsedMs < clockSnapshot.elapsedMs - 1 ||
        tick.elapsedMs > clockSnapshot.elapsedMs + AUDIO_LOOKAHEAD_MS
      ) {
        continue;
      }
      const scheduled = this.dependencies.metronome.scheduleTick({
        deadlineMs:
          clockSnapshot.nowMs + (tick.elapsedMs - clockSnapshot.elapsedMs),
        accented: tick.accent,
        volume: this.preferences.metronomeVolume,
      });
      if (scheduled) {
        this.scheduledAudioTicks.add(index);
      }
    }
  }

  private processLogicalTicks(
    clockSnapshot: PracticeClockSnapshot,
    ticks: readonly RhythmBeatTick[],
  ): void {
    while (
      this.logicalTickIndex + 1 < ticks.length &&
      (ticks[this.logicalTickIndex + 1]?.elapsedMs ?? Number.POSITIVE_INFINITY) <=
        clockSnapshot.elapsedMs
    ) {
      this.logicalTickIndex += 1;
      const tick = ticks[this.logicalTickIndex];
      if (tick !== undefined) {
        this.metronomeTickCount += 1;
        this.metronomeBeat = tick.beatInMeasure;
        this.metronomeAccent = tick.accent;
      }
    }
  }

  private movePlayhead(
    clockSnapshot: PracticeClockSnapshot,
    timeline: RhythmTimeline,
  ): void {
    if (clockSnapshot.position.scoreElapsedMs < 0) {
      return;
    }
    let nextIndex = -1;
    for (let index = 0; index < timeline.expectedEvents.length; index += 1) {
      const event = timeline.expectedEvents[index];
      if (event === undefined || event.onsetElapsedMs > clockSnapshot.elapsedMs) {
        break;
      }
      nextIndex = index;
    }
    if (nextIndex < 0 || nextIndex === this.cursorEventIndex) {
      return;
    }
    this.cursorEventIndex = nextIndex;
    this.correctFeedback.clear();
    this.incorrectFeedback.clear();
    this.correctNoteFeedback.clear();
    this.feedbackExpectedEventId = null;
    this.dependencies.scoreSession.goToExpectedEventIndex(nextIndex);
    this.publishFeedback();
  }

  private applyMissed(missed: readonly RhythmMissedEvaluation[]): void {
    if (missed.length === 0) {
      return;
    }
    this.evaluations.push(...missed);
    const latest = missed.at(-1);
    if (latest !== undefined) {
      this.lastFeedback = Object.freeze({ kind: "missed", result: latest });
      this.feedbackExpectedEventId = latest.expectedEventId;
    }
    this.publishFeedback();
  }

  private expireFeedback(nowMs: number): void {
    let changed = false;
    for (const [note, deadline] of this.correctFeedback) {
      if (deadline <= nowMs) {
        this.correctFeedback.delete(note);
        changed = true;
      }
    }
    for (const [note, deadline] of this.incorrectFeedback) {
      if (deadline <= nowMs) {
        this.incorrectFeedback.delete(note);
        changed = true;
      }
    }
    for (const [noteId, deadline] of this.correctNoteFeedback) {
      if (deadline <= nowMs) {
        this.correctNoteFeedback.delete(noteId);
        changed = true;
      }
    }
    if (changed) {
      this.publishFeedback();
    }
  }

  private armWakeLoop(): void {
    if (this.cancelWake !== null) {
      return;
    }
    this.cancelWake = this.scheduler.schedule(
      () => this.processWake(),
      WAKE_INTERVAL_MS,
    );
  }

  private cancelWakeLoop(): void {
    this.cancelWake?.();
    this.cancelWake = null;
  }

  private clearFeedback(publish = true): void {
    this.correctFeedback.clear();
    this.incorrectFeedback.clear();
    this.correctNoteFeedback.clear();
    this.feedbackExpectedEventId = null;
    this.lastFeedback = null;
    this.dependencies.keyboard?.setEvaluationFeedback([], []);
    if (publish) {
      this.publishFeedback();
      this.publish();
    }
  }

  private canStart(): boolean {
    const score = this.dependencies.scoreSession.getSnapshot();
    const status = this.clock?.snapshot().status ?? "idle";
    return (
      (status === "idle" || status === "completed") &&
      this.midiConnected &&
      this.rendererReady &&
      score.status === "ready" &&
      score.document !== null &&
      (score.visibleTimeline.length > 0 || buildSilenceTimeline(score.document.score,score.preferences.handFocus).written.length > 0)
    );
  }

  private counters(): RhythmPracticeCounters {
    let correctPitch = 0;
    let incorrectPitch = 0;
    let extraNotes = 0;
    let missedNotes = 0;
    let early = 0;
    let onTime = 0;
    let late = 0;
    for (const result of this.evaluations) {
      if (result.type === "missed") {
        missedNotes += result.midiNumbers.length;
        continue;
      }
      if (result.pitchResult === "correct") {
        correctPitch += 1;
        if (result.timingResult === "early") early += 1;
        if (result.timingResult === "onTime") onTime += 1;
        if (result.timingResult === "late") late += 1;
      } else if (result.pitchResult === "extra") {
        extraNotes += 1;
      } else {
        incorrectPitch += 1;
      }
    }
    const attempts = correctPitch + incorrectPitch + extraNotes + missedNotes;
    const durationShort = this.durations.filter(
      (result) => result.durationResult === "short",
    ).length;
    const durationOk = this.durations.filter(
      (result) => result.durationResult === "ok",
    ).length;
    const durationLong = this.durations.filter(
      (result) => result.durationResult === "long",
    ).length;
    const policy = resolveRhythmPolicy(this.preferences.timingPreset);
    return Object.freeze({
      correctPitch,
      incorrectPitch,
      extraNotes,
      missedNotes,
      expectedNotes:
        this.timeline === null
          ? 0
          : buildRhythmSchedule(this.timeline).length,
      early,
      onTime,
      late,
      durationShort,
      durationOk,
      durationLong,
      durationPending: this.performanceEvents.filter(
        (event) => event.durationResult === "pending",
      ).length,
      noteAccuracy: attempts === 0 ? null : correctPitch / attempts,
      rhythmScore: timingScore(
        this.evaluations,
        policy.timingToleranceMs,
        policy.associationWindowMs,
      ),
      durationScore: soundingDurationScore(this.durations, missedNotes),
    });
  }

  private seedDurationPedalState(): void {
    const pedal = this.dependencies.midiController.getSnapshot().pedal;
    if (pedal.engaged && pedal.channel !== null) {
      this.durationTracker.setSustainState(pedal.channel - 1, true);
    }
  }

  private publishFeedback(): void {
    const score = this.dependencies.scoreSession.getSnapshot();
    this.feedbackSnapshot = Object.freeze({
      performanceEvents: Object.freeze([...this.performanceEvents]),
      currentExpectedEventId:
        this.feedbackExpectedEventId ?? score.expectedEvent?.id ?? null,
      correctNoteIds: immutableStrings(this.correctNoteFeedback.keys()),
      hasIncorrectScoreFeedback: this.incorrectFeedback.size > 0,
      lastResult:
        this.lastFeedback?.kind === "attack"
          ? Object.freeze({
              type:
                this.lastFeedback.result.pitchResult === "correct"
                  ? "correct"
                  : "incorrect",
            })
          : this.lastFeedback?.kind === "missed"
            ? Object.freeze({ type: "missed" })
            : null,
    });
    for (const listener of this.feedbackListeners) {
      listener();
    }
  }

  private publish(): void {
    const score = this.dependencies.scoreSession.getSnapshot();
    const clockSnapshot = this.clock?.snapshot() ?? null;
    const position = clockSnapshot?.position ?? null;
    const currentEvent = eventForId(score, score.expectedEvent?.id ?? null);
    const countInRemaining =
      clockSnapshot?.status === "count-in" && this.timeline !== null
        ? Math.max(
            0,
            this.timeline.initialTimeSignature.beats -
              Math.floor(position?.beatInMeasure ?? 1) +
              1,
          )
        : 0;
    const status = clockSnapshot?.status ?? "idle";
    this.snapshot = Object.freeze({
      ...(this.silenceEvaluator?{silenceMetrics:this.silenceEvaluator.evaluate(position?.scoreElapsedMs??0)}:{}),
      mode: "rhythm" as const,
      status,
      started: this.started,
      rendererReady: this.rendererReady,
      midiConnected: this.midiConnected,
      canStart: this.canStart(),
      completed: status === "completed",
      runId: `rhythm-${String(this.runSequence)}`,
      preferences: this.preferences,
      originalBpm:
        position?.originalBpm ?? this.timeline?.initialOriginalBpm ?? null,
      effectiveBpm:
        position?.effectiveBpm ?? this.timeline?.initialEffectiveBpm ?? null,
      scoreElapsedMs: position?.scoreElapsedMs ?? 0,
      scoreBeat: position?.scoreBeat ?? 0,
      measureIndex: position?.measureIndex ?? -1,
      displayMeasureNumber: position?.displayMeasureNumber ?? null,
      beatInMeasure: position?.beatInMeasure ?? 1,
      countInRemaining,
      currentExpectedEventId: currentEvent?.id ?? null,
      expectedMidiNumbers: immutableNumbers(
        currentEvent?.midiNumbers ?? EMPTY_NUMBERS,
      ),
      evaluations: Object.freeze([...this.evaluations]),
      performanceEvents: Object.freeze([...this.performanceEvents]),
      durations: Object.freeze([...this.durations]),
      lastFeedback: this.lastFeedback,
      metronomeReady: this.metronomeReady,
      metronomeTickCount: this.metronomeTickCount,
      metronomeBeat: this.metronomeBeat,
      metronomeAccent: this.metronomeAccent,
      autoPausedByDisconnect: this.autoPausedByDisconnect,
      storageWarning: this.storageWarning,
      counters: this.timeline === null ? EMPTY_COUNTERS : this.counters(),
    });
    this.dependencies.keyboard?.setExpectedNotes(
      score.status === "ready"
        ? (score.expectedEvent?.midiNumbers ?? EMPTY_NUMBERS)
        : EMPTY_NUMBERS,
    );
    this.dependencies.keyboard?.setEvaluationFeedback(
      immutableNumbers(this.correctFeedback.keys()),
      immutableNumbers(this.incorrectFeedback.keys()),
    );
    for (const listener of this.listeners) {
      listener();
    }
  }
}
