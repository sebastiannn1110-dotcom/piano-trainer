import {
  classifyTiming,
  type RhythmAttack,
  type RhythmAttackEvaluation,
  type RhythmChordEvaluation,
  type RhythmMissedEvaluation,
  type ScheduledRhythmNote,
} from "./rhythm-evaluation";
import {
  resolveRhythmPolicy,
  type RhythmEvaluationPolicy,
  type RhythmPresetId,
} from "./rhythm-policy";

interface ScheduledNoteState {
  readonly note: ScheduledRhythmNote;
  status: "pending" | "matched" | "missed";
  attackMs: number | null;
}

export interface RhythmResolvedNoteState {
  readonly scoreNoteId: string;
  readonly status: "matched" | "missed";
  readonly attackMs: number | null;
}

function requireFiniteNonNegative(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite non-negative number`);
  }
  return value;
}

function validateSchedule(
  schedule: readonly ScheduledRhythmNote[],
): readonly ScheduledRhythmNote[] {
  const scoreNoteIds = new Set<string>();
  const physicalTargets = new Set<string>();
  const onsetByExpectedEvent = new Map<string, number>();
  return Object.freeze(
    schedule
      .map((note) => {
        if (note.expectedEventId.length === 0 || note.scoreNoteId.length === 0) {
          throw new RangeError("Rhythm schedule identifiers cannot be empty");
        }
        const representedIds = note.scoreNoteIds ?? [note.scoreNoteId];
        if (
          representedIds.length === 0 ||
          !representedIds.includes(note.scoreNoteId)
        ) {
          throw new RangeError(
            "A rhythm target must include its canonical score note id",
          );
        }
        for (const scoreNoteId of representedIds) {
          if (scoreNoteId.length === 0 || scoreNoteIds.has(scoreNoteId)) {
            throw new RangeError(`Duplicate score note id: ${scoreNoteId}`);
          }
          scoreNoteIds.add(scoreNoteId);
        }
        if (!Number.isInteger(note.midiNumber) || note.midiNumber < 0 || note.midiNumber > 127) {
          throw new RangeError(`Invalid MIDI note: ${String(note.midiNumber)}`);
        }
        requireFiniteNonNegative(note.expectedOnsetMs, "Expected onset");
        if (!Number.isFinite(note.expectedDurationMs) || note.expectedDurationMs <= 0) {
          throw new RangeError("Expected duration must be finite and greater than zero");
        }
        const eventOnset = onsetByExpectedEvent.get(note.expectedEventId);
        if (eventOnset !== undefined && eventOnset !== note.expectedOnsetMs) {
          throw new RangeError(
            `Expected event ${note.expectedEventId} has inconsistent onsets`,
          );
        }
        onsetByExpectedEvent.set(note.expectedEventId, note.expectedOnsetMs);
        const physicalTarget = [
          note.expectedEventId,
          String(note.expectedOnsetMs),
          String(note.midiNumber),
        ].join("|");
        if (physicalTargets.has(physicalTarget)) {
          throw new RangeError(
            `Duplicate physical rhythm target: ${physicalTarget}`,
          );
        }
        physicalTargets.add(physicalTarget);
        return Object.freeze({
          ...note,
          scoreNoteIds: Object.freeze([...representedIds]),
        });
      })
      .sort(
        (left, right) =>
          left.expectedOnsetMs - right.expectedOnsetMs ||
          left.expectedEventId.localeCompare(right.expectedEventId) ||
          left.midiNumber - right.midiNumber ||
          left.scoreNoteId.localeCompare(right.scoreNoteId),
      ),
  );
}

function byNearestOnset(
  actualOnsetMs: number,
): (left: ScheduledNoteState, right: ScheduledNoteState) => number {
  return (left, right) =>
    Math.abs(left.note.expectedOnsetMs - actualOnsetMs) -
      Math.abs(right.note.expectedOnsetMs - actualOnsetMs) ||
    left.note.expectedOnsetMs - right.note.expectedOnsetMs ||
    left.note.scoreNoteId.localeCompare(right.note.scoreNoteId);
}

/**
 * Associates live attacks with the nearest pending pitch in a tempo-resolved
 * agenda. The caller owns PracticeClock and calls collectMissed as transport
 * time advances; React renders and wall-clock intervals are outside this
 * contract. During count-in the caller either withholds collectMissed or uses a
 * schedule carrying the same count-in offset as the clock.
 */
export class RhythmEvaluator {
  private states: ScheduledNoteState[] = [];
  private readonly policy: RhythmEvaluationPolicy;
  private evaluationSequence = 0;

  constructor(
    schedule: readonly ScheduledRhythmNote[],
    policy: RhythmPresetId | RhythmEvaluationPolicy = "normal",
  ) {
    this.policy = resolveRhythmPolicy(policy);
    this.setSchedule(schedule);
  }

  getPolicy(): RhythmEvaluationPolicy {
    return this.policy;
  }

  setSchedule(schedule: readonly ScheduledRhythmNote[]): void {
    this.states = validateSchedule(schedule).map((note) => ({
      note,
      status: "pending",
      attackMs: null,
    }));
    this.evaluationSequence = 0;
  }

  reset(): void {
    for (const state of this.states) {
      state.status = "pending";
      state.attackMs = null;
    }
    this.evaluationSequence = 0;
  }

  /**
   * Restores already-resolved score notes after a paused tempo rebuild. This
   * prevents a new schedule from re-emitting historical misses or matching a
   * second attack to a note that was already played.
   */
  restoreResolvedNotes(
    resolutions: readonly RhythmResolvedNoteState[],
    priorEvaluationCount = resolutions.length,
  ): void {
    if (!Number.isInteger(priorEvaluationCount) || priorEvaluationCount < 0) {
      throw new RangeError("Prior evaluation count must be a non-negative integer");
    }
    const resolutionByNote = new Map<string, RhythmResolvedNoteState>();
    for (const resolution of resolutions) {
      if (resolutionByNote.has(resolution.scoreNoteId)) {
        throw new RangeError(
          `Duplicate rhythm resolution: ${resolution.scoreNoteId}`,
        );
      }
      if (
        resolution.status === "matched" &&
        (resolution.attackMs === null ||
          !Number.isFinite(resolution.attackMs) ||
          resolution.attackMs < 0)
      ) {
        throw new RangeError("Matched rhythm resolution requires an attack");
      }
      resolutionByNote.set(resolution.scoreNoteId, resolution);
    }

    for (const [scoreNoteId] of resolutionByNote) {
      if (
        !this.states.some((state) =>
          (state.note.scoreNoteIds ?? [state.note.scoreNoteId]).includes(
            scoreNoteId,
          ),
        )
      ) {
        throw new RangeError(`Unknown rhythm score note: ${scoreNoteId}`);
      }
    }
    for (const state of this.states) {
      const resolution = (state.note.scoreNoteIds ?? [state.note.scoreNoteId])
        .map((scoreNoteId) => resolutionByNote.get(scoreNoteId))
        .find((candidate) => candidate !== undefined);
      if (resolution === undefined) {
        continue;
      }
      state.status = resolution.status;
      state.attackMs = resolution.attackMs;
    }
    this.evaluationSequence = Math.max(
      this.evaluationSequence,
      priorEvaluationCount,
    );
  }

  evaluateAttack(attack: RhythmAttack): RhythmAttackEvaluation {
    this.validateAttack(attack);
    const candidate = this.nearestPitchCandidate(attack);
    if (candidate !== null) {
      candidate.status = "matched";
      candidate.attackMs = attack.actualOnsetMs;
      return this.matchedAttack(attack, candidate);
    }

    const nearby = this.nearestPendingCandidate(attack.actualOnsetMs);
    if (nearby === null) {
      return this.unmatchedAttack(attack, null, "extra");
    }
    return this.unmatchedAttack(attack, nearby, "incorrect");
  }

  /**
   * Marks every pending note whose inclusive association window has elapsed.
   * Results are grouped by expected event and can only be emitted once.
   */
  collectMissed(musicalTimeMs: number): readonly RhythmMissedEvaluation[] {
    requireFiniteNonNegative(musicalTimeMs, "Musical time");
    const expired = this.states.filter(
      (state) =>
        state.status === "pending" &&
        musicalTimeMs >
          state.note.expectedOnsetMs + this.policy.associationWindowMs,
    );
    if (expired.length === 0) {
      return Object.freeze([]);
    }

    for (const state of expired) {
      state.status = "missed";
    }

    const byEvent = new Map<string, ScheduledNoteState[]>();
    for (const state of expired) {
      const group = byEvent.get(state.note.expectedEventId) ?? [];
      group.push(state);
      byEvent.set(state.note.expectedEventId, group);
    }

    return Object.freeze(
      [...byEvent.entries()].map(([expectedEventId, states]) => {
        const ordered = [...states].sort(
          (left, right) =>
            left.note.midiNumber - right.note.midiNumber ||
            left.note.scoreNoteId.localeCompare(right.note.scoreNoteId),
        );
        const anchor = ordered[0];
        if (anchor === undefined) {
          throw new Error("Cannot emit an empty missed group");
        }
        return Object.freeze({
          type: "missed" as const,
          id: this.nextId("missed"),
          expectedEventId,
          scoreNoteIds: Object.freeze(
            ordered.flatMap((state) =>
              state.note.scoreNoteIds ?? [state.note.scoreNoteId],
            ),
          ),
          midiNumbers: Object.freeze(
            ordered.map((state) => state.note.midiNumber),
          ),
          pitchResult: "missed" as const,
          expectedOnsetMs: anchor.note.expectedOnsetMs,
          actualOnsetMs: null,
          timingOffsetMs: null,
          timingResult: "missed" as const,
          durationResult: null,
        });
      }),
    );
  }

  private validateAttack(attack: RhythmAttack): void {
    if (!Number.isInteger(attack.midiNumber) || attack.midiNumber < 0 || attack.midiNumber > 127) {
      throw new RangeError(`Invalid MIDI note: ${String(attack.midiNumber)}`);
    }
    if (!Number.isInteger(attack.channel) || attack.channel < 0 || attack.channel > 15) {
      throw new RangeError(`Invalid MIDI channel: ${String(attack.channel)}`);
    }
    if (!Number.isInteger(attack.velocity) || attack.velocity <= 0 || attack.velocity > 127) {
      throw new RangeError(`Invalid note-on velocity: ${String(attack.velocity)}`);
    }
    requireFiniteNonNegative(attack.actualOnsetMs, "Actual onset");
  }

  private nearestPitchCandidate(
    attack: RhythmAttack,
  ): ScheduledNoteState | null {
    return (
      this.states
        .filter(
          (state) =>
            state.status === "pending" &&
            state.note.midiNumber === attack.midiNumber &&
            Math.abs(state.note.expectedOnsetMs - attack.actualOnsetMs) <=
              this.policy.associationWindowMs,
        )
        .sort(byNearestOnset(attack.actualOnsetMs))[0] ?? null
    );
  }

  private nearestPendingCandidate(
    actualOnsetMs: number,
  ): ScheduledNoteState | null {
    return (
      this.states
        .filter(
          (state) =>
            state.status === "pending" &&
            Math.abs(state.note.expectedOnsetMs - actualOnsetMs) <=
              this.policy.associationWindowMs,
        )
        .sort(byNearestOnset(actualOnsetMs))[0] ?? null
    );
  }

  private matchedAttack(
    attack: RhythmAttack,
    state: ScheduledNoteState,
  ): RhythmAttackEvaluation {
    const { note } = state;
    const timingOffsetMs = attack.actualOnsetMs - note.expectedOnsetMs;
    return Object.freeze({
      type: "attack",
      id: this.nextId("attack"),
      midiNumber: attack.midiNumber,
      channel: attack.channel,
      velocity: attack.velocity,
      pitchResult: "correct",
      expectedEventId: note.expectedEventId,
      scoreNoteId: note.scoreNoteId,
      scoreNoteIds: Object.freeze([
        ...(note.scoreNoteIds ?? [note.scoreNoteId]),
      ]),
      expectedOnsetMs: note.expectedOnsetMs,
      actualOnsetMs: attack.actualOnsetMs,
      timingOffsetMs,
      timingResult: classifyTiming(
        timingOffsetMs,
        this.policy.timingToleranceMs,
      ),
      expectedDurationMs: note.expectedDurationMs,
      durationResult: null,
      chord: this.chordEvaluation(note.expectedEventId),
    });
  }

  private unmatchedAttack(
    attack: RhythmAttack,
    state: ScheduledNoteState | null,
    pitchResult: "incorrect" | "extra",
  ): RhythmAttackEvaluation {
    const note = state?.note ?? null;
    const timingOffsetMs =
      note === null ? null : attack.actualOnsetMs - note.expectedOnsetMs;
    return Object.freeze({
      type: "attack",
      id: this.nextId("attack"),
      midiNumber: attack.midiNumber,
      channel: attack.channel,
      velocity: attack.velocity,
      pitchResult,
      expectedEventId: note?.expectedEventId ?? null,
      scoreNoteId: null,
      scoreNoteIds: Object.freeze([]),
      expectedOnsetMs: note?.expectedOnsetMs ?? null,
      actualOnsetMs: attack.actualOnsetMs,
      timingOffsetMs,
      timingResult:
        timingOffsetMs === null
          ? null
          : classifyTiming(timingOffsetMs, this.policy.timingToleranceMs),
      expectedDurationMs: null,
      durationResult: null,
      chord: null,
    });
  }

  private chordEvaluation(
    expectedEventId: string,
  ): RhythmChordEvaluation | null {
    const group = this.states.filter(
      (state) => state.note.expectedEventId === expectedEventId,
    );
    if (group.length <= 1) {
      return null;
    }
    const attacks = group.flatMap((state) =>
      state.attackMs === null ? [] : [state.attackMs],
    );
    const firstAttackMs = Math.min(...attacks);
    const lastAttackMs = Math.max(...attacks);
    const spreadMs = lastAttackMs - firstAttackMs;
    const complete = attacks.length === group.length;
    return Object.freeze({
      expectedEventId,
      expectedNoteCount: group.length,
      matchedNoteCount: attacks.length,
      firstAttackMs,
      lastAttackMs,
      spreadMs,
      toleranceMs: this.policy.chordSpreadToleranceMs,
      result: complete
        ? spreadMs <= this.policy.chordSpreadToleranceMs
          ? "withinTolerance"
          : "tooWide"
        : "pending",
    });
  }

  private nextId(kind: "attack" | "missed"): string {
    this.evaluationSequence += 1;
    return `rhythm/${kind}/${String(this.evaluationSequence)}`;
  }
}
