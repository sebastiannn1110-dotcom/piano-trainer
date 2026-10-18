import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseMusicXml } from "@/features/score/infrastructure";
import {
  buildExpectedTimeline,
  createInitialScorePosition,
  filterExpectedTimelineByHand,
  getExpectedEventAtPosition,
  moveToMeasure,
  moveToNextExpectedEvent,
  moveToNextMeasure,
  moveToPreviousExpectedEvent,
  moveToPreviousMeasure,
} from "./index";

function fixture(name: string): string {
  return readFileSync(join(process.cwd(), "public", "scores", name), "utf8");
}

describe("expected score timeline", () => {
  it("groups a MusicXML chord into one expected event", () => {
    const score = parseMusicXml(fixture("do-mi-sol.musicxml"));
    const timeline = buildExpectedTimeline(score);

    expect(timeline).toHaveLength(1);
    expect(timeline[0]?.midiNumbers).toEqual([60, 64, 67]);
    expect(timeline[0]?.noteIds).toHaveLength(3);
    expect(timeline[0]?.onsetBeats).toBe(0);
    expect(timeline[0]?.durationBeats).toBe(1);
  });

  it("preserves gaps created by rests and absolute measure time", () => {
    const score = parseMusicXml(fixture("rests.musicxml"));
    const timeline = buildExpectedTimeline(score);

    expect(timeline.map((event) => event.midiNumbers)).toEqual([[60], [62]]);
    expect(timeline.map((event) => event.onsetBeats)).toEqual([1, 4]);
    expect(timeline.map((event) => event.measureIndex)).toEqual([0, 1]);
  });

  it("groups simultaneous staves and filters hands without changing event identity", () => {
    const score = parseMusicXml(fixture("grand-staff.musicxml"));
    const timeline = buildExpectedTimeline(score);
    const right = filterExpectedTimelineByHand(timeline, "right");
    const left = filterExpectedTimelineByHand(timeline, "left");

    expect(timeline[0]?.midiNumbers).toEqual([48, 72]);
    expect(timeline[0]?.hands).toEqual(["right", "left"]);
    expect(right.map((event) => event.midiNumbers)).toEqual([[72], [74], [76]]);
    expect(left.map((event) => event.midiNumbers)).toEqual([[48], [43], [48]]);
    expect(right[0]?.id).toBe(timeline[0]?.id);
    expect(left[0]?.id).toBe(timeline[0]?.id);
    expect(filterExpectedTimelineByHand(timeline, "both")).toBe(timeline);
  });

  it("does not turn tied continuations into fresh attacks", () => {
    const score = parseMusicXml(`
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1">
          <measure number="1">
            <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
            <note id="tie-start"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><tie type="start"/></note>
          </measure>
          <measure number="2">
            <note id="tie-stop"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><tie type="stop"/></note>
          </measure>
        </part>
      </score-partwise>
    `);
    const timeline = buildExpectedTimeline(score);
    const tiedNotes = score.measures.flatMap((measure) =>
      measure.events.filter((event) => event.kind === "note"),
    );

    expect(timeline).toHaveLength(1);
    expect(timeline[0]?.midiNumbers).toEqual([60]);
    expect(timeline[0]?.durationBeats).toBe(8);
    expect(timeline[0]?.notes[0]?.durationBeats).toBe(8);
    expect(tiedNotes.map((note) => note.tie)).toEqual([
      { start: true, stop: false },
      { start: false, stop: true },
    ]);
  });
});

describe("score navigation", () => {
  it("navigates expected events and clamps at both ends", () => {
    const score = parseMusicXml(fixture("do-re-mi.musicxml"));
    const timeline = buildExpectedTimeline(score);
    const initial = createInitialScorePosition(timeline);
    const second = moveToNextExpectedEvent(timeline, initial);

    expect(getExpectedEventAtPosition(timeline, initial)?.midiNumbers).toEqual([60]);
    expect(getExpectedEventAtPosition(timeline, second)?.midiNumbers).toEqual([62]);
    expect(moveToPreviousExpectedEvent(timeline, second)).toEqual(initial);
    expect(moveToPreviousExpectedEvent(timeline, initial)).toEqual(initial);

    let last = initial;
    for (let index = 0; index < 10; index += 1) {
      last = moveToNextExpectedEvent(timeline, last);
    }
    expect(getExpectedEventAtPosition(timeline, last)?.midiNumbers).toEqual([67]);
  });

  it("jumps by visual measure and can represent a measure containing only rests", () => {
    const score = parseMusicXml(`
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1">
          <measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note></measure>
          <measure number="2"><note><rest/><duration>4</duration></note></measure>
          <measure number="3"><note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration></note></measure>
          <measure number="4"><note><rest/><duration>4</duration></note></measure>
        </part>
      </score-partwise>
    `);
    const timeline = buildExpectedTimeline(score);
    const initial = createInitialScorePosition(timeline);
    const emptyMeasure = moveToNextMeasure(score, timeline, initial);

    expect(emptyMeasure).toMatchObject({
      eventId: null,
      eventIndex: -1,
      measureIndex: 1,
      beat: 1,
      onsetBeats: 4,
    });
    expect(moveToNextMeasure(score, timeline, emptyMeasure)?.measureIndex).toBe(2);
    expect(moveToPreviousMeasure(score, timeline, emptyMeasure)?.measureIndex).toBe(0);
    expect(
      getExpectedEventAtPosition(
        timeline,
        moveToNextExpectedEvent(timeline, emptyMeasure),
      )?.midiNumbers,
    ).toEqual([62]);
    expect(
      getExpectedEventAtPosition(
        timeline,
        moveToPreviousExpectedEvent(timeline, emptyMeasure),
      )?.midiNumbers,
    ).toEqual([60]);
    const finalEmptyMeasure = moveToMeasure(score, timeline, 99);
    expect(finalEmptyMeasure?.measureIndex).toBe(3);
    expect(moveToNextExpectedEvent(timeline, finalEmptyMeasure)).toBe(
      finalEmptyMeasure,
    );
    expect(moveToMeasure(score, timeline, Number.NaN)?.measureIndex).toBe(0);
    expect(getExpectedEventAtPosition(timeline, emptyMeasure)).toBeNull();
  });

  it("returns null navigation for an empty score timeline", () => {
    expect(createInitialScorePosition([])).toBeNull();
    expect(moveToNextExpectedEvent([], null)).toBeNull();
    expect(moveToPreviousExpectedEvent([], null)).toBeNull();
  });
});
