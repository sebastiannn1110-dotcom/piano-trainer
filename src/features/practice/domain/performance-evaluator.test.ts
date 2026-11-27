import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseMidiMessage,
  type MidiEvent,
} from "@/features/midi/domain";
import {
  buildExpectedTimeline,
  type ExpectedEvent,
} from "@/features/score/domain";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { PerformanceEvaluator } from "./performance-evaluator";

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), "public", "scores", name), "utf8");
}

function timeline(name: string): readonly ExpectedEvent[] {
  const xml = fixture(name);
  return buildExpectedTimeline(parseMusicXml(xml, { sourceName: name }));
}

function eventAt(events: readonly ExpectedEvent[], index: number): ExpectedEvent {
  const event = events[index];
  if (event === undefined) {
    throw new Error(`Missing expected event ${String(index)}`);
  }
  return event;
}

function packet(data: readonly number[], at: number | null): MidiEvent {
  const event = parseMidiMessage({ data, timestamp: at, observedAt: at });
  if (event === null) {
    throw new Error(`Invalid MIDI fixture: ${data.join(",")}`);
  }
  return event;
}

function noteOn(note: number, at: number, velocity = 70, channel = 0): MidiEvent {
  return packet([0x90 | channel, note, velocity], at);
}

function noteOff(note: number, at: number, channel = 0): MidiEvent {
  return packet([0x80 | channel, note, 0], at);
}

function setTarget(
  evaluator: PerformanceEvaluator,
  expectedEvent: ExpectedEvent,
  generation = 1,
  fingerprint = `target-${String(generation)}`,
): void {
  evaluator.setTarget({
    runId: "test-run",
    generation,
    fingerprint,
    expectedEvent,
  });
}

function expectedWithMidi(
  source: ExpectedEvent,
  midiNumbers: readonly number[],
  id = source.id,
): ExpectedEvent {
  const notes = midiNumbers.map((midiNumber, index) =>
    Object.freeze({
      ...(source.notes[0] ?? (() => { throw new Error("Missing source note"); })()),
      noteId: `${id}/note/${String(index)}`,
      midiNumber,
    }),
  );
  return Object.freeze({
    ...source,
    id,
    noteIds: Object.freeze(notes.map((note) => note.noteId)),
    midiNumbers: Object.freeze([...new Set(midiNumbers)].sort((a, b) => a - b)),
    notes: Object.freeze(notes),
  });
}

describe("PerformanceEvaluator", () => {
  it("records one correct attack with normalized timing and completes a note", () => {
    const expected = eventAt(timeline("do-re-mi.musicxml"), 0);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, expected);

    const result = evaluator.handleMidiEvent(noteOn(60, 120, 73));

    expect(result).toMatchObject({
      type: "correct",
      completed: true,
      expectedEventId: expected.id,
      matchedMidiNumbers: [60],
      missingMidiNumbers: [],
      performanceEvent: {
        classification: "correct",
        midiNumber: 60,
        velocity: 73,
        channel: 0,
        midiTimestamp: 120,
        observedAt: 120,
        evaluatedAt: 120,
        completesEvent: true,
      },
    });
  });

  it("keeps the target after wrong notes and then accepts the correct retry", () => {
    const expected = eventAt(timeline("do-re-mi.musicxml"), 0);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, expected);

    const wrong = evaluator.handleMidiEvent(noteOn(62, 10));
    evaluator.handleMidiEvent(noteOff(62, 11));
    const correct = evaluator.handleMidiEvent(noteOn(60, 20));

    expect(wrong).toMatchObject({
      type: "incorrect",
      classification: "incorrect",
      midiNumber: 62,
      matchedMidiNumbers: [],
      missingMidiNumbers: [60],
    });
    expect(correct?.type).toBe("correct");
  });

  it("reports every distinct wrong attack without completing more than once", () => {
    const expected = eventAt(timeline("do-re-mi.musicxml"), 0);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, expected);

    const results = [62, 64, 65, 60].map((note, index) =>
      evaluator.handleMidiEvent(noteOn(note, index * 10)),
    );

    expect(results.map((result) => result?.type)).toEqual([
      "incorrect",
      "incorrect",
      "incorrect",
      "correct",
    ]);
    expect(evaluator.handleMidiEvent(noteOn(60, 50))).toBeNull();
  });

  it.each([
    [60, 64, 67],
    [67, 60, 64],
    [64, 67, 60],
  ])("completes C-E-G in any order inside the fixed window: %s", (...order) => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator({ chordWindowMs: 300 });
    setTarget(evaluator, expected);

    const results = order.map((note, index) =>
      evaluator.handleMidiEvent(noteOn(note, index * 100)),
    );

    expect(results.map((result) => result?.type)).toEqual([
      "partial",
      "partial",
      "correct",
    ]);
    expect(results.at(-1)).toMatchObject({
      matchedMidiNumbers: [60, 64, 67],
      missingMidiNumbers: [],
    });
  });

  it("keeps valid chord matches after an extra note without extending the window", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator({ chordWindowMs: 300 });
    setTarget(evaluator, expected);

    expect(evaluator.handleMidiEvent(noteOn(60, 0))?.type).toBe("partial");
    expect(evaluator.handleMidiEvent(noteOn(65, 100))).toMatchObject({
      type: "incorrect",
      classification: "extra",
      matchedMidiNumbers: [60],
      missingMidiNumbers: [64, 67],
      windowExpiresAt: 300,
    });
    expect(evaluator.handleMidiEvent(noteOn(64, 200))?.type).toBe("partial");
    expect(evaluator.handleMidiEvent(noteOn(67, 300))?.type).toBe("correct");
  });

  it("accepts the exact chord boundary and resets progress one millisecond later", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const boundary = new PerformanceEvaluator({ chordWindowMs: 300 });
    setTarget(boundary, expected);
    boundary.handleMidiEvent(noteOn(60, 0));
    boundary.handleMidiEvent(noteOn(64, 300));
    expect(boundary.handleMidiEvent(noteOn(67, 300))?.type).toBe("correct");

    const expired = new PerformanceEvaluator({ chordWindowMs: 300 });
    setTarget(expired, expected);
    expired.handleMidiEvent(noteOn(60, 0));
    const afterWindow = expired.handleMidiEvent(noteOn(64, 301));
    expect(afterWindow).toMatchObject({
      type: "partial",
      matchedMidiNumbers: [64],
      missingMidiNumbers: [60, 67],
      windowExpiresAt: 601,
    });
  });

  it("expires an incomplete chord without adding an error", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    let now = 0;
    const evaluator = new PerformanceEvaluator(
      { chordWindowMs: 300 },
      { now: () => now },
    );
    setTarget(evaluator, expected, 4, "chord-token");
    evaluator.handleMidiEvent(noteOn(60, 0));

    now = 301;
    expect(
      evaluator.expireChordWindow(expected.id, 4, "chord-token"),
    ).toEqual({
      expectedEventId: expected.id,
      generation: 4,
      fingerprint: "chord-token",
      clearedMidiNumbers: [60],
      missingMidiNumbers: [60, 64, 67],
    });
  });

  it("freezes the remaining chord window across pauses without synthetic attacks", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator({ chordWindowMs: 300 });
    setTarget(evaluator, expected);
    evaluator.handleMidiEvent(noteOn(60, 0));
    expect(evaluator.suspendChordWindow(100)).toBeNull();
    expect(evaluator.suspendChordWindow(200)).toBeNull();
    expect(evaluator.expireChordWindow(expected.id, 1, "target-1", 5_000)).toBeNull();
    expect(evaluator.handleMidiEvent(noteOn(64, 5_000))).toBeNull();
    expect(evaluator.resumeChordWindow(5_100)).toBe(5_300);
    expect(evaluator.handleMidiEvent(noteOn(64, 5_200))).toBeNull();
    evaluator.handleMidiEvent(noteOff(64, 5_200));
    expect(evaluator.handleMidiEvent(noteOn(64, 5_250))).toMatchObject({
      type: "partial", matchedMidiNumbers: [60, 64], windowExpiresAt: 5_300,
    });
    expect(evaluator.handleMidiEvent(noteOn(67, 5_300))?.type).toBe("correct");
  });

  it("does not revive an already expired chord when pausing after a delayed timer", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator({ chordWindowMs: 300 });
    setTarget(evaluator, expected);
    evaluator.handleMidiEvent(noteOn(60, 0));
    expect(evaluator.suspendChordWindow(301)).toMatchObject({ clearedMidiNumbers: [60] });
    expect(evaluator.resumeChordWindow(5_000)).toBeNull();
    expect(evaluator.handleMidiEvent(noteOn(64, 5_001))).toMatchObject({
      type: "partial", matchedMidiNumbers: [64], windowExpiresAt: 5_301,
    });
  });

  it("clears a frozen deadline when the same musical event receives a new target generation", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator({ chordWindowMs: 300 });
    setTarget(evaluator, expected);
    evaluator.handleMidiEvent(noteOn(60, 0));
    evaluator.suspendChordWindow(100);
    setTarget(evaluator, expected, 2);
    expect(evaluator.resumeChordWindow(5_000)).toBeNull();
    expect(evaluator.handleMidiEvent(noteOn(64, 5_001))).toMatchObject({
      type: "partial", generation: 2, matchedMidiNumbers: [64], windowExpiresAt: 5_301,
    });
  });

  it("ignores duplicate Note On until Note Off rearms the physical attack", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, expected);

    expect(evaluator.handleMidiEvent(noteOn(60, 0))?.type).toBe("partial");
    expect(evaluator.handleMidiEvent(noteOn(60, 10))).toBeNull();
    expect(evaluator.handleMidiEvent(noteOff(60, 20))).toBeNull();
    // The pitch is already matched in this chord, so a real reattack does not
    // double-count it either.
    expect(evaluator.handleMidiEvent(noteOn(60, 30))).toBeNull();
  });

  it("treats velocity-zero Note On as Note Off and never as an attempt", () => {
    const expected = eventAt(timeline("do-re-mi.musicxml"), 0);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, expected);

    const velocityZero = packet([0x90, 60, 0], 10);
    expect(velocityZero.type).toBe("note-off");
    expect(evaluator.handleMidiEvent(velocityZero)).toBeNull();
    expect(evaluator.handleMidiEvent(noteOn(60, 20))?.type).toBe("correct");
  });

  it("does not turn sustain or a sustained note from the previous target into an attack", () => {
    const events = timeline("do-re-mi.musicxml");
    const c4 = eventAt(events, 0);
    const d4 = eventAt(events, 1);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, c4, 1, "c4");
    expect(evaluator.handleMidiEvent(noteOn(60, 0))?.type).toBe("correct");
    expect(evaluator.handleMidiEvent(packet([0xb0, 64, 127], 10))).toBeNull();
    expect(evaluator.handleMidiEvent(noteOff(60, 20))).toBeNull();

    setTarget(evaluator, d4, 2, "d4");
    expect(evaluator.handleMidiEvent(packet([0xb0, 64, 0], 30))).toBeNull();
    expect(evaluator.handleMidiEvent(noteOn(62, 40))?.type).toBe("correct");
  });

  it("invalidates stale chord state even when a hand filter reuses the event id", () => {
    const chord = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const sameIdNewTarget = expectedWithMidi(chord, [62], chord.id);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, chord, 1, "both-hands");
    evaluator.handleMidiEvent(noteOn(60, 0));

    setTarget(evaluator, sameIdNewTarget, 2, "right-hand");
    expect(
      evaluator.expireChordWindow(chord.id, 1, "both-hands", 1_000),
    ).toBeNull();
    expect(evaluator.handleMidiEvent(noteOn(62, 10))?.type).toBe("correct");
  });

  it("clears the held latch on CC123 and system reset without creating results", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, expected);
    evaluator.handleMidiEvent(noteOn(60, 0));
    expect(evaluator.handleMidiEvent(packet([0xb0, 123, 0], 10))).toBeNull();
    // Still already matched for this target, so it cannot double-count.
    expect(evaluator.handleMidiEvent(noteOn(60, 20))).toBeNull();
    expect(evaluator.handleMidiEvent(packet([0xff], 30))).toBeNull();
  });

  it("maps one physical unison attack to every matching ScoreNote id", () => {
    const source = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const unison = expectedWithMidi(source, [60, 60]);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, unison);

    const result = evaluator.handleMidiEvent(noteOn(60, 0));
    expect(result).toMatchObject({
      type: "correct",
      matchedMidiNumbers: [60],
    });
    expect(result?.matchedNoteIds).toEqual(unison.noteIds);
  });

  it.each([21, 108])("evaluates the complete NPK-10 edge MIDI %i", (midiNumber) => {
    const source = eventAt(timeline("do-re-mi.musicxml"), 0);
    const expected = expectedWithMidi(source, [midiNumber], `${source.id}/${String(midiNumber)}`);
    const evaluator = new PerformanceEvaluator();
    setTarget(evaluator, expected);
    expect(evaluator.handleMidiEvent(noteOn(midiNumber, 0))?.type).toBe("correct");
  });

  it("uses a monotonic fallback for missing or backwards timestamps", () => {
    let now = 50;
    const source = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator({}, { now: () => now });
    setTarget(evaluator, source);
    const first = parseMidiMessage({ data: [0x90, 60, 70] });
    if (first === null) {
      throw new Error("Missing first event");
    }
    expect(
      evaluator.handleMidiEvent(first)?.performanceEvent.evaluatedAt,
    ).toBe(50);
    now = 40;
    const second = parseMidiMessage({ data: [0x90, 64, 70] });
    if (second === null) {
      throw new Error("Missing second event");
    }
    expect(
      evaluator.handleMidiEvent(second)?.performanceEvent.evaluatedAt,
    ).toBe(50);
  });

  it("uses the MIDI timestamp for the chord window when delivery is delayed", () => {
    const expected = eventAt(timeline("do-mi-sol.musicxml"), 0);
    const evaluator = new PerformanceEvaluator({ chordWindowMs: 300 });
    setTarget(evaluator, expected);
    const delayedAttack = (
      note: number,
      timestamp: number,
      observedAt: number,
    ): MidiEvent => {
      const event = parseMidiMessage({
        data: [0x90, note, 70],
        timestamp,
        observedAt,
      });
      if (event === null) {
        throw new Error("Missing delayed MIDI event");
      }
      return event;
    };

    expect(
      evaluator.handleMidiEvent(delayedAttack(60, 100, 800))
        ?.performanceEvent.evaluatedAt,
    ).toBe(100);
    expect(
      evaluator.handleMidiEvent(delayedAttack(64, 250, 1_200))
        ?.performanceEvent.evaluatedAt,
    ).toBe(250);
    expect(evaluator.handleMidiEvent(delayedAttack(67, 400, 1_600))).toMatchObject({
      type: "correct",
      matchedMidiNumbers: [60, 64, 67],
    });
  });
});
