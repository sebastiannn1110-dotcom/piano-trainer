import type { RhythmDurationPolicy } from "./rhythm-policy";

export type RhythmPitchResult =
  | "correct"
  | "incorrect"
  | "extra"
  | "missed";

export type RhythmTimingResult = "early" | "onTime" | "late" | "missed";

export type RhythmDurationResult = "short" | "ok" | "long";

export type RhythmChordResult =
  | "pending"
  | "withinTolerance"
  | "tooWide";

/** One note in a tempo-resolved Rhythm-mode agenda. */
export interface ScheduledRhythmNote {
  readonly expectedEventId: string;
  /** Canonical id kept for backwards-compatible single-note consumers. */
  readonly scoreNoteId: string;
  /**
   * Every notated head represented by this physical piano key. Unisons are a
   * single playable target even when MusicXML contains one head per voice or
   * staff.
   */
  readonly scoreNoteIds?: readonly string[];
  readonly midiNumber: number;
  /**
   * Active transport time. Pauses are excluded; a count-in offset may be
   * included as long as attacks use the same timeline basis.
   */
  readonly expectedOnsetMs: number;
  readonly expectedDurationMs: number;
}

export interface RhythmAttack {
  readonly midiNumber: number;
  readonly channel: number;
  readonly velocity: number;
  /** Active transport time from PracticeClock, never a wall-clock timestamp. */
  readonly actualOnsetMs: number;
}

export interface RhythmChordEvaluation {
  readonly expectedEventId: string;
  readonly expectedNoteCount: number;
  readonly matchedNoteCount: number;
  readonly firstAttackMs: number;
  readonly lastAttackMs: number;
  readonly spreadMs: number;
  readonly toleranceMs: number;
  readonly result: RhythmChordResult;
}

export interface RhythmAttackEvaluation {
  readonly type: "attack";
  readonly id: string;
  readonly midiNumber: number;
  readonly channel: number;
  readonly velocity: number;
  readonly pitchResult: Exclude<RhythmPitchResult, "missed">;
  readonly expectedEventId: string | null;
  readonly scoreNoteId: string | null;
  readonly scoreNoteIds: readonly string[];
  readonly expectedOnsetMs: number | null;
  readonly actualOnsetMs: number;
  readonly timingOffsetMs: number | null;
  readonly timingResult: Exclude<RhythmTimingResult, "missed"> | null;
  readonly expectedDurationMs: number | null;
  readonly durationResult: null;
  readonly chord: RhythmChordEvaluation | null;
}

export interface RhythmMissedEvaluation {
  readonly type: "missed";
  readonly id: string;
  readonly expectedEventId: string;
  readonly scoreNoteIds: readonly string[];
  readonly midiNumbers: readonly number[];
  readonly pitchResult: "missed";
  readonly expectedOnsetMs: number;
  readonly actualOnsetMs: null;
  readonly timingOffsetMs: null;
  readonly timingResult: "missed";
  readonly durationResult: null;
}

export type RhythmEvaluation =
  | RhythmAttackEvaluation
  | RhythmMissedEvaluation;

function requireDuration(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite non-negative number`);
  }
  return value;
}

export function classifyTiming(
  offsetMs: number,
  toleranceMs: number,
): Exclude<RhythmTimingResult, "missed"> {
  if (!Number.isFinite(offsetMs)) {
    throw new RangeError("Timing offset must be finite");
  }
  requireDuration(toleranceMs, "Timing tolerance");
  if (offsetMs < -toleranceMs) {
    return "early";
  }
  if (offsetMs > toleranceMs) {
    return "late";
  }
  return "onTime";
}

export function classifyDuration(
  expectedDurationMs: number,
  actualDurationMs: number,
  policy: RhythmDurationPolicy,
): RhythmDurationResult {
  if (!Number.isFinite(expectedDurationMs) || expectedDurationMs <= 0) {
    throw new RangeError("Expected duration must be finite and greater than zero");
  }
  requireDuration(actualDurationMs, "Actual duration");

  const ratio = actualDurationMs / expectedDurationMs;
  if (ratio < policy.minimumRatio) {
    return "short";
  }
  if (ratio > policy.maximumRatio) {
    return "long";
  }
  return "ok";
}
