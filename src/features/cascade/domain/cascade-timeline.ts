import type { ExpectedEvent } from "@/features/score/domain/expected-event";
import type { Score, ScoreHand, ScoreNote } from "@/features/score/domain/score";

export interface CascadeBar {
  readonly id: string;
  readonly eventId: string;
  readonly noteId: string;
  readonly note: ScoreNote;
  readonly midiNumber: number;
  readonly hand: ScoreHand;
  readonly onsetBeats: number;
  readonly durationBeats: number;
  readonly endBeat: number;
  readonly measureIndex: number;
  readonly measureNumber: string;
}

interface IntervalNode {
  readonly bar: CascadeBar;
  readonly maxEnd: number;
  readonly left: IntervalNode | null;
  readonly right: IntervalNode | null;
}

function indexIntervals(bars: readonly CascadeBar[], start: number, end: number): IntervalNode | null {
  if (start >= end) return null;
  const mid = (start + end) >>> 1;
  const bar = bars[mid]!;
  const left = indexIntervals(bars, start, mid);
  const right = indexIntervals(bars, mid + 1, end);
  return { bar, left, right, maxEnd: Math.max(bar.endBeat, left?.maxEnd ?? -Infinity, right?.maxEnd ?? -Infinity) };
}

/**
 * Presentation of the controller's existing timeline. That timeline already
 * resolves ties, hands, chord attacks and individual written durations. No XML
 * parser, pitch split or visual clock is introduced by this view.
 */
export class CascadeTimeline {
  readonly bars: readonly CascadeBar[];
  readonly measures: readonly { readonly beat: number; readonly number: string }[];
  private readonly index: IntervalNode | null;

  constructor(score: Score, events: readonly ExpectedEvent[]) {
    const notes = new Map<string, ScoreNote>();
    const measures: { beat: number; number: string }[] = [];
    let measureBeat = 0;
    for (const measure of score.measures) {
      measures.push({ beat: measureBeat, number: measure.displayNumber });
      measureBeat += measure.durationBeats;
      for (const event of measure.events) if (event.kind === "note") notes.set(event.id, event);
    }
    this.measures = Object.freeze(measures);
    this.bars = Object.freeze(events.flatMap(event => event.notes.flatMap(reference => {
      const note = notes.get(reference.noteId);
      if (!note) return [];
      return [Object.freeze({
        id: `${event.id}/bar/${note.id}`,
        eventId: event.id,
        noteId: note.id,
        note,
        midiNumber: reference.midiNumber,
        hand: reference.hand,
        onsetBeats: event.onsetBeats,
        durationBeats: reference.durationBeats,
        endBeat: event.onsetBeats + reference.durationBeats,
        measureIndex: event.measureIndex,
        measureNumber: event.displayMeasureNumber,
      })];
    })).sort((a, b) => a.onsetBeats - b.onsetBeats || a.midiNumber - b.midiNumber || a.noteId.localeCompare(b.noteId)));
    this.index = indexIntervals(this.bars, 0, this.bars.length);
  }

  /** Interval index includes long held notes without scanning the whole piece. */
  visibleBars(firstBeat: number, lastBeat: number): readonly CascadeBar[] {
    const result: CascadeBar[] = [];
    const visit = (node: IntervalNode | null) => {
      if (node === null || node.maxEnd < firstBeat) return;
      visit(node.left);
      if (node.bar.onsetBeats > lastBeat) return;
      if (node.bar.endBeat >= firstBeat) result.push(node.bar);
      visit(node.right);
    };
    visit(this.index);
    return result;
  }

  visibleMeasures(firstBeat: number, lastBeat: number): typeof this.measures {
    let low = 0;
    let high = this.measures.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.measures[middle]!.beat < firstBeat) low = middle + 1;
      else high = middle;
    }
    const start = low;
    while (low < this.measures.length && this.measures[low]!.beat <= lastBeat) low++;
    return this.measures.slice(start, low);
  }
}

/** A visual occurrence changes with a real controller run, including loops. */
export function cascadeOccurrenceId(runId: string, bar: CascadeBar): string {
  return `${runId}/${bar.id}`;
}

export interface CascadeBarVerticalBounds {
  readonly attackY: number;
  readonly top: number;
  readonly height: number;
}

export function cascadeBarBounds(bar: CascadeBar, beat: number, strikeY: number, pixelsPerBeat: number): CascadeBarVerticalBounds {
  const attackY = strikeY - (bar.onsetBeats - beat) * pixelsPerBeat;
  const height = Math.max(1, bar.durationBeats * pixelsPerBeat);
  return { attackY, top: attackY - height, height };
}
