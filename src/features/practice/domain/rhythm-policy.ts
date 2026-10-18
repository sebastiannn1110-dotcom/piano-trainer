export type RhythmPresetId = "beginner" | "normal" | "strict";

export interface RhythmDurationPolicy {
  /** Inclusive lower bound relative to the expected sounding duration. */
  readonly minimumRatio: number;
  /** Inclusive upper bound relative to the expected sounding duration. */
  readonly maximumRatio: number;
}

export interface RhythmEvaluationPolicy {
  readonly id: RhythmPresetId;
  readonly label: string;
  /** Inclusive early/late tolerance around the expected onset. */
  readonly timingToleranceMs: number;
  /** Inclusive window used to associate an attack with an expected note. */
  readonly associationWindowMs: number;
  /** Maximum inclusive difference between the first and last chord attacks. */
  readonly chordSpreadToleranceMs: number;
  readonly duration: RhythmDurationPolicy;
}

function freezePolicy(
  policy: RhythmEvaluationPolicy,
): RhythmEvaluationPolicy {
  return Object.freeze({
    ...policy,
    duration: Object.freeze({ ...policy.duration }),
  });
}

/**
 * The single source of truth for Rhythm-mode scoring tolerances. Timing and
 * association are intentionally separate: a correctly pitched late attack can
 * still be associated without being classified as on time.
 */
export const RHYTHM_PRESETS: Readonly<
  Record<RhythmPresetId, RhythmEvaluationPolicy>
> = Object.freeze({
  beginner: freezePolicy({
    id: "beginner",
    label: "Principiante",
    timingToleranceMs: 250,
    associationWindowMs: 500,
    chordSpreadToleranceMs: 200,
    duration: {
      minimumRatio: 0.5,
      maximumRatio: 1.5,
    },
  }),
  normal: freezePolicy({
    id: "normal",
    label: "Normal",
    timingToleranceMs: 150,
    associationWindowMs: 350,
    chordSpreadToleranceMs: 120,
    duration: {
      minimumRatio: 0.7,
      maximumRatio: 1.3,
    },
  }),
  strict: freezePolicy({
    id: "strict",
    label: "Estricto",
    timingToleranceMs: 80,
    associationWindowMs: 250,
    chordSpreadToleranceMs: 70,
    duration: {
      minimumRatio: 0.85,
      maximumRatio: 1.15,
    },
  }),
});

export function resolveRhythmPolicy(
  policy: RhythmPresetId | RhythmEvaluationPolicy,
): RhythmEvaluationPolicy {
  if (typeof policy === "string") {
    return RHYTHM_PRESETS[policy];
  }

  if (
    !Number.isFinite(policy.timingToleranceMs) ||
    policy.timingToleranceMs < 0 ||
    !Number.isFinite(policy.associationWindowMs) ||
    policy.associationWindowMs < policy.timingToleranceMs ||
    !Number.isFinite(policy.chordSpreadToleranceMs) ||
    policy.chordSpreadToleranceMs < 0 ||
    !Number.isFinite(policy.duration.minimumRatio) ||
    policy.duration.minimumRatio <= 0 ||
    !Number.isFinite(policy.duration.maximumRatio) ||
    policy.duration.maximumRatio < policy.duration.minimumRatio
  ) {
    throw new RangeError("Invalid rhythm evaluation policy");
  }

  return freezePolicy(policy);
}
