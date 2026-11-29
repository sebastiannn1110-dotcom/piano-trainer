import type { AcousticAttack, MusicalInputSource, MusicalInputEvent, MusicalInputKind } from '@/features/input/domain/musical-input';
import { WaitSilenceTransport,type WaitPosition } from "./wait-silence-transport";
import type { SilenceMetrics } from "../domain/silence-timeline";
import type { PracticePreferences } from "./practice-preferences";
import type {
  MidiController,
  MidiSnapshot,
} from "@/features/midi/application/midi-controller";
import type { MidiEvent } from "@/features/midi/domain";
import type {
  ScoreSession,
  ScoreSessionSnapshot,
  ScorePracticeRange,
} from "@/features/score/application/score-session";
import type { ExpectedEvent } from "@/features/score/domain";
import {
  PerformanceEvaluator,
  type EvaluationResult,
  type EvaluationTarget,
  type PerformanceClock,
  type PerformanceEvent,
  type ExpiredChordProgress,
} from "@/features/practice/domain";

export interface PracticeFeedbackPolicy {
  readonly correctFeedbackMs: number;
  readonly incorrectFeedbackMs: number;
}

export const DEFAULT_PRACTICE_FEEDBACK_POLICY: PracticeFeedbackPolicy =
  Object.freeze({
    correctFeedbackMs: 180,
    incorrectFeedbackMs: 500,
  });

export interface PracticeScheduler {
  schedule(callback: () => void, delayMs: number): () => void;
}

export interface PracticeCounters {
  readonly correctAttempts: number;
  readonly incorrectAttempts: number;
  readonly extraNotes: number;
  readonly completedEvents: number;
  readonly totalEvents: number;
  /** Correct attacks divided by all evaluated attacks; null before any attempt. */
  readonly accuracy: number | null;
}

export interface PracticeSnapshot {
  readonly attemptArmed?:boolean;
  readonly silenceMetrics?: SilenceMetrics;
  readonly waitPosition?: WaitPosition;
  readonly mode: "learning";
  readonly paused: boolean;
  readonly rendererReady: boolean;
  readonly midiConnected: boolean;
  readonly inputKind: MusicalInputKind;
  readonly inputReady: boolean;
  readonly canEvaluate: boolean;
  readonly completed: boolean;
  readonly repeating: boolean;
  /** Retained across automatic repetition so React batching cannot lose it. */
  readonly lastCompletedRun: CompletedPracticeRun | null;
  readonly runId: string;
  readonly targetGeneration: number;
  readonly currentExpectedEventId: string | null;
  readonly expectedMidiNumbers: readonly number[];
  readonly lastResult: EvaluationResult | null;
  readonly historicalExtra?: {readonly midiNumber: number; readonly expectedEventId: string} | null;
  readonly correctMidiNumbers: readonly number[];
  readonly incorrectMidiNumbers: readonly number[];
  readonly correctNoteIds: readonly string[];
  readonly hasIncorrectScoreFeedback: boolean;
  readonly performanceEvents: readonly PerformanceEvent[];
  readonly counters: PracticeCounters;
  /** Read-only journal facts; never used to decide evaluation or advance. */
  readonly chordExpirationCount?: number;
  readonly lastChordExpiration?: {readonly sequence:number; readonly expectedEventId:string; readonly missingMidiNumbers:readonly number[]} | null;
}

export interface CompletedPracticeRun {
  readonly runId: string;
  readonly scoreKey: string;
  readonly hand: ScoreSessionSnapshot["preferences"]["handFocus"];
  readonly range: ScorePracticeRange | null;
  readonly completedAt: number;
  readonly inputSource?: "midi" | "microphone" | "mixed";
  readonly counters: PracticeCounters;
}

type StoreListener = () => void;
interface AcousticTargetBinding {
  readonly target: EvaluationTarget;
  readonly historyEpoch: number;
  readonly inputGeneration: number;
  readonly extraMidiNumbers: Set<number>;
}

type PendingChordExpiration = Pick<
  Extract<EvaluationResult, { readonly type: "partial" }>,
  "expectedEventId" | "generation" | "fingerprint" | "windowExpiresAt"
>;
type PracticeMidiSource = Pick<
  MidiController,
  "getSnapshot" | "subscribe" | "subscribeToEvents"
>;
type PracticeScoreSource = Pick<
  ScoreSession,
  "getSnapshot" | "subscribe" | "next" | "restart"
>;

export interface PracticeControllerDependencies {
  readonly requireExplicitStart?: boolean;
  readonly midiController: PracticeMidiSource;
  readonly musicalInput?: MusicalInputSource;
  readonly scoreSession: PracticeScoreSource;
  readonly evaluator?: PerformanceEvaluator;
  readonly clock?: PerformanceClock;
  readonly scheduler?: PracticeScheduler;
  readonly feedbackPolicy?: Partial<PracticeFeedbackPolicy>;
  readonly keyboard?: {
    setExpectedNotes(noteNumbers: readonly number[]): void;
    setEvaluationFeedback(
      correctNoteNumbers: readonly number[],
      incorrectNoteNumbers: readonly number[],
    ): void;
  };
}

const browserClock: PerformanceClock = {
  now: () =>
    typeof globalThis.performance === "undefined"
      ? Date.now()
      : globalThis.performance.now(),
};

const browserScheduler: PracticeScheduler = {
  schedule(callback, delayMs) {
    const timeout = globalThis.setTimeout(callback, delayMs);
    return () => globalThis.clearTimeout(timeout);
  },
};

const EMPTY_NUMBERS: readonly number[] = Object.freeze([]);
const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const EMPTY_EVENTS: readonly PerformanceEvent[] = Object.freeze([]);

const INITIAL_COUNTERS: PracticeCounters = Object.freeze({
  correctAttempts: 0,
  incorrectAttempts: 0,
  extraNotes: 0,
  completedEvents: 0,
  totalEvents: 0,
  accuracy: null,
});

export const INITIAL_PRACTICE_SNAPSHOT: PracticeSnapshot = Object.freeze({
  mode: "learning",
  paused: false,
  rendererReady: false,
  midiConnected: false,
  inputKind: "midi",
  inputReady: false,
  canEvaluate: false,
  completed: false,
  repeating: false,
  lastCompletedRun: null,
  runId: "practice-0",
  targetGeneration: 0,
  currentExpectedEventId: null,
  expectedMidiNumbers: EMPTY_NUMBERS,
  lastResult: null,
  historicalExtra: null,
  correctMidiNumbers: EMPTY_NUMBERS,
  incorrectMidiNumbers: EMPTY_NUMBERS,
  correctNoteIds: EMPTY_STRINGS,
  hasIncorrectScoreFeedback: false,
  performanceEvents: EMPTY_EVENTS,
  counters: INITIAL_COUNTERS,
});

function positiveDuration(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number greater than zero`);
  }
  return value;
}

function operationalMidi(snapshot: MidiSnapshot): boolean {
  return (
    snapshot.status === "connected" &&
    snapshot.activeInput?.state === "connected" &&
    snapshot.activeInput.connection === "open" &&
    snapshot.listenerActive
  );
}

function frozenSortedNumbers(values: Iterable<number>): readonly number[] {
  return Object.freeze([...values].sort((left, right) => left - right));
}

function frozenStrings(values: Iterable<string>): readonly string[] {
  return Object.freeze([...values]);
}

function accuracy(correctAttempts: number, incorrectAttempts: number): number | null {
  const attempts = correctAttempts + incorrectAttempts;
  return attempts === 0 ? null : correctAttempts / attempts;
}

function targetFingerprint(
  snapshot: ScoreSessionSnapshot,
  documentRevision: number,
  expectedEvent: ExpectedEvent | null,
): string {
  return [
    documentRevision,
    snapshot.document?.key ?? "none",
    snapshot.status,
    snapshot.preferences.handFocus,
    snapshot.navigationRevision,
    snapshot.position?.eventIndex ?? -1,
    expectedEvent?.id ?? "none",
    expectedEvent?.noteIds.join(",") ?? "",
    expectedEvent?.midiNumbers.join(",") ?? "",
  ].join("|");
}

function sameTarget(
  snapshot: ScoreSessionSnapshot,
  eventId: string,
  generation: number,
  fingerprint: string,
  activeGeneration: number,
  activeFingerprint: string,
): boolean {
  return (
    generation === activeGeneration &&
    fingerprint === activeFingerprint &&
    snapshot.expectedEvent?.id === eventId
  );
}

/**
 * Application orchestrator for Learning mode. MIDI events enter synchronously;
 * React only observes immutable snapshots after evaluation has already run.
 */
export class PracticeController {
  private snapshot: PracticeSnapshot = INITIAL_PRACTICE_SNAPSHOT;
  private readonly listeners = new Set<StoreListener>();
  private readonly completedRunListeners = new Set<(run: CompletedPracticeRun) => void>();
  private readonly clock: PerformanceClock;
  private readonly scheduler: PracticeScheduler;
  private readonly feedbackPolicy: PracticeFeedbackPolicy;
  private readonly evaluator: PerformanceEvaluator;
  private readonly correctMidiNumbers = new Set<number>();
  private readonly incorrectMidiNumbers = new Set<number>();
  private readonly correctNoteIds = new Set<string>();
  private readonly completedExpectedEventIds = new Set<string>();
  private performanceEvents: PerformanceEvent[] = [];
  private chordExpirationCount = 0;
  private lastChordExpiration: Exclude<PracticeSnapshot["lastChordExpiration"],undefined> = null;
  private correctAttempts = 0;
  private incorrectAttempts = 0;
  private extraNotes = 0;
  private completedEvents = 0;
  private totalEvents = 0;
  private runSequence = 0;
  private runId = "practice-0";
  private targetGeneration = 0;
  private activeFingerprint = "none";
  private documentRevision = 0;
  private documentIdentity: ScoreSessionSnapshot["document"] = null;
  private handFocus: ScoreSessionSnapshot["preferences"]["handFocus"] | null = null;
  private rangeFingerprint = "all";
  private paused = false;
  private rendererReady = false;
  private midiConnected = false;
  private inputKind: MusicalInputKind = "midi";
  private acousticTargets = new Map<string, AcousticTargetBinding>();
  private acousticHistoryEpoch = 0;
  private automaticallyAdvancing = false;
  private historicalExtra: {readonly midiNumber: number; readonly expectedEventId: string} | null = null;
  private readonly historicalIncorrectMidiNumbers = new Set<number>();
  private readonly historicalFeedbackTimers = new Map<number, () => void>();
  private inputReady = false;
  private inputGeneration = -1;
  private completed = false;
  private repeating = false;
  private lastCompletedRun: CompletedPracticeRun | null = null;
  private lastResult: EvaluationResult | null = null;
  private cancelCorrectTimer: (() => void) | null = null;
  private pendingCorrectAdvance: {
    readonly expectedEventId: string;
    readonly generation: number;
    readonly fingerprint: string;
  } | null = null;
  private cancelChordTimer: (() => void) | null = null;
  private pendingChordExpiration: PendingChordExpiration | null = null;
  private chordTimerRevision = 0;
  private readonly incorrectTimers = new Map<number, () => void>();
  private unsubscribeMidiEvents: (() => void) | null = null;
  private unsubscribeMidiSnapshot: (() => void) | null = null;
  private unsubscribeScore: (() => void) | null = null;
  private started = false;
  private armed = true;
  private armedAtMs = -Infinity;
  private wait:WaitSilenceTransport;
  private practicePreferences:PracticePreferences|null=null;
  private playbackSnapshot:WaitPosition={status:"idle",measureIndex:0,scoreBeat:0,beatInMeasure:1,remainingMs:0,silence:false,restarting:false};
  readonly getPlaybackSnapshot=()=>this.playbackSnapshot;

  constructor(private readonly dependencies: PracticeControllerDependencies) {
    this.armed = !dependencies.requireExplicitStart;
    this.clock = dependencies.clock ?? browserClock;
    this.scheduler = dependencies.scheduler ?? browserScheduler;
    this.feedbackPolicy = Object.freeze({
      correctFeedbackMs: positiveDuration(
        dependencies.feedbackPolicy?.correctFeedbackMs ??
          DEFAULT_PRACTICE_FEEDBACK_POLICY.correctFeedbackMs,
        "correctFeedbackMs",
      ),
      incorrectFeedbackMs: positiveDuration(
        dependencies.feedbackPolicy?.incorrectFeedbackMs ??
          DEFAULT_PRACTICE_FEEDBACK_POLICY.incorrectFeedbackMs,
        "incorrectFeedbackMs",
      ),
    });
    this.evaluator = dependencies.evaluator ?? new PerformanceEvaluator({}, this.clock);
    this.wait=new WaitSilenceTransport(()=>this.clock.now(),()=>this.publish());
  }

  readonly getSnapshot = (): PracticeSnapshot => this.snapshot;
  readonly getServerSnapshot = (): PracticeSnapshot => INITIAL_PRACTICE_SNAPSHOT;

  readonly subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Called once per finished pass before any automatic restart. */
  readonly subscribeToCompletedRuns = (listener: (run: CompletedPracticeRun) => void): (() => void) => {
    this.completedRunListeners.add(listener);
    return () => this.completedRunListeners.delete(listener);
  };

  setRepeat(repeating: boolean): void {
    if (this.repeating === repeating) return;
    this.repeating = repeating;
    this.publish();
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.beginRun();
    this.unsubscribeScore = this.dependencies.scoreSession.subscribe(
      this.handleScoreSnapshot,
    );
    this.unsubscribeMidiSnapshot = (this.dependencies.musicalInput ?? this.dependencies.midiController).subscribe(
      this.handleMidiSnapshot,
    );
    this.unsubscribeMidiEvents = this.dependencies.musicalInput
      ? this.dependencies.musicalInput.subscribeToEvents(this.handleMusicalInput)
      : this.dependencies.midiController.subscribeToEvents(this.handleMidiEvent);
    this.syncMidiSnapshot();
    this.syncScoreSnapshot();
  }

  stop(): void {
    this.wait.stop();
    if (!this.started) {
      return;
    }
    this.started = false;
    this.invalidateAcousticHistory();
    this.unsubscribeMidiEvents?.();
    this.unsubscribeMidiEvents = null;
    this.unsubscribeMidiSnapshot?.();
    this.unsubscribeMidiSnapshot = null;
    this.unsubscribeScore?.();
    this.unsubscribeScore = null;
    this.cancelTransientTimers();
    this.targetGeneration += 1;
    this.evaluator.setTarget(this.evaluationTarget(null, "stopped"));
  }

  setRendererReady(ready: boolean): void {
    if (ready === this.rendererReady) {
      return;
    }
    this.rendererReady = ready;
    this.publish();
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) {
      return;
    }
    this.paused = paused;
    this.wait.pause(paused);
    if (paused) {
      this.invalidateAcousticHistory();
      this.cancelChordExpirationTimer();
      const expiration = this.evaluator.suspendChordWindow();
      if (expiration !== null) this.applyChordExpiration(expiration);
    } else {
      const windowExpiresAt = this.evaluator.resumeChordWindow();
      if (windowExpiresAt !== null && this.pendingChordExpiration !== null) {
        this.scheduleChordExpiration({ ...this.pendingChordExpiration, windowExpiresAt });
        if (this.lastResult !== null && this.lastResult.type !== "correct" &&
            this.lastResult.windowExpiresAt !== null) {
          this.lastResult = Object.freeze({ ...this.lastResult, windowExpiresAt });
        }
      }
    }
    if (!paused && this.cancelCorrectTimer === null) {
      const pending = this.pendingCorrectAdvance;
      if (pending !== null) {
        this.commitCorrectAdvance(pending);
        return;
      }
    }
    this.publish();
  }

  togglePaused(): void {
    this.setPaused(!this.paused);
  }

  setPracticePreferences(preferences:PracticePreferences):void {this.practicePreferences=preferences;}
  setMetronome(metronome:import("../infrastructure/web-audio-metronome").Metronome):void {this.wait.setMetronome(metronome,this.inputKind==="midi"&&this.practicePreferences?.metronomeEnabled?this.practicePreferences.metronomeVolume:0);}
  startAttempt():void {
    this.restartExercise();this.armed=true;this.armedAtMs=this.clock.now();this.setPaused(false);
    const state=this.dependencies.scoreSession.getSnapshot(),score=state.document?.score,prefs=this.practicePreferences;
    if(score&&prefs){
      this.wait.configure(score,state.preferences.handFocus,prefs.speedPercent,prefs.respectRests!==false,this.inputKind==="midi",prefs.restToleranceMs??80);
      this.wait.seed(this.dependencies.midiController.getSnapshot().pressedNotes);
      const from=score.measures.slice(0,state.range?.startMeasure??0).reduce((sum,m)=>sum+m.durationBeats,0);
      const end=score.measures.slice(0,(state.range?.endMeasure??score.measures.length-1)+1).reduce((sum,m)=>sum+m.durationBeats,0);
      const to=state.expectedEvent?.onsetBeats??end;
      if(to>from&&this.wait.hasRest(from,to))this.wait.start(from,to,()=>{if(!state.expectedEvent)this.completed=true;this.publish();});
    }
    this.publish();
  }
  disarm():void {this.armed=false;this.setPaused(true);this.publish();}

  restartExercise(): void {
    if (this.dependencies.scoreSession.getSnapshot().document === null) {
      return;
    }
    this.beginRun();
    this.dependencies.scoreSession.restart();
    this.syncScoreSnapshot();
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

  private readonly handleMidiEvent = (event: MidiEvent): void => {
    if (!this.started) {
      return;
    }
    if(event.type==="note-on"||event.type==="note-off")this.wait.key(event.type==="note-on"&&event.velocity>0?"on":"off",event.channel,event.note,event.timestamp??event.observedAt??this.clock.now());
    // Green is a visual grace period, never an input lock. Commit the accepted
    // target before classifying a genuinely new attack. The physical latch is
    // preserved by setTarget, so one press cannot complete two occurrences.
    if (this.armed && !this.wait.active && !this.paused && this.inputReady && this.pendingCorrectAdvance !== null &&
        (event.timestamp??event.observedAt??this.clock.now())>=this.armedAtMs && this.evaluator.isNewAttack(event)) {
      this.cancelCorrectTimer?.();
      this.cancelCorrectTimer = null;
      this.commitCorrectAdvance(this.pendingCorrectAdvance);
    }
    const scoreSnapshot = this.dependencies.scoreSession.getSnapshot();
    const evaluationEnabled =
      !this.wait.active &&
      this.armed && (event.timestamp ?? event.observedAt ?? this.clock.now()) >= this.armedAtMs &&
      !this.paused &&
      !this.completed &&
      this.inputReady &&
      scoreSnapshot.status === "ready" &&
      !scoreSnapshot.isPlaying &&
      scoreSnapshot.expectedEvent !== null;
    const result = this.evaluator.handleMidiEvent(event, evaluationEnabled);
    if (result !== null) {
      this.applyEvaluationResult(result);
    }
  };

  private readonly handleMusicalInput = (input: MusicalInputEvent): void => {
    if (!this.started || input.generation !== this.dependencies.musicalInput?.getSnapshot().generation) return;
    if (input.source === "midi") { this.handleMidiEvent(input.event); return; }
    const groups = new Map<string, typeof input.attacks[number][]>();
    for (const attack of input.attacks) {
      if (!this.evaluator.isNewAcousticAttack(attack)) continue;
      const key = `${attack.generation}:${attack.observationId ?? attack.capturedAtMs}`;
      const group = groups.get(key) ?? [];group.push(attack);groups.set(key,group);
    }
    // Voices from one acoustic onset can be confirmed in different Worker frames.
    // Bind that onset to one target, so a late voice cannot complete the next note.
    for (const [key, attacks] of groups) {
      const boundTarget = this.acousticTargets.get(key);
      if (boundTarget !== undefined && (boundTarget.target.generation !== this.targetGeneration || this.pendingCorrectAdvance !== null || this.completed)) {
        for (const attack of attacks) this.handleHistoricalAcousticExtra(attack,boundTarget);
        continue;
      }
      if (!this.wait.active && !this.paused && this.inputReady && boundTarget === undefined && this.pendingCorrectAdvance) {
        this.cancelCorrectTimer?.();this.cancelCorrectTimer = null;
        this.commitCorrectAdvance(this.pendingCorrectAdvance);
      }
      const score = this.dependencies.scoreSession.getSnapshot();
      const enabled = !this.wait.active && this.armed && attacks.every(attack=>attack.capturedAtMs>=this.armedAtMs) && !this.paused && !this.completed && this.inputReady && score.status === "ready" && !score.isPlaying && score.expectedEvent !== null;
      if (enabled && boundTarget === undefined) {
        this.acousticTargets.set(key,{target:this.evaluationTarget(score.expectedEvent,this.activeFingerprint),historyEpoch:this.acousticHistoryEpoch,inputGeneration:this.inputGeneration,extraMidiNumbers:new Set()});
        if (this.acousticTargets.size > 512) this.acousticTargets.delete(this.acousticTargets.keys().next().value!);
      }
      // Report simultaneous extra pitches before a target becomes complete.
      for (const attack of attacks.sort((a,b)=>Number(score.expectedEvent?.midiNumbers.includes(a.midi))-Number(score.expectedEvent?.midiNumbers.includes(b.midi)))) {
        const result = this.evaluator.handleAcousticAttack(attack,enabled);
        if (result) {
          if (result.type === "incorrect") this.acousticTargets.get(key)?.extraMidiNumbers.add(attack.midi);
          this.applyEvaluationResult(result);
        }
      }
    }
  };

  private handleHistoricalAcousticExtra(attack: AcousticAttack, binding: AcousticTargetBinding): void {
    const score = this.dependencies.scoreSession.getSnapshot();
    const expected = binding.target.expectedEvent;
    const enabled = !this.paused && !this.completed && this.inputReady && this.inputKind === "microphone" &&
      score.status === "ready" && !score.isPlaying && binding.target.runId === this.runId &&
      binding.inputGeneration === this.inputGeneration && binding.historyEpoch === this.acousticHistoryEpoch &&
      expected !== null && this.completedExpectedEventIds.has(expected.id) && !binding.extraMidiNumbers.has(attack.midi);
    if (!enabled) {this.evaluator.handleAcousticAttack(attack,false);return;}
    const event = this.evaluator.recordHistoricalAcousticExtra(attack,binding.target);
    if (!event) return;
    binding.extraMidiNumbers.add(attack.midi);
    this.performanceEvents = [...this.performanceEvents,event];
    this.incorrectAttempts++;this.extraNotes++;
    const notice = Object.freeze({midiNumber:attack.midi,expectedEventId:event.expectedEventId});
    this.historicalExtra = notice;
    this.historicalIncorrectMidiNumbers.add(attack.midi);
    this.historicalFeedbackTimers.get(attack.midi)?.();
    const epoch = this.acousticHistoryEpoch;
    const cancel: () => void = this.scheduler.schedule(() => {
      if (epoch !== this.acousticHistoryEpoch || this.historicalFeedbackTimers.get(attack.midi) !== cancel) return;
      this.historicalFeedbackTimers.delete(attack.midi);
      this.historicalIncorrectMidiNumbers.delete(attack.midi);
      if (this.historicalExtra === notice) this.historicalExtra = null;
      this.publish();
    },this.feedbackPolicy.incorrectFeedbackMs);
    this.historicalFeedbackTimers.set(attack.midi,cancel);
    this.publish();
  }

  private invalidateAcousticHistory(): void {
    this.acousticHistoryEpoch++;
    for (const cancel of this.historicalFeedbackTimers.values()) cancel();
    this.historicalFeedbackTimers.clear();
    this.historicalIncorrectMidiNumbers.clear();
    this.historicalExtra = null;
  }

  private syncMidiSnapshot(): void {
    const midiConnected = operationalMidi(this.dependencies.midiController.getSnapshot());
    const input = this.dependencies.musicalInput?.getSnapshot();
    const ready = input?.ready ?? midiConnected;
    const kind = input?.kind ?? "midi";
    const changedSource = input !== undefined && (kind !== this.inputKind || input.generation !== this.inputGeneration);
    if (input && changedSource) {
      if (this.inputGeneration !== -1) this.paused = true;
      this.inputGeneration = input.generation;
    }
    if (ready === this.inputReady && midiConnected === this.midiConnected && !changedSource) return;
    this.midiConnected = midiConnected; this.inputReady = ready; this.inputKind = kind;
    this.evaluator.clearPhysicalState();
    if (!ready || changedSource) this.invalidateAcousticHistory();
    if ((!ready || changedSource) && this.lastResult?.type !== "correct") {
      this.cancelTransientTimers(); this.clearVisualFeedback(); this.lastResult = null;
      this.evaluator.clearPartialProgress();
    }
    if (!ready && kind === "microphone") this.paused = true;
    this.publish();
  }

  private syncScoreSnapshot(): void {
    const scoreSnapshot = this.dependencies.scoreSession.getSnapshot();
    const documentChanged = scoreSnapshot.document !== this.documentIdentity;
    const handChanged = scoreSnapshot.preferences.handFocus !== this.handFocus;
    const rangeFingerprint = scoreSnapshot.range === null ? "all" :
      `${scoreSnapshot.range.startMeasure}:${scoreSnapshot.range.endMeasure}`;
    const rangeChanged = rangeFingerprint !== this.rangeFingerprint;
    this.rangeFingerprint = rangeFingerprint;
    if (documentChanged) {
      this.documentIdentity = scoreSnapshot.document;
      this.documentRevision += 1;
      this.lastCompletedRun = null;
    }
    this.handFocus = scoreSnapshot.preferences.handFocus;
    if ((documentChanged || handChanged || rangeChanged) && scoreSnapshot.document !== null) {
      this.beginRun();
    }
    this.totalEvents = scoreSnapshot.visibleTimeline.length;

    const effectiveExpected =
      scoreSnapshot.status === "ready" && !scoreSnapshot.isPlaying
        ? scoreSnapshot.expectedEvent
        : null;
    const fingerprint = targetFingerprint(
      scoreSnapshot,
      this.documentRevision,
      effectiveExpected,
    );
    if (fingerprint !== this.activeFingerprint) {
      this.activateTarget(effectiveExpected, fingerprint);
    }
    this.publish();
  }

  private beginRun(): void {
    this.wait?.stop();
    if(this.dependencies.requireExplicitStart)this.armed=false;
    this.invalidateAcousticHistory();
    this.runId = `practice-${String(++this.runSequence)}`;
    this.correctAttempts = 0;
    this.incorrectAttempts = 0;
    this.extraNotes = 0;
    this.completedEvents = 0;
    this.completedExpectedEventIds.clear();
    this.totalEvents = this.dependencies.scoreSession.getSnapshot().visibleTimeline.length;
    this.performanceEvents = [];
    this.chordExpirationCount = 0;
    this.lastChordExpiration = null;
    this.completed = false;
    this.lastResult = null;
    this.clearVisualFeedback();
    this.cancelTransientTimers();
    this.activeFingerprint = "none";
  }

  private activateTarget(expectedEvent: ExpectedEvent | null, fingerprint: string): void {
    if (!this.automaticallyAdvancing) this.invalidateAcousticHistory();
    this.cancelTransientTimers();
    this.clearVisualFeedback();
    this.lastResult = null;
    this.completed = false;
    this.activeFingerprint = fingerprint;
    this.targetGeneration += 1;
    this.evaluator.setTarget(this.evaluationTarget(expectedEvent, fingerprint));
  }

  private evaluationTarget(
    expectedEvent: ExpectedEvent | null,
    fingerprint: string,
  ): EvaluationTarget {
    return Object.freeze({
      runId: this.runId,
      generation: this.targetGeneration,
      fingerprint,
      expectedEvent,
    });
  }

  private applyEvaluationResult(result: EvaluationResult): void {
    if (
      result.generation !== this.targetGeneration ||
      result.fingerprint !== this.activeFingerprint
    ) {
      return;
    }

    this.lastResult = result;
    this.performanceEvents = [...this.performanceEvents, result.performanceEvent];
    if (result.performanceEvent.classification === "correct") {
      this.correctAttempts += 1;
    } else {
      this.incorrectAttempts += 1;
      if (result.performanceEvent.classification === "extra") {
        this.extraNotes += 1;
      }
    }

    this.correctMidiNumbers.clear();
    for (const midiNumber of result.matchedMidiNumbers) {
      this.correctMidiNumbers.add(midiNumber);
    }
    this.correctNoteIds.clear();
    for (const noteId of result.matchedNoteIds) {
      this.correctNoteIds.add(noteId);
    }

    if (result.type === "incorrect") {
      this.showIncorrectNote(result.midiNumber, result);
    } else if (result.type === "partial") {
      this.scheduleChordExpiration(result);
    } else {
      if (!this.completedExpectedEventIds.has(result.expectedEventId)) {
        this.completedExpectedEventIds.add(result.expectedEventId);
        this.completedEvents = this.completedExpectedEventIds.size;
      }
      this.cancelChordExpirationTimer();
      this.pendingChordExpiration = null;
      this.scheduleCorrectAdvance(result);
    }
    this.publish();
  }

  private showIncorrectNote(
    midiNumber: number,
    result: Extract<EvaluationResult, { readonly type: "incorrect" }>,
  ): void {
    this.incorrectMidiNumbers.add(midiNumber);
    this.incorrectTimers.get(midiNumber)?.();
    const { generation, fingerprint, expectedEventId } = result;
    const cancel = this.scheduler.schedule(() => {
      this.incorrectTimers.delete(midiNumber);
      if (!this.isCurrentTarget(expectedEventId, generation, fingerprint)) {
        return;
      }
      this.incorrectMidiNumbers.delete(midiNumber);
      if (this.lastResult?.performanceEvent.id === result.performanceEvent.id && this.incorrectMidiNumbers.size === 0) {
        this.lastResult = null;
      }
      this.publish();
    }, this.feedbackPolicy.incorrectFeedbackMs);
    this.incorrectTimers.set(midiNumber, cancel);
  }

  private scheduleChordExpiration(
    result: PendingChordExpiration,
  ): void {
    this.cancelChordExpirationTimer();
    this.pendingChordExpiration = result;
    const revision = this.chordTimerRevision;
    // Delivery grace does not change the 800ms captured-time chord window.
    // Delayed acoustic voices still pass the evaluator's strict capture comparison.
    const deliveryGraceMs = this.inputKind === "microphone" ? 1000 : 0;
    const delay = Math.max(0, result.windowExpiresAt + deliveryGraceMs - this.clock.now() + 1);
    const { generation, fingerprint, expectedEventId } = result;
    this.cancelChordTimer = this.scheduler.schedule(() => {
      if (revision !== this.chordTimerRevision) return;
      this.cancelChordTimer = null;
      const expiration = this.evaluator.expireChordWindow(
        expectedEventId,
        generation,
        fingerprint,
        this.clock.now(),
      );
      if (expiration !== null) {
        this.applyChordExpiration(expiration);
        this.publish();
      }
    }, delay);
  }

  private cancelChordExpirationTimer(): void {
    this.chordTimerRevision += 1;
    this.cancelChordTimer?.();
    this.cancelChordTimer = null;
  }

  private applyChordExpiration(expiration: ExpiredChordProgress): void {
    if (!this.isCurrentTarget(expiration.expectedEventId, expiration.generation, expiration.fingerprint)) return;
    this.pendingChordExpiration = null;
    this.chordExpirationCount++;
    this.lastChordExpiration = Object.freeze({sequence:this.chordExpirationCount,expectedEventId:expiration.expectedEventId,missingMidiNumbers:Object.freeze(expiration.missingMidiNumbers.filter(midi=>!expiration.clearedMidiNumbers.includes(midi)))});
    this.correctMidiNumbers.clear();
    this.correctNoteIds.clear();
    this.lastResult = null;
  }

  private scheduleCorrectAdvance(
    result: Extract<EvaluationResult, { readonly type: "correct" }>,
  ): void {
    this.cancelCorrectTimer?.();
    const { generation, fingerprint, expectedEventId } = result;
    const pending = Object.freeze({
      generation,
      fingerprint,
      expectedEventId,
    });
    this.pendingCorrectAdvance = pending;
    const state=this.dependencies.scoreSession.getSnapshot(),score=state.document?.score,expected=state.expectedEvent;
    if(this.practicePreferences&&score&&expected){
      const next=state.visibleTimeline[(state.position?.eventIndex??0)+1];
      const end=score.measures.slice(0,(state.range?.endMeasure??score.measures.length-1)+1).reduce((sum,measure)=>sum+measure.durationBeats,0);
      const to=next?.onsetBeats??end;
      if(!next||this.wait.hasRest(expected.onsetBeats,to)){
        this.cancelCorrectTimer=()=>this.wait.stop();
        this.wait.start(expected.onsetBeats,to,()=>{this.cancelCorrectTimer=null;if(!this.paused)this.commitCorrectAdvance(pending);},result.performanceEvent.capturedAtMs??result.performanceEvent.midiTimestamp??result.performanceEvent.evaluatedAt);
        return;
      }
    }
    this.cancelCorrectTimer = this.scheduler.schedule(() => {
      this.cancelCorrectTimer = null;
      if (!this.isCurrentTarget(expectedEventId, generation, fingerprint)) {
        if (this.pendingCorrectAdvance === pending) {
          this.pendingCorrectAdvance = null;
        }
        return;
      }
      if (this.paused) {
        return;
      }
      this.commitCorrectAdvance(pending);
    }, this.feedbackPolicy.correctFeedbackMs);
  }

  private commitCorrectAdvance(pending: {
    readonly expectedEventId: string;
    readonly generation: number;
    readonly fingerprint: string;
  }): void {
    if (
      this.pendingCorrectAdvance !== pending ||
      !this.isCurrentTarget(
        pending.expectedEventId,
        pending.generation,
        pending.fingerprint,
      )
    ) {
      return;
    }
    this.pendingCorrectAdvance = null;
    const scoreSnapshot = this.dependencies.scoreSession.getSnapshot();
    const eventIndex = scoreSnapshot.position?.eventIndex ?? -1;
    if (
      eventIndex < 0 ||
      eventIndex >= scoreSnapshot.visibleTimeline.length - 1
    ) {
      this.completed = true;
      const completedRunId = this.runId;
      const firstCompletion = this.lastCompletedRun?.runId !== completedRunId;
      const run: CompletedPracticeRun = Object.freeze({
        runId: completedRunId,
        scoreKey: scoreSnapshot.document?.key ?? "none",
        hand: scoreSnapshot.preferences.handFocus,
        range: scoreSnapshot.range,
        completedAt: Date.now(),
        inputSource: this.performanceEvents.some(event=>event.inputSource === "microphone") ? this.performanceEvents.some(event=>event.inputSource !== "microphone") ? "mixed" : "microphone" : "midi",
        counters: this.currentCounters(),
      });
      if (firstCompletion) this.lastCompletedRun = run;
      this.publish();
      if (firstCompletion) {
        for (const listener of this.completedRunListeners) listener(run);
      }
      // Same synchronous path as normal auto-advance. No extra musical clock
      // or delay: a fresh attack may already be waiting after the last note.
      if (this.started && this.repeating && !this.paused && this.runId === completedRunId && this.completed) {
        if(this.dependencies.requireExplicitStart)this.startAttempt();else this.restartExercise();
      }
      return;
    }
    this.automaticallyAdvancing = true;
    try { this.dependencies.scoreSession.next(); }
    finally { this.automaticallyAdvancing = false; }
  }

  private isCurrentTarget(
    eventId: string,
    generation: number,
    fingerprint: string,
  ): boolean {
    return (
      this.started &&
      sameTarget(
        this.dependencies.scoreSession.getSnapshot(),
        eventId,
        generation,
        fingerprint,
        this.targetGeneration,
        this.activeFingerprint,
      )
    );
  }

  private clearVisualFeedback(): void {
    this.correctMidiNumbers.clear();
    this.incorrectMidiNumbers.clear();
    this.correctNoteIds.clear();
  }

  private cancelTransientTimers(): void {
    this.cancelCorrectTimer?.();
    this.cancelCorrectTimer = null;
    this.pendingCorrectAdvance = null;
    this.cancelChordExpirationTimer();
    this.pendingChordExpiration = null;
    for (const cancel of this.incorrectTimers.values()) {
      cancel();
    }
    this.incorrectTimers.clear();
  }

  private currentCounters(): PracticeCounters {
    return Object.freeze({
      correctAttempts: this.correctAttempts,
      incorrectAttempts: this.incorrectAttempts,
      extraNotes: this.extraNotes,
      completedEvents: this.completedEvents,
      totalEvents: this.totalEvents,
      accuracy: accuracy(this.correctAttempts, this.incorrectAttempts),
    });
  }

  private publish(): void {
    const scoreSnapshot = this.dependencies.scoreSession.getSnapshot();
    const event=scoreSnapshot.expectedEvent;
    this.playbackSnapshot=(this.wait.active||this.completed)?{...this.wait.getPosition(),status:this.completed?"completed":this.paused?"paused":"running"}:{status:this.completed?"completed":this.paused?"paused":this.armed?"running":"idle",measureIndex:event?.measureIndex??0,scoreBeat:event?.onsetBeats??0,beatInMeasure:event?.beat??1,remainingMs:0,silence:false,restarting:false};
    const canEvaluate =
      !this.wait.active &&
      this.armed &&
      this.started &&
      !this.paused &&
      !this.completed &&
      this.inputReady &&
      scoreSnapshot.status === "ready" &&
      !scoreSnapshot.isPlaying &&
      scoreSnapshot.expectedEvent !== null;
    const counters = this.currentCounters();
    this.snapshot = Object.freeze({
      ...(this.practicePreferences?{silenceMetrics:this.wait.metrics(),waitPosition:this.playbackSnapshot}:{}),
      attemptArmed:this.armed,
      mode: "learning" as const,
      paused: this.paused,
      rendererReady: this.rendererReady,
      midiConnected: this.midiConnected,
      inputKind: this.inputKind,
      inputReady: this.inputReady,
      canEvaluate,
      completed: this.completed,
      repeating: this.repeating,
      lastCompletedRun: this.lastCompletedRun,
      runId: this.runId,
      targetGeneration: this.targetGeneration,
      currentExpectedEventId: scoreSnapshot.expectedEvent?.id ?? null,
      expectedMidiNumbers: Object.freeze([
        ...(scoreSnapshot.expectedEvent?.midiNumbers ?? EMPTY_NUMBERS),
      ]),
      lastResult: this.lastResult,
      historicalExtra: this.historicalExtra,
      correctMidiNumbers: frozenSortedNumbers(this.correctMidiNumbers),
      incorrectMidiNumbers: frozenSortedNumbers([...this.incorrectMidiNumbers,...this.historicalIncorrectMidiNumbers]),
      correctNoteIds: frozenStrings(this.correctNoteIds),
      hasIncorrectScoreFeedback: this.incorrectMidiNumbers.size > 0,
      performanceEvents: Object.freeze([...this.performanceEvents]),
      counters,
      chordExpirationCount: this.chordExpirationCount,
      lastChordExpiration: this.lastChordExpiration,
    });
    this.dependencies.keyboard?.setExpectedNotes(
      scoreSnapshot.status === "ready"
        ? (scoreSnapshot.expectedEvent?.midiNumbers ?? EMPTY_NUMBERS)
        : EMPTY_NUMBERS,
    );
    this.dependencies.keyboard?.setEvaluationFeedback(
      this.snapshot.correctMidiNumbers,
      this.snapshot.incorrectMidiNumbers,
    );
    for (const listener of this.listeners) {
      listener();
    }
  }
}
