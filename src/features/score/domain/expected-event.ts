import {
  addMusicalTime,
  compareMusicalTime,
  maxMusicalTime,
  musicalTimeKey,
  ZERO_MUSICAL_TIME,
  type MusicalTime,
} from "./musical-time";
import type { Score, ScoreHand, ScoreNote } from "./score";

export interface ExpectedNoteReference {
  readonly noteId: string;
  readonly midiNumber: number;
  readonly duration: MusicalTime;
  readonly durationBeats: number;
  readonly staffId: string;
  readonly hand: ScoreHand;
}

export interface ExpectedEvent {
  readonly id: string;
  readonly scoreId: string;
  readonly noteIds: readonly string[];
  readonly midiNumbers: readonly number[];
  readonly measureId: string;
  readonly measureIndex: number;
  readonly displayMeasureNumber: string;
  readonly beat: number;
  readonly onsetInMeasure: MusicalTime;
  readonly onset: MusicalTime;
  readonly onsetBeats: number;
  /** Longest notated note in the expected group. */
  readonly duration: MusicalTime;
  readonly durationBeats: number;
  readonly staffIds: readonly string[];
  readonly hands: readonly ScoreHand[];
  readonly notes: readonly ExpectedNoteReference[];
}

export type ScoreHandSelection = "right" | "left" | "both";

interface TimelineCandidateNote {
  readonly id: string;
  readonly midiNumber: number;
  readonly duration: MusicalTime;
  readonly durationBeats: number;
  readonly measureIndex: number;
  readonly beat: number;
  readonly onset: MusicalTime;
  readonly staffId: string;
}

interface TimelineCandidate {
  readonly note: TimelineCandidateNote;
  readonly measureId: string;
  readonly displayMeasureNumber: string;
  readonly absoluteOnset: MusicalTime;
  readonly hand: ScoreHand;
}

interface ActiveTie {
  readonly rootNoteId: string;
  readonly duration: MusicalTime;
}

function tieIdentity(note: ScoreNote): string {
  return [note.partId, note.staffId, note.voice, note.midiNumber].join("|");
}

/** Resolves the sounding notation duration while keeping tie stops attack-free. */
function resolvedTieDurations(score: Score): ReadonlyMap<string, MusicalTime> {
  const resolved = new Map<string, MusicalTime>();
  const active = new Map<string, ActiveTie>();

  for (const measure of score.measures) {
    for (const event of measure.events) {
      if (event.kind !== "note") {
        continue;
      }
      const identity = tieIdentity(event);
      if (event.tie.stop) {
        const chain = active.get(identity);
        if (chain !== undefined) {
          const duration = addMusicalTime(chain.duration, event.duration);
          resolved.set(chain.rootNoteId, duration);
          if (event.tie.start) {
            active.set(identity, { ...chain, duration });
          } else {
            active.delete(identity);
          }
        }
        continue;
      }
      if (event.tie.start) {
        resolved.set(event.id, event.duration);
        active.set(identity, {
          rootNoteId: event.id,
          duration: event.duration,
        });
      }
    }
  }

  return resolved;
}

function uniqueSortedNumbers(values: readonly number[]): readonly number[] {
  return Object.freeze([...new Set(values)].sort((left, right) => left - right));
}

function uniqueSortedStrings(values: readonly string[]): readonly string[] {
  return Object.freeze([...new Set(values)].sort());
}

function uniqueHands(values: readonly ScoreHand[]): readonly ScoreHand[] {
  const order: readonly ScoreHand[] = ["right", "left", "unknown"];
  const present = new Set(values);
  return Object.freeze(order.filter((hand) => present.has(hand)));
}

function createExpectedEvent(
  scoreId: string,
  candidates: readonly TimelineCandidate[],
): ExpectedEvent {
  const ordered = [...candidates].sort(
    (left, right) =>
      left.note.midiNumber - right.note.midiNumber ||
      left.note.id.localeCompare(right.note.id),
  );
  const anchor = ordered[0];
  if (anchor === undefined) {
    throw new Error("Cannot create an expected event without notes");
  }

  let duration = ZERO_MUSICAL_TIME;
  for (const candidate of ordered) {
    duration = maxMusicalTime(duration, candidate.note.duration);
  }

  const notes = Object.freeze(
    ordered.map((candidate) =>
      Object.freeze({
        noteId: candidate.note.id,
        midiNumber: candidate.note.midiNumber,
        duration: candidate.note.duration,
        durationBeats: candidate.note.durationBeats,
        staffId: candidate.note.staffId,
        hand: candidate.hand,
      }),
    ),
  );

  return Object.freeze({
    id: `${scoreId}/expected/${anchor.note.measureIndex}/${musicalTimeKey(anchor.note.onset)}`,
    scoreId,
    noteIds: Object.freeze(notes.map((note) => note.noteId)),
    midiNumbers: uniqueSortedNumbers(notes.map((note) => note.midiNumber)),
    measureId: anchor.measureId,
    measureIndex: anchor.note.measureIndex,
    displayMeasureNumber: anchor.displayMeasureNumber,
    beat: anchor.note.beat,
    onsetInMeasure: anchor.note.onset,
    onset: anchor.absoluteOnset,
    onsetBeats: anchor.absoluteOnset.value,
    duration,
    durationBeats: duration.value,
    staffIds: uniqueSortedStrings(notes.map((note) => note.staffId)),
    hands: uniqueHands(notes.map((note) => note.hand)),
    notes,
  });
}

/**
 * Builds renderer-independent expected attacks. Rests create gaps, and notes
 * that only continue a tie are deliberately not considered new attacks.
 */
export function buildExpectedTimeline(score: Score): readonly ExpectedEvent[] {
  const handByStaff = new Map(
    score.staves.map((staff) => [staff.id, staff.hand.value] as const),
  );
  const groups = new Map<string, TimelineCandidate[]>();
  const tieDurations = resolvedTieDurations(score);
  let measureStart = ZERO_MUSICAL_TIME;

  for (const measure of score.measures) {
    for (const event of measure.events) {
      if (event.kind !== "note" || event.tie.stop) {
        continue;
      }
      const absoluteOnset = addMusicalTime(measureStart, event.onset);
      const key = musicalTimeKey(absoluteOnset);
      const candidates = groups.get(key) ?? [];
      const duration = tieDurations.get(event.id) ?? event.duration;
      candidates.push({
        note: {
          ...event,
          duration,
          durationBeats: duration.value,
        },
        measureId: measure.id,
        displayMeasureNumber: measure.displayNumber,
        absoluteOnset,
        hand: event.assignedHand ?? handByStaff.get(event.staffId) ?? "unknown",
      });
      groups.set(key, candidates);
    }
    measureStart = addMusicalTime(measureStart, measure.duration);
  }

  return Object.freeze(
    [...groups.values()]
      .sort((left, right) => {
        const leftAnchor = left[0];
        const rightAnchor = right[0];
        if (leftAnchor === undefined || rightAnchor === undefined) {
          return left.length - right.length;
        }
        return compareMusicalTime(
          leftAnchor.absoluteOnset,
          rightAnchor.absoluteOnset,
        );
      })
      .map((candidates) => createExpectedEvent(score.id, candidates)),
  );
}

export function filterExpectedTimelineByHand(
  timeline: readonly ExpectedEvent[],
  selection: ScoreHandSelection,
): readonly ExpectedEvent[] {
  if (selection === "both") {
    return timeline;
  }

  return Object.freeze(
    timeline.flatMap((event) => {
      const candidates = event.notes
        .filter((note) => note.hand === selection)
        .map((note) => ({
          note: Object.freeze({
            id: note.noteId,
            midiNumber: note.midiNumber,
            duration: note.duration,
            durationBeats: note.durationBeats,
            measureIndex: event.measureIndex,
            beat: event.beat,
            onset: event.onsetInMeasure,
            staffId: note.staffId,
          }),
          measureId: event.measureId,
          displayMeasureNumber: event.displayMeasureNumber,
          absoluteOnset: event.onset,
          hand: note.hand,
        }));

      if (candidates.length === 0) {
        return [];
      }
      const filtered = createExpectedEvent(event.scoreId, candidates);
      return [Object.freeze({ ...filtered, id: event.id })];
    }),
  );
}
