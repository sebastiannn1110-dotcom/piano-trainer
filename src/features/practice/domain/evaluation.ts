import type { ExpectedEvent } from "@/features/score/domain";

export type PerformanceEventClassification =
  | "correct"
  | "incorrect"
  | "extra";

export type PerformanceTimingResult =
  | "early"
  | "onTime"
  | "late"
  | "not-evaluated";

export type PerformanceDurationResult =
  | "short"
  | "ok"
  | "long"
  | "pending"
  | "not-evaluated";

export interface EvaluationTarget {
  readonly runId: string;
  readonly generation: number;
  readonly fingerprint: string;
  readonly expectedEvent: ExpectedEvent | null;
}

/**
 * One accepted musical attempt. This intentionally keeps MIDI and reception
 * clocks separate so later rhythm work does not have to reinterpret Phase 4
 * records.
 */
export interface PerformanceEvent {
  readonly id: string;
  readonly runId: string;
  readonly sequence: number;
  readonly generation: number;
  readonly scoreId: string;
  readonly expectedEventId: string;
  readonly expectedNoteIds: readonly string[];
  readonly midiNumber: number;
  readonly channel: number | null;
  readonly velocity: number | null;
  readonly inputSource?: "midi" | "microphone";
  readonly acousticAttackId?: string | null;
  readonly confidence?: number | null;
  readonly capturedAtMs?: number | null;
  readonly deliveredAtMs?: number | null;
  readonly classification: PerformanceEventClassification;
  readonly completesEvent: boolean;
  readonly midiTimestamp: number | null;
  readonly observedAt: number | null;
  readonly evaluatedAt: number;
  readonly latencyMs: number | null;
  /** Phase 5 dimensions remain explicitly unevaluated in Learning mode. */
  readonly practiceMode: "learning" | "rhythm";
  readonly rhythmEvaluationId: string | null;
  readonly scoreNoteId: string | null;
  readonly pitchResult: PerformanceEventClassification;
  readonly expectedOnsetMs: number | null;
  readonly actualAttackMs: number | null;
  readonly timingOffsetMs: number | null;
  readonly timingResult: PerformanceTimingResult;
  readonly expectedDurationMs: number | null;
  readonly physicalKeyDurationMs: number | null;
  readonly effectiveSoundingDurationMs: number | null;
  readonly durationResult: PerformanceDurationResult;
}

interface EvaluationResultBase {
  readonly expectedEventId: string;
  readonly generation: number;
  readonly fingerprint: string;
  readonly matchedMidiNumbers: readonly number[];
  readonly missingMidiNumbers: readonly number[];
  readonly matchedNoteIds: readonly string[];
  readonly performanceEvent: PerformanceEvent;
}

export interface PartialEvaluationResult extends EvaluationResultBase {
  readonly type: "partial";
  readonly completed: false;
  readonly windowExpiresAt: number;
}

export interface IncorrectEvaluationResult extends EvaluationResultBase {
  readonly type: "incorrect";
  readonly completed: false;
  readonly midiNumber: number;
  readonly classification: "incorrect" | "extra";
  readonly windowExpiresAt: number | null;
}

export interface CorrectEvaluationResult extends EvaluationResultBase {
  readonly type: "correct";
  readonly completed: true;
}

export type EvaluationResult =
  | PartialEvaluationResult
  | IncorrectEvaluationResult
  | CorrectEvaluationResult;

export interface ExpiredChordProgress {
  readonly expectedEventId: string;
  readonly generation: number;
  readonly fingerprint: string;
  readonly clearedMidiNumbers: readonly number[];
  readonly missingMidiNumbers: readonly number[];
}

export interface PerformanceEvaluatorPolicy {
  readonly chordWindowMs: number;
}

export const DEFAULT_PERFORMANCE_EVALUATOR_POLICY: PerformanceEvaluatorPolicy =
  Object.freeze({
    chordWindowMs: 800,
  });

export interface PerformanceClock {
  now(): number;
}
