import { MIN_ACOUSTIC_CONFIDENCE, type AcousticAttack } from '@/features/input/domain/musical-input';
import type { MidiEvent, MidiNoteOnEvent } from "@/features/midi/domain";
import type { ExpectedEvent } from "@/features/score/domain";
import {
  DEFAULT_PERFORMANCE_EVALUATOR_POLICY,
  type EvaluationResult,
  type EvaluationTarget,
  type ExpiredChordProgress,
  type PerformanceClock,
  type PerformanceEvaluatorPolicy,
  type PerformanceEvent,
  type PerformanceEventClassification,
} from "./evaluation";

type EvaluatorAttack = Pick<MidiNoteOnEvent, 'note' | 'timestamp' | 'observedAt' | 'latencyMs'> & {
  readonly channel: number | null;
  readonly velocity: number | null;
  readonly acoustic?: AcousticAttack;
};

const browserPerformanceClock: PerformanceClock = {
  now: () =>
    typeof globalThis.performance === "undefined"
      ? Date.now()
      : globalThis.performance.now(),
};

function frozenSortedNumbers(values: Iterable<number>): readonly number[] {
  return Object.freeze([...values].sort((left, right) => left - right));
}

function frozenStrings(values: Iterable<string>): readonly string[] {
  return Object.freeze([...values]);
}

function physicalAttackKey(channel: number, midiNumber: number): string {
  return `${String(channel)}:${String(midiNumber)}`;
}

function finiteNonNegative(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? Math.max(0, value) : null;
}

function requirePositiveDuration(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number greater than zero`);
  }
  return value;
}

/**
 * Renderer- and framework-independent note evaluator for Learning mode.
 * It consumes the normalized MIDI contract directly and never reads SVG.
 */
export class PerformanceEvaluator {
  private target: EvaluationTarget = Object.freeze({
    runId: "practice-0",
    generation: 0,
    fingerprint: "none",
    expectedEvent: null,
  });
  private readonly consumedAcousticAttacks = new Set<string>();
  private readonly physicallyHeldAttacks = new Set<string>();
  private readonly matchedMidiNumbers = new Set<number>();
  private chordOpenedAt: number | null = null;
  private chordPausedAt: number | null = null;
  private completed = false;
  private performanceSequence = 0;
  private lastEffectiveAt = 0;
  private readonly policy: PerformanceEvaluatorPolicy;

  constructor(
    policy: Partial<PerformanceEvaluatorPolicy> = {},
    private readonly clock: PerformanceClock = browserPerformanceClock,
  ) {
    this.policy = Object.freeze({
      chordWindowMs: requirePositiveDuration(
        policy.chordWindowMs ??
          DEFAULT_PERFORMANCE_EVALUATOR_POLICY.chordWindowMs,
        "chordWindowMs",
      ),
    });
  }

  getPolicy(): PerformanceEvaluatorPolicy {
    return this.policy;
  }

  setTarget(target: EvaluationTarget): void {
    this.target = Object.freeze({ ...target });
    this.matchedMidiNumbers.clear();
    this.chordOpenedAt = null;
    this.chordPausedAt = null;
    this.completed = false;
  }

  clearPhysicalState(): void {
    this.physicallyHeldAttacks.clear();
  }

  clearPartialProgress(): void {
    this.matchedMidiNumbers.clear();
    this.chordOpenedAt = null;
    this.chordPausedAt = null;
    this.completed = false;
  }

  /** Freeze only the current partial chord, using the existing MIDI clock. */
  suspendChordWindow(now = this.clock.now()): ExpiredChordProgress | null {
    if (this.chordPausedAt !== null || this.chordOpenedAt === null || this.completed) return null;
    // A delayed browser callback must not resurrect a window already expired.
    if (now > this.chordOpenedAt + this.policy.chordWindowMs) {
      const target = this.target;
      return target.expectedEvent === null ? null : this.expireChordWindow(
        target.expectedEvent.id, target.generation, target.fingerprint, now,
      );
    }
    this.chordPausedAt = now;
    return null;
  }

  /** Shift its deadline by the paused time; this creates no attack or result. */
  resumeChordWindow(now = this.clock.now()): number | null {
    if (this.chordPausedAt !== null && this.chordOpenedAt !== null) {
      this.chordOpenedAt += Math.max(0, now - this.chordPausedAt);
    }
    this.chordPausedAt = null;
    return this.chordOpenedAt === null || this.completed ? null :
      this.chordOpenedAt + this.policy.chordWindowMs;
  }

  /** Read-only physical gate; a duplicate packet must not finish another target. */
  isNewAttack(event: MidiEvent): boolean {
    return event.type === "note-on" && event.velocity > 0 &&
      !this.physicallyHeldAttacks.has(physicalAttackKey(event.channel, event.note));
  }

  handleMidiEvent(event: MidiEvent, evaluationEnabled = true): EvaluationResult | null {
    if (event.type === "note-off") {
      this.physicallyHeldAttacks.delete(
        physicalAttackKey(event.channel, event.note),
      );
      return null;
    }

    if (event.type === "system-realtime" && event.realtimeType === "reset") {
      this.clearPhysicalState();
      return null;
    }

    if (
      event.type === "control-change" &&
      event.controller === 123
    ) {
      this.clearPhysicalChannel(event.channel);
      return null;
    }

    if (event.type !== "note-on") {
      return null;
    }

    // The parser already normalizes velocity zero to note-off. Keep this
    // defensive branch for direct domain callers and future adapters.
    if (event.velocity <= 0) {
      this.physicallyHeldAttacks.delete(
        physicalAttackKey(event.channel, event.note),
      );
      return null;
    }

    const attackKey = physicalAttackKey(event.channel, event.note);
    if (this.physicallyHeldAttacks.has(attackKey)) {
      return null;
    }
    this.physicallyHeldAttacks.add(attackKey);

    return this.evaluateAttack(event, evaluationEnabled);
  }

  isNewAcousticAttack(attack: AcousticAttack): boolean {
    return Number.isInteger(attack.midi) && attack.midi >= 21 && attack.midi <= 108 &&
      Number.isFinite(attack.capturedAtMs) && Number.isFinite(attack.observedAtMs) &&
      attack.confidence >= MIN_ACOUSTIC_CONFIDENCE && attack.confidence <= 1 &&
      !this.consumedAcousticAttacks.has(`${attack.generation}:${attack.id}`);
  }

  handleAcousticAttack(attack: AcousticAttack, evaluationEnabled = true): EvaluationResult | null {
    if (!this.isNewAcousticAttack(attack)) return null;
    this.consumedAcousticAttacks.add(`${attack.generation}:${attack.id}`);
    if (this.consumedAcousticAttacks.size > 512) this.consumedAcousticAttacks.delete(this.consumedAcousticAttacks.values().next().value!);
    return this.evaluateAttack({note:attack.midi, channel:null, velocity:null,
      timestamp:attack.capturedAtMs, observedAt:attack.observedAtMs,
      latencyMs:Math.max(0, attack.observedAtMs-attack.capturedAtMs), acoustic:attack}, evaluationEnabled);
  }

  /** Record an extra voice against an earlier confirmed target without touching the active chord. */
  recordHistoricalAcousticExtra(attack: AcousticAttack, target: EvaluationTarget): PerformanceEvent | null {
    if (!this.isNewAcousticAttack(attack)) return null;
    // Consume the identity even when the historical context is no longer eligible.
    this.handleAcousticAttack(attack, false);
    const expected = target.expectedEvent;
    if (target.runId !== this.target.runId || expected === null || expected.midiNumbers.includes(attack.midi)) return null;
    return this.createPerformanceEvent({note:attack.midi,channel:null,velocity:null,
      timestamp:attack.capturedAtMs,observedAt:attack.observedAtMs,
      latencyMs:Math.max(0,attack.observedAtMs-attack.capturedAtMs),acoustic:attack},
      expected,"extra",false,Math.max(0,attack.observedAtMs),target);
  }

  private evaluateAttack(event: EvaluatorAttack, evaluationEnabled: boolean): EvaluationResult | null {
    const expectedEvent = this.target.expectedEvent;
    if (!evaluationEnabled || this.chordPausedAt !== null || expectedEvent === null || this.completed) {
      return null;
    }

    const evaluatedAt = this.effectiveTimestamp(event);
    this.expireProgressBeforeAttack(expectedEvent, evaluatedAt);

    if (!expectedEvent.midiNumbers.includes(event.note)) {
      const classification =
        expectedEvent.midiNumbers.length > 1 ? "extra" : "incorrect";
      const performanceEvent = this.createPerformanceEvent(
        event,
        expectedEvent,
        classification,
        false,
        evaluatedAt,
      );
      const progress = this.progress(expectedEvent);
      return Object.freeze({
        type: "incorrect",
        completed: false,
        expectedEventId: expectedEvent.id,
        generation: this.target.generation,
        fingerprint: this.target.fingerprint,
        midiNumber: event.note,
        classification,
        ...progress,
        performanceEvent,
        windowExpiresAt:
          this.chordOpenedAt === null
            ? null
            : this.chordOpenedAt + this.policy.chordWindowMs,
      });
    }

    if (this.matchedMidiNumbers.has(event.note)) {
      return null;
    }

    if (expectedEvent.midiNumbers.length > 1 && this.chordOpenedAt === null) {
      this.chordOpenedAt = evaluatedAt;
    }
    this.matchedMidiNumbers.add(event.note);
    const progress = this.progress(expectedEvent);
    const eventCompleted = progress.missingMidiNumbers.length === 0;
    const performanceEvent = this.createPerformanceEvent(
      event,
      expectedEvent,
      "correct",
      eventCompleted,
      evaluatedAt,
    );

    if (eventCompleted) {
      this.completed = true;
      return Object.freeze({
        type: "correct",
        completed: true,
        expectedEventId: expectedEvent.id,
        generation: this.target.generation,
        fingerprint: this.target.fingerprint,
        ...progress,
        performanceEvent,
      });
    }

    const windowExpiresAt =
      (this.chordOpenedAt ?? evaluatedAt) + this.policy.chordWindowMs;
    return Object.freeze({
      type: "partial",
      completed: false,
      expectedEventId: expectedEvent.id,
      generation: this.target.generation,
      fingerprint: this.target.fingerprint,
      ...progress,
      performanceEvent,
      windowExpiresAt,
    });
  }

  expireChordWindow(
    expectedEventId: string,
    generation: number,
    fingerprint: string,
    now = this.clock.now(),
  ): ExpiredChordProgress | null {
    const expectedEvent = this.target.expectedEvent;
    if (
      expectedEvent === null ||
      expectedEvent.id !== expectedEventId ||
      this.target.generation !== generation ||
      this.target.fingerprint !== fingerprint ||
      this.completed ||
      this.chordPausedAt !== null ||
      this.chordOpenedAt === null ||
      this.matchedMidiNumbers.size === 0 ||
      now < this.chordOpenedAt + this.policy.chordWindowMs
    ) {
      return null;
    }

    const clearedMidiNumbers = frozenSortedNumbers(this.matchedMidiNumbers);
    this.matchedMidiNumbers.clear();
    this.chordOpenedAt = null;
    return Object.freeze({
      expectedEventId,
      generation,
      fingerprint,
      clearedMidiNumbers,
      missingMidiNumbers: frozenSortedNumbers(expectedEvent.midiNumbers),
    });
  }

  private clearPhysicalChannel(channel: number): void {
    const prefix = `${String(channel)}:`;
    for (const key of this.physicallyHeldAttacks) {
      if (key.startsWith(prefix)) {
        this.physicallyHeldAttacks.delete(key);
      }
    }
  }

  private effectiveTimestamp(event: EvaluatorAttack): number {
    const fallback = finiteNonNegative(this.clock.now()) ?? this.lastEffectiveAt;
    const candidate =
      finiteNonNegative(event.timestamp) ??
      finiteNonNegative(event.observedAt) ??
      fallback;
    this.lastEffectiveAt = Math.max(this.lastEffectiveAt, candidate);
    return this.lastEffectiveAt;
  }

  private expireProgressBeforeAttack(
    expectedEvent: ExpectedEvent,
    evaluatedAt: number,
  ): void {
    if (
      expectedEvent.midiNumbers.length > 1 &&
      this.chordOpenedAt !== null &&
      evaluatedAt > this.chordOpenedAt + this.policy.chordWindowMs
    ) {
      this.matchedMidiNumbers.clear();
      this.chordOpenedAt = null;
    }
  }

  private progress(expectedEvent: ExpectedEvent): {
    readonly matchedMidiNumbers: readonly number[];
    readonly missingMidiNumbers: readonly number[];
    readonly matchedNoteIds: readonly string[];
  } {
    const matchedMidiNumbers = frozenSortedNumbers(this.matchedMidiNumbers);
    const missingMidiNumbers = frozenSortedNumbers(
      expectedEvent.midiNumbers.filter(
        (midiNumber) => !this.matchedMidiNumbers.has(midiNumber),
      ),
    );
    const matchedNoteIds = frozenStrings(
      expectedEvent.notes
        .filter((note) => this.matchedMidiNumbers.has(note.midiNumber))
        .map((note) => note.noteId),
    );
    return { matchedMidiNumbers, missingMidiNumbers, matchedNoteIds };
  }

  private createPerformanceEvent(
    event: EvaluatorAttack,
    expectedEvent: ExpectedEvent,
    classification: PerformanceEventClassification,
    completesEvent: boolean,
    evaluatedAt: number,
    target: EvaluationTarget = this.target,
  ): PerformanceEvent {
    const sequence = ++this.performanceSequence;
    return Object.freeze({
      id: `${target.runId}/performance/${String(sequence)}`,
      runId: target.runId,
      sequence,
      generation: target.generation,
      scoreId: expectedEvent.scoreId,
      expectedEventId: expectedEvent.id,
      expectedNoteIds: Object.freeze([...expectedEvent.noteIds]),
      midiNumber: event.note,
      channel: event.channel,
      velocity: event.velocity,
      classification,
      completesEvent,
      midiTimestamp: event.acoustic ? null : event.timestamp,
      inputSource: event.acoustic ? "microphone" : "midi",
      acousticAttackId: event.acoustic?.id ?? null,
      confidence: event.acoustic?.confidence ?? null,
      capturedAtMs: event.acoustic?.capturedAtMs ?? null,
      deliveredAtMs: event.observedAt,
      observedAt: event.observedAt,
      evaluatedAt,
      latencyMs: event.latencyMs,
      practiceMode: "learning",
      rhythmEvaluationId: null,
      scoreNoteId: null,
      pitchResult: classification,
      expectedOnsetMs: null,
      actualAttackMs: null,
      timingOffsetMs: null,
      timingResult: "not-evaluated",
      expectedDurationMs: null,
      physicalKeyDurationMs: null,
      effectiveSoundingDurationMs: null,
      durationResult: "not-evaluated",
    });
  }
}
