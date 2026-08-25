import type { ExpectedEvent } from "@/features/score/domain";

export type PerformanceEventClassification =
  | "correct"
  | "incorrect"
  | "extra";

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
  readonly channel: number;
  readonly velocity: number;
  readonly classification: PerformanceEventClassification;
  readonly completesEvent: boolean;
  readonly midiTimestamp: number | null;
  readonly observedAt: number | null;
  readonly evaluatedAt: number;
  readonly latencyMs: number | null;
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
    chordWindowMs: 300,
  });

export interface PerformanceClock {
  now(): number;
}
