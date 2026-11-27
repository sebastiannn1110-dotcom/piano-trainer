import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { buildExpectedTimeline, filterExpectedTimelineByHand } from "@/features/score/domain/expected-event";
import { LEARNING_SONGS } from "@/features/learning/domain/learning-songs";
import { CascadeTimeline, cascadeBarBounds, cascadeOccurrenceId } from "./cascade-timeline";

const readScore = (name: string) => parseMusicXml(readFileSync(join(process.cwd(), "public", "scores", name), "utf8"));

describe("cascade from the evaluated score timeline", () => {
  it("keeps Do/Re/Mi, note/event IDs and distinct repeated attacks", () => {
    const score = readScore("do-re-mi.musicxml");
    const events = buildExpectedTimeline(score);
    const cascade = new CascadeTimeline(score, events);
    expect(cascade.bars.slice(0, 3).map(bar => bar.midiNumber)).toEqual([60, 62, 64]);
    for (const bar of cascade.bars) {
      expect(events.find(event => event.id === bar.eventId)?.noteIds).toContain(bar.noteId);
      expect(bar.note.id).toBe(bar.noteId);
    }
    expect(new Set(cascade.bars.map(bar => bar.id)).size).toBe(cascade.bars.length);
    expect(cascadeOccurrenceId("run-1", cascade.bars[0]!)).not.toBe(cascadeOccurrenceId("run-2", cascade.bars[0]!));
  });

  it("uses each chord voice's duration, preserves rests, spelling, repeats and tied continuations", () => {
    const score = parseMusicXml(`<score-partwise version="4.0">
      <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
        <note><pitch><step>C</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration></note>
        <note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>8</duration></note>
        <note><pitch><step>D</step><alter>-1</alter><octave>4</octave></pitch><duration>4</duration></note>
        <note><rest/><duration>8</duration></note>
      </measure><measure number="2">
        <note><pitch><step>A</step><octave>0</octave></pitch><duration>16</duration><tie type="start"/></note>
      </measure><measure number="3">
        <note><pitch><step>A</step><octave>0</octave></pitch><duration>16</duration><tie type="stop"/></note>
      </measure><measure number="4">
        <note><pitch><step>C</step><octave>8</octave></pitch><duration>4</duration></note>
        <note><pitch><step>C</step><octave>8</octave></pitch><duration>4</duration></note>
        <note><rest/><duration>8</duration></note>
      </measure></part></score-partwise>`);
    const cascade = new CascadeTimeline(score, buildExpectedTimeline(score));
    expect(cascade.bars.map(bar => [bar.midiNumber, bar.onsetBeats, bar.durationBeats])).toEqual([
      [61, 0, 1], [64, 0, 2], [61, 1, 1], [21, 4, 8], [108, 12, 1], [108, 13, 1],
    ]);
    expect(cascade.bars[0]?.note.step).toBe("C");
    expect(cascade.bars[2]?.note.step).toBe("D");
    const chord = cascade.bars.slice(0, 2).map(bar => cascadeBarBounds(bar, 0, 300, 60));
    expect(chord.map(bar => bar.attackY)).toEqual([300, 300]);
    expect(chord.map(bar => bar.height)).toEqual([60, 120]);
    expect(cascade.visibleBars(7, 9).map(bar => bar.midiNumber)).toEqual([21]);
  });

  it("inherits explicit hand filtering and simultaneous voices without using a pitch split", () => {
    const score = readScore("grand-staff.musicxml");
    const events = buildExpectedTimeline(score);
    const left = new CascadeTimeline(score, filterExpectedTimelineByHand(events, "left"));
    const right = new CascadeTimeline(score, filterExpectedTimelineByHand(events, "right"));
    expect(left.bars.every(bar => bar.hand === "left")).toBe(true);
    expect(right.bars.every(bar => bar.hand === "right")).toBe(true);
    expect(left.bars[0]?.onsetBeats).toBe(right.bars[0]?.onsetBeats);
    expect(left.bars[0]?.eventId).toBe(right.bars[0]?.eventId);
  });

  it("returns only overlapping notes late in a long dense score, including a held opening note", () => {
    const score = readScore("do-mi-sol.musicxml");
    const original = buildExpectedTimeline(score)[0]!;
    const events = Array.from({ length: 10_000 }, (_, i) => ({
      ...original, id: `dense-${i}`, onsetBeats: i / 4,
      notes: original.notes.map((note, n) => ({ ...note, durationBeats: i === 0 && n === 0 ? 3000 : .25 })),
    }));
    const cascade = new CascadeTimeline(score, events);
    const visible = cascade.visibleBars(2400, 2404);
    expect(cascade.bars).toHaveLength(30_000);
    expect(visible.length).toBeLessThan(60);
    expect(visible.some(bar => bar.eventId === "dense-0")).toBe(true);
    expect(visible.every(bar => bar.onsetBeats <= 2404 && bar.endBeat >= 2400)).toBe(true);
  });

  it("contains exactly one hundred included scores", () => {
    expect(LEARNING_SONGS).toHaveLength(100);
  });

  it.each(LEARNING_SONGS)("builds actual valid bars for $id · $title", song => {
    const score = parseMusicXml(readFileSync(join(process.cwd(), "public", song.path), "utf8"));
    const events = buildExpectedTimeline(score);
    const cascade = new CascadeTimeline(score, events);
    expect(cascade.bars.length).toBeGreaterThan(8);
    expect(cascade.bars.every(bar => bar.durationBeats > 0 && bar.midiNumber >= 21 && bar.midiNumber <= 108)).toBe(true);
    expect(cascade.bars.some(bar => bar.hand === "left")).toBe(true);
    expect(cascade.bars.some(bar => bar.hand === "right")).toBe(true);
  });
});
