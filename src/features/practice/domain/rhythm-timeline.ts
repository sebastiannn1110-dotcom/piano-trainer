import type { ExpectedEvent } from "@/features/score/domain/expected-event";
import type {
  Score,
  TempoChange,
  TimeSignature,
} from "@/features/score/domain/score";

export const MIN_PRACTICE_SPEED_PERCENT = 25;
export const MAX_PRACTICE_SPEED_PERCENT = 150;
export const DEFAULT_RHYTHM_BPM = 120;

const FLOAT_TOLERANCE = 1e-9;

export interface RhythmTimelineOptions {
  /** Percentage of the notated tempo. Valid range: 25–150. */
  readonly speedPercent?: number;
  /** A count-in is exactly one metric measure when enabled. */
  readonly countIn?: boolean;
  /** Used only when the score does not provide a valid tempo. */
  readonly fallbackBpm?: number;
  /**
   * Silent time after the visual score end reserved for late association and
   * release/sustain duration evaluation.
   */
  readonly completionTailMs?: number;
}

export interface RhythmTempoSegment {
  readonly startBeat: number;
  readonly endBeat: number;
  readonly startScoreMs: number;
  readonly endScoreMs: number;
  readonly originalBpm: number;
  readonly effectiveBpm: number;
}

export interface RhythmMeasureSpan {
  readonly measureId: string;
  readonly measureIndex: number;
  readonly displayMeasureNumber: string;
  readonly timeSignature: TimeSignature;
  readonly startBeat: number;
  readonly endBeat: number;
  readonly startElapsedMs: number;
  readonly endElapsedMs: number;
}

export interface RhythmBeatTick {
  readonly kind: "count-in" | "score";
  readonly measureIndex: number;
  readonly beatInMeasure: number;
  readonly scoreBeat: number;
  readonly elapsedMs: number;
  readonly accent: boolean;
  readonly originalBpm: number;
  readonly effectiveBpm: number;
}

export interface TimedExpectedNote {
  readonly noteId: string;
  readonly midiNumber: number;
  readonly durationMs: number;
  readonly releaseElapsedMs: number;
}

export interface TimedExpectedEvent {
  readonly event: ExpectedEvent;
  readonly onsetElapsedMs: number;
  readonly releaseElapsedMs: number;
  readonly durationMs: number;
  readonly notes: readonly TimedExpectedNote[];
}

export interface RhythmTimeline {
  readonly scoreId: string;
  readonly speedPercent: number;
  readonly countInEnabled: boolean;
  readonly countInDurationMs: number;
  readonly countInQuarterBeats: number;
  readonly scoreStartElapsedMs: number;
  readonly scoreDurationBeats: number;
  readonly scoreDurationMs: number;
  readonly completionTailMs: number;
  readonly totalDurationMs: number;
  readonly initialOriginalBpm: number;
  readonly initialEffectiveBpm: number;
  readonly initialTimeSignature: TimeSignature;
  readonly tempoSegments: readonly RhythmTempoSegment[];
  readonly measures: readonly RhythmMeasureSpan[];
  readonly beats: readonly RhythmBeatTick[];
  readonly expectedEvents: readonly TimedExpectedEvent[];
}

export type RhythmPositionPhase = "count-in" | "score" | "completed";

export interface RhythmPosition {
  readonly phase: RhythmPositionPhase;
  readonly elapsedMs: number;
  /** Negative during count-in, zero at the first instant of the score. */
  readonly scoreElapsedMs: number;
  /** Quarter-note position; negative values identify the count-in. */
  readonly scoreBeat: number;
  readonly measureIndex: number;
  readonly displayMeasureNumber: string | null;
  readonly beatInMeasure: number;
  readonly originalBpm: number;
  readonly effectiveBpm: number;
}

interface NormalizedTempoChange {
  readonly onsetBeats: number;
  readonly bpm: number;
  readonly order: number;
}

function assertPositiveFinite(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number`);
  }
  return value;
}

function normalizeSpeedPercent(value: number | undefined): number {
  const speedPercent = value ?? 100;
  if (
    !Number.isFinite(speedPercent) ||
    speedPercent < MIN_PRACTICE_SPEED_PERCENT ||
    speedPercent > MAX_PRACTICE_SPEED_PERCENT
  ) {
    throw new RangeError(
      `Practice speed must be between ${String(MIN_PRACTICE_SPEED_PERCENT)} and ${String(MAX_PRACTICE_SPEED_PERCENT)} percent`,
    );
  }
  return speedPercent;
}

function validTimeSignature(signature: TimeSignature | null): signature is TimeSignature {
  return (
    signature !== null &&
    Number.isInteger(signature.beats) &&
    signature.beats > 0 &&
    Number.isInteger(signature.beatType) &&
    signature.beatType > 0
  );
}

function initialTimeSignature(score: Score): TimeSignature {
  const firstMeasureSignature = score.measures[0]?.timeSignature ?? null;
  const firstDeclaredSignature = score.measures.find((measure) =>
    validTimeSignature(measure.timeSignature),
  )?.timeSignature;
  const signature =
    validTimeSignature(firstMeasureSignature)
      ? firstMeasureSignature
      : validTimeSignature(score.timeSignature)
        ? score.timeSignature
        : firstDeclaredSignature !== undefined &&
            validTimeSignature(firstDeclaredSignature)
          ? firstDeclaredSignature
          : { beats: 4, beatType: 4 };
  return Object.freeze({ beats: signature.beats, beatType: signature.beatType });
}

function scoreDurationBeats(
  score: Score,
  expectedEvents: readonly ExpectedEvent[],
): number {
  const measureDuration = score.measures.reduce(
    (total, measure) => total + Math.max(0, measure.durationBeats),
    0,
  );
  const expectedDuration = expectedEvents.reduce(
    (latest, event) =>
      Math.max(latest, event.onsetBeats + Math.max(0, event.durationBeats)),
    0,
  );
  return Math.max(measureDuration, expectedDuration);
}

function normalizeTempoChanges(
  changes: readonly TempoChange[],
  durationBeats: number,
): readonly NormalizedTempoChange[] {
  const normalized = changes
    .map((change, order) => ({
      onsetBeats: change.onsetBeats,
      bpm: change.bpm,
      order,
    }))
    .filter(
      (change) =>
        Number.isFinite(change.onsetBeats) &&
        change.onsetBeats >= 0 &&
        change.onsetBeats <= durationBeats &&
        Number.isFinite(change.bpm) &&
        change.bpm > 0,
    )
    .sort(
      (left, right) =>
        left.onsetBeats - right.onsetBeats || left.order - right.order,
    );

  // If malformed input contains several changes at the same onset, the last
  // source entry wins deterministically.
  const byOnset = new Map<number, NormalizedTempoChange>();
  for (const change of normalized) {
    byOnset.set(change.onsetBeats, change);
  }
  return Object.freeze([...byOnset.values()].sort((a, b) => a.onsetBeats - b.onsetBeats));
}

function tempoAtBeat(
  changes: readonly NormalizedTempoChange[],
  initialBpm: number,
  beat: number,
): number {
  let bpm = initialBpm;
  for (const change of changes) {
    if (change.onsetBeats > beat + FLOAT_TOLERANCE) {
      break;
    }
    bpm = change.bpm;
  }
  return bpm;
}

function buildTempoSegments(
  durationBeats: number,
  changes: readonly NormalizedTempoChange[],
  initialBpm: number,
  speedPercent: number,
): readonly RhythmTempoSegment[] {
  if (durationBeats <= 0) {
    return Object.freeze([]);
  }

  const boundaries = [
    0,
    ...changes
      .map((change) => change.onsetBeats)
      .filter((onset) => onset > 0 && onset < durationBeats),
    durationBeats,
  ];
  const segments: RhythmTempoSegment[] = [];
  let elapsedMs = 0;

  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const startBeat = boundaries[index];
    const endBeat = boundaries[index + 1];
    if (startBeat === undefined || endBeat === undefined || endBeat <= startBeat) {
      continue;
    }
    const originalBpm = tempoAtBeat(changes, initialBpm, startBeat);
    const effectiveBpm = originalBpm * (speedPercent / 100);
    const durationMs = ((endBeat - startBeat) * 60_000) / effectiveBpm;
    segments.push(
      Object.freeze({
        startBeat,
        endBeat,
        startScoreMs: elapsedMs,
        endScoreMs: elapsedMs + durationMs,
        originalBpm,
        effectiveBpm,
      }),
    );
    elapsedMs += durationMs;
  }
  return Object.freeze(segments);
}

function segmentAtBeat(
  timeline: RhythmTimeline,
  requestedBeat: number,
): RhythmTempoSegment | undefined {
  const beat = Math.max(0, Math.min(timeline.scoreDurationBeats, requestedBeat));
  return (
    timeline.tempoSegments.find(
      (segment) => beat >= segment.startBeat && beat < segment.endBeat,
    ) ?? timeline.tempoSegments.at(-1)
  );
}

function segmentAtScoreMs(
  timeline: RhythmTimeline,
  requestedScoreMs: number,
): RhythmTempoSegment | undefined {
  const scoreMs = Math.max(0, Math.min(timeline.scoreDurationMs, requestedScoreMs));
  return (
    timeline.tempoSegments.find(
      (segment) => scoreMs >= segment.startScoreMs && scoreMs < segment.endScoreMs,
    ) ?? timeline.tempoSegments.at(-1)
  );
}

/** Converts an absolute quarter-note score position to transport elapsed time. */
export function elapsedMsAtScoreBeat(
  timeline: RhythmTimeline,
  requestedBeat: number,
): number {
  if (!Number.isFinite(requestedBeat)) {
    throw new RangeError("Score beat must be finite");
  }
  const beat = Math.max(0, Math.min(timeline.scoreDurationBeats, requestedBeat));
  const segment = segmentAtBeat(timeline, beat);
  if (segment === undefined) {
    return timeline.scoreStartElapsedMs;
  }
  const withinSegmentMs =
    ((beat - segment.startBeat) * 60_000) / segment.effectiveBpm;
  return timeline.scoreStartElapsedMs + segment.startScoreMs + withinSegmentMs;
}

/** Converts transport elapsed time to an absolute quarter-note score position. */
export function scoreBeatAtElapsedMs(
  timeline: RhythmTimeline,
  requestedElapsedMs: number,
): number {
  if (!Number.isFinite(requestedElapsedMs)) {
    throw new RangeError("Elapsed time must be finite");
  }
  const scoreMs = Math.max(
    0,
    Math.min(
      timeline.scoreDurationMs,
      requestedElapsedMs - timeline.scoreStartElapsedMs,
    ),
  );
  const segment = segmentAtScoreMs(timeline, scoreMs);
  if (segment === undefined) {
    return 0;
  }
  return Math.max(
    0,
    Math.min(
      timeline.scoreDurationBeats,
      segment.startBeat +
        ((scoreMs - segment.startScoreMs) * segment.effectiveBpm) / 60_000,
    ),
  );
}

function tempoForPosition(
  timeline: RhythmTimeline,
  beat: number,
): { readonly originalBpm: number; readonly effectiveBpm: number } {
  const segment = segmentAtBeat(timeline, beat);
  return segment === undefined
    ? {
        originalBpm: timeline.initialOriginalBpm,
        effectiveBpm: timeline.initialEffectiveBpm,
      }
    : {
        originalBpm: segment.originalBpm,
        effectiveBpm: segment.effectiveBpm,
      };
}

function locateMeasure(
  timeline: RhythmTimeline,
  scoreBeat: number,
): RhythmMeasureSpan | undefined {
  return (
    timeline.measures.find(
      (measure) => scoreBeat >= measure.startBeat && scoreBeat < measure.endBeat,
    ) ?? timeline.measures.at(-1)
  );
}

/** Derives musical position directly from monotonic elapsed time. */
export function locateRhythmPosition(
  timeline: RhythmTimeline,
  requestedElapsedMs: number,
): RhythmPosition {
  if (!Number.isFinite(requestedElapsedMs)) {
    throw new RangeError("Elapsed time must be finite");
  }
  // Snapshots stop at totalDurationMs, while a delayed physical Note Off can
  // legitimately carry a timestamp after completion. Preserve that timestamp
  // so effective sounding duration is never truncated at the final barline.
  const elapsedMs = Math.max(0, requestedElapsedMs);

  if (elapsedMs < timeline.scoreStartElapsedMs) {
    const countInBeatDurationMs =
      (60_000 / timeline.initialEffectiveBpm) *
      (4 / timeline.initialTimeSignature.beatType);
    const scoreBeat =
      -timeline.countInQuarterBeats +
      (countInBeatDurationMs === 0 ? 0 : elapsedMs / countInBeatDurationMs) *
        (4 / timeline.initialTimeSignature.beatType);
    return Object.freeze({
      phase: "count-in",
      elapsedMs,
      scoreElapsedMs: elapsedMs - timeline.scoreStartElapsedMs,
      scoreBeat,
      measureIndex: -1,
      displayMeasureNumber: null,
      beatInMeasure: Math.min(
        timeline.initialTimeSignature.beats,
        Math.floor(elapsedMs / countInBeatDurationMs) + 1,
      ),
      originalBpm: timeline.initialOriginalBpm,
      effectiveBpm: timeline.initialEffectiveBpm,
    });
  }

  const scoreBeat = scoreBeatAtElapsedMs(timeline, elapsedMs);
  const measure = locateMeasure(timeline, scoreBeat);
  const tempo = tempoForPosition(timeline, scoreBeat);
  const completed = elapsedMs >= timeline.totalDurationMs;
  const beatInMeasure =
    measure === undefined
      ? 1
      : Math.min(
          measure.timeSignature.beats,
          (scoreBeat - measure.startBeat) *
              (measure.timeSignature.beatType / 4) +
            1,
        );

  return Object.freeze({
    phase: completed ? "completed" : "score",
    elapsedMs,
    scoreElapsedMs: elapsedMs - timeline.scoreStartElapsedMs,
    scoreBeat,
    measureIndex: measure?.measureIndex ?? -1,
    displayMeasureNumber: measure?.displayMeasureNumber ?? null,
    beatInMeasure,
    originalBpm: tempo.originalBpm,
    effectiveBpm: tempo.effectiveBpm,
  });
}

function buildMeasures(
  score: Score,
  timelineWithoutMeasures: RhythmTimeline,
): readonly RhythmMeasureSpan[] {
  const measures: RhythmMeasureSpan[] = [];
  let startBeat = 0;
  let carriedSignature = timelineWithoutMeasures.initialTimeSignature;

  for (const measure of score.measures) {
    if (validTimeSignature(measure.timeSignature)) {
      carriedSignature = measure.timeSignature;
    }
    const endBeat = startBeat + Math.max(0, measure.durationBeats);
    measures.push(
      Object.freeze({
        measureId: measure.id,
        measureIndex: measure.index,
        displayMeasureNumber: measure.displayNumber,
        timeSignature: Object.freeze({ ...carriedSignature }),
        startBeat,
        endBeat,
        startElapsedMs: elapsedMsAtScoreBeat(timelineWithoutMeasures, startBeat),
        endElapsedMs: elapsedMsAtScoreBeat(timelineWithoutMeasures, endBeat),
      }),
    );
    startBeat = endBeat;
  }
  return Object.freeze(measures);
}

function buildBeatTicks(
  timeline: RhythmTimeline,
): readonly RhythmBeatTick[] {
  const ticks: RhythmBeatTick[] = [];
  const countInBeatUnit = 4 / timeline.initialTimeSignature.beatType;
  const countInBeatDurationMs =
    (60_000 / timeline.initialEffectiveBpm) * countInBeatUnit;

  if (timeline.countInEnabled) {
    for (let beatIndex = 0; beatIndex < timeline.initialTimeSignature.beats; beatIndex += 1) {
      ticks.push(
        Object.freeze({
          kind: "count-in",
          measureIndex: -1,
          beatInMeasure: beatIndex + 1,
          scoreBeat: -timeline.countInQuarterBeats + beatIndex * countInBeatUnit,
          elapsedMs: beatIndex * countInBeatDurationMs,
          accent: beatIndex === 0,
          originalBpm: timeline.initialOriginalBpm,
          effectiveBpm: timeline.initialEffectiveBpm,
        }),
      );
    }
  }

  for (const measure of timeline.measures) {
    const beatUnit = 4 / measure.timeSignature.beatType;
    for (
      let beatIndex = 0;
      beatIndex < measure.timeSignature.beats;
      beatIndex += 1
    ) {
      const scoreBeat = measure.startBeat + beatIndex * beatUnit;
      if (scoreBeat >= measure.endBeat - FLOAT_TOLERANCE) {
        break;
      }
      const tempo = tempoForPosition(timeline, scoreBeat);
      ticks.push(
        Object.freeze({
          kind: "score",
          measureIndex: measure.measureIndex,
          beatInMeasure: beatIndex + 1,
          scoreBeat,
          elapsedMs: elapsedMsAtScoreBeat(timeline, scoreBeat),
          accent: beatIndex === 0,
          originalBpm: tempo.originalBpm,
          effectiveBpm: tempo.effectiveBpm,
        }),
      );
    }
  }
  return Object.freeze(ticks);
}

function buildTimedEvents(
  timeline: RhythmTimeline,
  expectedEvents: readonly ExpectedEvent[],
): readonly TimedExpectedEvent[] {
  return Object.freeze(
    expectedEvents.map((event) => {
      const onsetElapsedMs = elapsedMsAtScoreBeat(timeline, event.onsetBeats);
      const notes = Object.freeze(
        event.notes.map((note) => {
          const releaseElapsedMs = elapsedMsAtScoreBeat(
            timeline,
            event.onsetBeats + Math.max(0, note.durationBeats),
          );
          return Object.freeze({
            noteId: note.noteId,
            midiNumber: note.midiNumber,
            durationMs: releaseElapsedMs - onsetElapsedMs,
            releaseElapsedMs,
          });
        }),
      );
      const fallbackRelease = elapsedMsAtScoreBeat(
        timeline,
        event.onsetBeats + Math.max(0, event.durationBeats),
      );
      const releaseElapsedMs = notes.reduce(
        (latest, note) => Math.max(latest, note.releaseElapsedMs),
        fallbackRelease,
      );
      return Object.freeze({
        event,
        onsetElapsedMs,
        releaseElapsedMs,
        durationMs: releaseElapsedMs - onsetElapsedMs,
        notes,
      });
    }),
  );
}

/**
 * Builds a deterministic transport timeline. No timers are created here: all
 * wall-clock projection is handled by PracticeClock from a monotonic source.
 */
export function buildRhythmTimeline(
  score: Score,
  expectedEvents: readonly ExpectedEvent[],
  options: RhythmTimelineOptions = {},
): RhythmTimeline {
  const speedPercent = normalizeSpeedPercent(options.speedPercent);
  const fallbackBpm = assertPositiveFinite(
    options.fallbackBpm ?? DEFAULT_RHYTHM_BPM,
    "Fallback BPM",
  );
  const durationBeats = scoreDurationBeats(score, expectedEvents);
  const changes = normalizeTempoChanges(score.tempoMap, durationBeats);
  const scoreTempo = score.tempo?.bpm;
  const hasTempoAtScoreStart = changes[0]?.onsetBeats === 0;
  const hasFutureTempoChange = (changes[0]?.onsetBeats ?? 0) > 0;
  // MusicXML directions apply from their onset. `Score.tempo` is a convenient
  // summary of the first parsed direction, so it must not be projected
  // backwards when that direction appears after score beat zero.
  const scoreInitialBpm =
    hasTempoAtScoreStart
      ? changes[0]?.bpm ?? fallbackBpm
      : !hasFutureTempoChange &&
          scoreTempo !== undefined &&
          Number.isFinite(scoreTempo) &&
          scoreTempo > 0
      ? scoreTempo
      : fallbackBpm;
  const initialOriginalBpm = tempoAtBeat(changes, scoreInitialBpm, 0);
  const tempoSegments = buildTempoSegments(
    durationBeats,
    changes,
    initialOriginalBpm,
    speedPercent,
  );
  const scoreDurationMs = tempoSegments.at(-1)?.endScoreMs ?? 0;
  const signature = initialTimeSignature(score);
  const countInEnabled = options.countIn ?? false;
  const countInQuarterBeats = countInEnabled
    ? signature.beats * (4 / signature.beatType)
    : 0;
  const initialEffectiveBpm = initialOriginalBpm * (speedPercent / 100);
  const countInDurationMs =
    (countInQuarterBeats * 60_000) / initialEffectiveBpm;
  const completionTailMs = options.completionTailMs ?? 0;
  if (!Number.isFinite(completionTailMs) || completionTailMs < 0) {
    throw new RangeError("Completion tail must be a finite non-negative number");
  }

  const base: RhythmTimeline = {
    scoreId: score.id,
    speedPercent,
    countInEnabled,
    countInDurationMs,
    countInQuarterBeats,
    scoreStartElapsedMs: countInDurationMs,
    scoreDurationBeats: durationBeats,
    scoreDurationMs,
    completionTailMs,
    totalDurationMs: countInDurationMs + scoreDurationMs + completionTailMs,
    initialOriginalBpm,
    initialEffectiveBpm,
    initialTimeSignature: signature,
    tempoSegments,
    measures: Object.freeze([]),
    beats: Object.freeze([]),
    expectedEvents: Object.freeze([]),
  };
  const measures = buildMeasures(score, base);
  const withMeasures: RhythmTimeline = { ...base, measures };
  const beats = buildBeatTicks(withMeasures);
  const expected = buildTimedEvents(withMeasures, expectedEvents);
  return Object.freeze({ ...withMeasures, beats, expectedEvents: expected });
}
