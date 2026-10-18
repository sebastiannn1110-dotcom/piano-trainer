import { addMusicalTime, ZERO_MUSICAL_TIME } from "./musical-time";
import type { ExpectedEvent } from "./expected-event";
import type { Score } from "./score";

export interface CurrentScorePosition {
  readonly eventId: string | null;
  readonly eventIndex: number;
  readonly measureIndex: number;
  readonly beat: number;
  readonly onsetBeats: number;
}

function positionFromEvent(
  timeline: readonly ExpectedEvent[],
  eventIndex: number,
): CurrentScorePosition | null {
  const event = timeline[eventIndex];
  if (event === undefined) {
    return null;
  }
  return Object.freeze({
    eventId: event.id,
    eventIndex,
    measureIndex: event.measureIndex,
    beat: event.beat,
    onsetBeats: event.onsetBeats,
  });
}

export function createInitialScorePosition(
  timeline: readonly ExpectedEvent[],
): CurrentScorePosition | null {
  return positionFromEvent(timeline, 0);
}

/** Resolves a clamped event index without depending on the current position. */
export function moveToExpectedEventIndex(
  timeline: readonly ExpectedEvent[],
  requestedEventIndex: number,
): CurrentScorePosition | null {
  if (timeline.length === 0) {
    return null;
  }
  const normalizedRequest = Number.isFinite(requestedEventIndex)
    ? Math.trunc(requestedEventIndex)
    : 0;
  return positionFromEvent(
    timeline,
    Math.max(0, Math.min(timeline.length - 1, normalizedRequest)),
  );
}

export function getExpectedEventAtPosition(
  timeline: readonly ExpectedEvent[],
  position: CurrentScorePosition | null,
): ExpectedEvent | null {
  if (position === null || position.eventIndex < 0) {
    return null;
  }
  const event = timeline[position.eventIndex];
  return event?.id === position.eventId ? event : null;
}

export function moveToNextExpectedEvent(
  timeline: readonly ExpectedEvent[],
  position: CurrentScorePosition | null,
): CurrentScorePosition | null {
  if (timeline.length === 0) {
    return null;
  }
  const nextAfterMeasure =
    position !== null && position.eventIndex < 0
      ? timeline.findIndex((event) => event.measureIndex > position.measureIndex)
      : -1;
  if (position !== null && position.eventIndex < 0 && nextAfterMeasure < 0) {
    return position;
  }
  const nextIndex = Math.min(
    timeline.length - 1,
    position === null
      ? 0
      : position.eventIndex < 0
        ? nextAfterMeasure
        : position.eventIndex + 1,
  );
  return positionFromEvent(timeline, nextIndex);
}

export function moveToPreviousExpectedEvent(
  timeline: readonly ExpectedEvent[],
  position: CurrentScorePosition | null,
): CurrentScorePosition | null {
  if (timeline.length === 0) {
    return null;
  }
  let previousBeforeMeasure = -1;
  if (position !== null && position.eventIndex < 0) {
    for (let index = timeline.length - 1; index >= 0; index -= 1) {
      if ((timeline[index]?.measureIndex ?? Number.POSITIVE_INFINITY) < position.measureIndex) {
        previousBeforeMeasure = index;
        break;
      }
    }
  }
  if (position !== null && position.eventIndex < 0 && previousBeforeMeasure < 0) {
    return position;
  }
  const previousIndex = Math.max(
    0,
    position === null
      ? 0
      : position.eventIndex < 0
        ? previousBeforeMeasure
        : position.eventIndex - 1,
  );
  return positionFromEvent(timeline, previousIndex);
}

function measureStartBeats(score: Score, measureIndex: number): number {
  let onset = ZERO_MUSICAL_TIME;
  for (let index = 0; index < measureIndex; index += 1) {
    const measure = score.measures[index];
    if (measure !== undefined) {
      onset = addMusicalTime(onset, measure.duration);
    }
  }
  return onset.value;
}

export function moveToMeasure(
  score: Score,
  timeline: readonly ExpectedEvent[],
  requestedMeasureIndex: number,
): CurrentScorePosition | null {
  if (score.measures.length === 0) {
    return null;
  }

  const normalizedRequest = Number.isFinite(requestedMeasureIndex)
    ? Math.trunc(requestedMeasureIndex)
    : 0;
  const measureIndex = Math.max(
    0,
    Math.min(score.measures.length - 1, normalizedRequest),
  );
  const eventIndex = timeline.findIndex(
    (event) => event.measureIndex === measureIndex,
  );
  if (eventIndex >= 0) {
    return positionFromEvent(timeline, eventIndex);
  }

  return Object.freeze({
    eventId: null,
    eventIndex: -1,
    measureIndex,
    beat: 1,
    onsetBeats: measureStartBeats(score, measureIndex),
  });
}

export function moveToNextMeasure(
  score: Score,
  timeline: readonly ExpectedEvent[],
  position: CurrentScorePosition | null,
): CurrentScorePosition | null {
  return moveToMeasure(score, timeline, (position?.measureIndex ?? -1) + 1);
}

export function moveToPreviousMeasure(
  score: Score,
  timeline: readonly ExpectedEvent[],
  position: CurrentScorePosition | null,
): CurrentScorePosition | null {
  return moveToMeasure(score, timeline, (position?.measureIndex ?? 1) - 1);
}
