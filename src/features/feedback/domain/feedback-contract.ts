import type { AnalysisSnapshot } from "@/features/history/domain/practice-attempt";

export const FEEDBACK_SCHEMA_VERSION = 1 as const;
export const FEEDBACK_PROMPT_VERSION = "piano-coach-1";
export type FeedbackDimension = "notes" | "rhythm" | "keyDuration" | "general";
export interface FeedbackStatement {
  readonly type: "observation" | "suggestion";
  readonly text: string;
  readonly dimension: FeedbackDimension;
  readonly evidenceIds: readonly string[];
}
export interface FeedbackReport {
  readonly summary: FeedbackStatement;
  readonly strengths: readonly FeedbackStatement[];
  readonly priorities: readonly FeedbackStatement[];
  readonly exercise: { readonly text: string; readonly minutes: number; readonly evidenceIds: readonly string[] };
  readonly comparison: FeedbackStatement | null;
  readonly limitations: readonly string[];
  /** References only. The application resolves and validates the real fragment on click. */
  readonly practiceEvidenceIds: readonly string[];
}
export interface FeedbackResult {
  readonly schemaVersion: 1;
  readonly requestId: string;
  readonly snapshotId: string;
  readonly fingerprint: string;
  readonly model: string;
  readonly createdAt: number;
  readonly attempts: readonly { readonly id: string; readonly revision: number; readonly scoreVersion: string }[];
  readonly report: FeedbackReport;
}
export interface FeedbackRequest {
  readonly requestId: string;
  readonly snapshot: AnalysisSnapshot;
  readonly regenerate?: boolean;
}
export interface FeedbackConfiguration {
  readonly configured: boolean;
  readonly model: string;
  readonly limits: { readonly inputBytes: number; readonly outputTokens: number; readonly timeoutMs: number; readonly requestsPerMinute: number; readonly requestsPerHour: number; readonly concurrency: number };
}
export interface FeedbackFailure { readonly code: string; readonly message: string; }
