import { describe, expect, it } from "vitest";
import { parseMidiMessage, type MidiEvent } from "@/features/midi/domain";
import { DurationTracker } from "./duration-tracker";

function midi(data: readonly number[]): MidiEvent {
  const event = parseMidiMessage({ data });
  if (event === null) {
    throw new Error(`Invalid MIDI test packet: ${data.join(",")}`);
  }
  return event;
}

function noteOn(note = 60, channel = 0, velocity = 70): MidiEvent {
  return midi([0x90 | channel, note, velocity]);
}

function noteOff(note = 60, channel = 0): MidiEvent {
  return midi([0x80 | channel, note, 0]);
}

function sustain(engaged: boolean, channel = 0): MidiEvent {
  return midi([0xb0 | channel, 64, engaged ? 127 : 0]);
}

function context(attackId = "attack-1", expectedDurationMs = 1_000) {
  return {
    attackId,
    expectedEventId: "event-1",
    scoreNoteId: "c4",
    expectedDurationMs,
  };
}

describe("DurationTracker", () => {
  it.each([
    [200, "short"],
    [1_000, "ok"],
    [1_800, "long"],
  ] as const)(
    "classifies a %i ms effective duration as %s",
    (durationMs, durationResult) => {
      const tracker = new DurationTracker("normal");
      expect(tracker.handleMidiEvent(noteOn(), 0, context())).toEqual([]);

      expect(tracker.handleMidiEvent(noteOff(), durationMs)).toEqual([
        {
          attackId: "attack-1",
          expectedEventId: "event-1",
          scoreNoteId: "c4",
          midiNumber: 60,
          channel: 0,
          startedAtMs: 0,
          keyReleasedAtMs: durationMs,
          soundingEndedAtMs: durationMs,
          physicalKeyDurationMs: durationMs,
          effectiveSoundingDurationMs: durationMs,
          expectedDurationMs: 1_000,
          durationResult,
          usedSustain: false,
          endReason: "note-off",
        },
      ]);
    },
  );

  it("treats Note On velocity zero as Note Off through the normalized contract", () => {
    const tracker = new DurationTracker();
    tracker.handleMidiEvent(noteOn(), 100, context());

    expect(tracker.handleMidiEvent(midi([0x90, 60, 0]), 1_100)).toMatchObject([
      {
        physicalKeyDurationMs: 1_000,
        effectiveSoundingDurationMs: 1_000,
        durationResult: "ok",
      },
    ]);
  });

  it("uses pedal-supported sounding duration instead of the short key duration", () => {
    const tracker = new DurationTracker("normal");
    tracker.handleMidiEvent(noteOn(), 0, context());
    tracker.handleMidiEvent(sustain(true), 100);

    expect(tracker.handleMidiEvent(noteOff(), 200)).toEqual([]);
    expect(tracker.getActiveCount()).toBe(1);
    expect(tracker.handleMidiEvent(sustain(false), 1_000)).toMatchObject([
      {
        keyReleasedAtMs: 200,
        soundingEndedAtMs: 1_000,
        physicalKeyDurationMs: 200,
        effectiveSoundingDurationMs: 1_000,
        durationResult: "ok",
        usedSustain: true,
        endReason: "sustain-release",
      },
    ]);
    expect(tracker.getActiveCount()).toBe(0);
  });

  it("tracks simultaneous chord members independently until pedal release", () => {
    const tracker = new DurationTracker("beginner");
    tracker.handleMidiEvent(sustain(true), 0);
    tracker.handleMidiEvent(noteOn(60), 0, context("c", 1_000));
    tracker.handleMidiEvent(noteOn(64), 40, context("e", 1_000));
    tracker.handleMidiEvent(noteOn(67), 80, context("g", 1_000));
    tracker.handleMidiEvent(noteOff(60), 200);
    tracker.handleMidiEvent(noteOff(64), 240);
    tracker.handleMidiEvent(noteOff(67), 280);

    expect(tracker.handleMidiEvent(sustain(false), 1_000)).toMatchObject([
      { attackId: "c", physicalKeyDurationMs: 200, effectiveSoundingDurationMs: 1_000 },
      { attackId: "e", physicalKeyDurationMs: 200, effectiveSoundingDurationMs: 960 },
      { attackId: "g", physicalKeyDurationMs: 200, effectiveSoundingDurationMs: 920 },
    ]);
  });

  it("ends a sustained voice at reattack and starts a fresh measurement", () => {
    const tracker = new DurationTracker();
    tracker.handleMidiEvent(noteOn(), 0, context("first", 500));
    tracker.handleMidiEvent(sustain(true), 50);
    tracker.handleMidiEvent(noteOff(), 100);

    expect(
      tracker.handleMidiEvent(noteOn(), 500, context("second", 500)),
    ).toMatchObject([
      {
        attackId: "first",
        physicalKeyDurationMs: 100,
        effectiveSoundingDurationMs: 500,
        durationResult: "ok",
        usedSustain: true,
        endReason: "reattack",
      },
    ]);
    expect(tracker.getActiveCount()).toBe(1);

    tracker.handleMidiEvent(noteOff(), 600);
    expect(tracker.handleMidiEvent(sustain(false), 1_000)).toMatchObject([
      {
        attackId: "second",
        physicalKeyDurationMs: 100,
        effectiveSoundingDurationMs: 500,
        durationResult: "ok",
      },
    ]);
  });

  it("ignores duplicate Note On while the same physical key remains down", () => {
    const tracker = new DurationTracker();
    tracker.handleMidiEvent(noteOn(), 0, context("original", 500));
    expect(
      tracker.handleMidiEvent(noteOn(), 100, context("duplicate", 500)),
    ).toEqual([]);
    expect(tracker.getActiveCount()).toBe(1);
    expect(tracker.handleMidiEvent(noteOff(), 500)).toMatchObject([
      { attackId: "original", effectiveSoundingDurationMs: 500 },
    ]);
  });

  it("excludes an arbitrary wall-clock pause because inputs are musical timestamps", () => {
    const tracker = new DurationTracker();
    tracker.handleMidiEvent(noteOn(), 1_000, context("pause-safe", 500));
    // PracticeClock may spend five wall-clock seconds paused here. Its active
    // musical timestamp resumes at the same position and reaches only 1,500.
    expect(tracker.handleMidiEvent(noteOff(), 1_500)).toMatchObject([
      {
        attackId: "pause-safe",
        physicalKeyDurationMs: 500,
        effectiveSoundingDurationMs: 500,
        durationResult: "ok",
      },
    ]);
  });

  it("clears dangling attacks on reset and disconnect without scoring duration", () => {
    const tracker = new DurationTracker();
    tracker.handleMidiEvent(noteOn(60), 0, context("c"));
    tracker.handleMidiEvent(noteOn(64), 10, context("e"));

    expect(tracker.disconnect()).toEqual([
      { attackId: "c", midiNumber: 60, channel: 0, reason: "disconnect" },
      { attackId: "e", midiNumber: 64, channel: 0, reason: "disconnect" },
    ]);
    expect(tracker.getActiveCount()).toBe(0);
    expect(tracker.handleMidiEvent(noteOff(60), 2_000)).toEqual([]);

    tracker.handleMidiEvent(noteOn(), 3_000, context("reset"));
    expect(tracker.reset()).toEqual([
      { attackId: "reset", midiNumber: 60, channel: 0, reason: "reset" },
    ]);
    expect(tracker.getActiveCount()).toBe(0);
  });

  it("handles MIDI System Reset and All Notes Off without stale notes", () => {
    const tracker = new DurationTracker();
    tracker.handleMidiEvent(noteOn(), 0, context("system"));
    expect(tracker.handleMidiEvent(midi([0xff]), 100)).toEqual([]);
    expect(tracker.getActiveCount()).toBe(0);

    tracker.handleMidiEvent(noteOn(), 200, context("all-notes", 300));
    expect(tracker.handleMidiEvent(midi([0xb0, 123, 0]), 500)).toMatchObject([
      {
        attackId: "all-notes",
        physicalKeyDurationMs: 300,
        effectiveSoundingDurationMs: 300,
        endReason: "all-notes-off",
      },
    ]);
  });

  it("keeps sustain isolated per MIDI channel", () => {
    const tracker = new DurationTracker();
    tracker.handleMidiEvent(sustain(true, 0), 0);
    tracker.handleMidiEvent(noteOn(60, 0), 0, context("channel-1", 500));
    tracker.handleMidiEvent(noteOn(60, 1), 0, context("channel-2", 200));

    expect(tracker.handleMidiEvent(noteOff(60, 0), 200)).toEqual([]);
    expect(tracker.handleMidiEvent(noteOff(60, 1), 200)).toMatchObject([
      { attackId: "channel-2", durationResult: "ok", usedSustain: false },
    ]);
    expect(tracker.handleMidiEvent(sustain(false, 0), 500)).toMatchObject([
      { attackId: "channel-1", durationResult: "ok", usedSustain: true },
    ]);
  });

  it("updates the duration preset without losing a pedal held before the attack", () => {
    const tracker = new DurationTracker("normal");
    tracker.setSustainState(0, true);
    tracker.setPolicy("strict");
    tracker.handleMidiEvent(noteOn(), 0, context("strict", 1_000));

    expect(tracker.handleMidiEvent(noteOff(), 800)).toEqual([]);
    expect(tracker.handleMidiEvent(sustain(false), 800)).toMatchObject([
      {
        attackId: "strict",
        effectiveSoundingDurationMs: 800,
        durationResult: "short",
        usedSustain: true,
      },
    ]);
  });

  it("refuses a policy swap while a duration is active and validates seeded channels", () => {
    const tracker = new DurationTracker();
    expect(() => tracker.setSustainState(16, true)).toThrow(RangeError);
    tracker.handleMidiEvent(noteOn(), 0, context());
    expect(() => tracker.setPolicy("strict")).toThrow(/notes are active/);
  });
});
