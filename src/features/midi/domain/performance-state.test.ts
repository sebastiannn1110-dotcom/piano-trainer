import { describe, expect, it } from "vitest";
import type { MidiEvent } from "./events";
import { parseMidiMessage } from "./parser";
import {
  createInitialMidiPerformanceState,
  getMidiChannelState,
  MIDI_CHANNEL_COUNT,
  reduceMidiPerformanceState,
} from "./performance-state";

function event(data: readonly number[]): MidiEvent {
  const result = parseMidiMessage({ data });
  if (result === null) {
    throw new Error(`Invalid test MIDI message: ${data.join(",")}`);
  }
  return result;
}

function notes(notesSet: ReadonlySet<number>): readonly number[] {
  return [...notesSet].sort((left, right) => left - right);
}

describe("MIDI performance-state reducer", () => {
  it("creates sixteen independent, empty channel states", () => {
    const state = createInitialMidiPerformanceState();

    expect(state.channels).toHaveLength(MIDI_CHANNEL_COUNT);
    for (const channel of state.channels) {
      expect(channel.sustainEngaged).toBe(false);
      expect(notes(channel.pressedNotes)).toEqual([]);
      expect(notes(channel.soundingNotes)).toEqual([]);
    }
    expect(state.channels[0]?.pressedNotes).not.toBe(state.channels[1]?.pressedNotes);
    expect(getMidiChannelState(state, -1)).toBeNull();
    expect(getMidiChannelState(state, 16)).toBeNull();
    expect(getMidiChannelState(state, 1.5)).toBeNull();
  });

  it("tracks polyphonic key presses and releases without sustain", () => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    state = reduceMidiPerformanceState(state, event([0x90, 64, 80]));

    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([60, 64]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([60, 64]);

    state = reduceMidiPerformanceState(state, event([0x80, 60, 45]));
    state = reduceMidiPerformanceState(state, event([0x90, 64, 0]));

    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([]);
  });

  it("keeps released notes sounding under sustain and clears them on pedal release", () => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    state = reduceMidiPerformanceState(state, event([0xb0, 64, 64]));
    state = reduceMidiPerformanceState(state, event([0x80, 60, 0]));
    state = reduceMidiPerformanceState(state, event([0x90, 64, 90]));

    expect(state.channels[0]?.sustainEngaged).toBe(true);
    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([64]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([60, 64]);

    state = reduceMidiPerformanceState(state, event([0xb0, 64, 63]));

    expect(state.channels[0]?.sustainEngaged).toBe(false);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([64]);
  });

  it("tracks channels independently", () => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    const channelZero = state.channels[0];
    state = reduceMidiPerformanceState(state, event([0x95, 67, 90]));
    state = reduceMidiPerformanceState(state, event([0xb5, 64, 127]));

    expect(state.channels[0]).toBe(channelZero);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([60]);
    expect(notes(state.channels[5]?.soundingNotes ?? new Set())).toEqual([67]);
    expect(state.channels[0]?.sustainEngaged).toBe(false);
    expect(state.channels[5]?.sustainEngaged).toBe(true);
  });

  it("CC120 immediately silences notes while retaining physical key state", () => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    state = reduceMidiPerformanceState(state, event([0xb0, 64, 127]));
    state = reduceMidiPerformanceState(state, event([0x90, 64, 90]));
    state = reduceMidiPerformanceState(state, event([0x80, 64, 0]));
    state = reduceMidiPerformanceState(state, event([0xb0, 120, 0]));

    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([60]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([]);
    expect(state.channels[0]?.sustainEngaged).toBe(true);

    state = reduceMidiPerformanceState(state, event([0xb0, 121, 0]));
    expect(state.channels[0]?.sustainEngaged).toBe(false);
    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([60]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([]);
  });

  it("CC121 resets sustain and releases only pedal-held notes", () => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    state = reduceMidiPerformanceState(state, event([0x90, 64, 90]));
    state = reduceMidiPerformanceState(state, event([0xb0, 64, 127]));
    state = reduceMidiPerformanceState(state, event([0x80, 60, 0]));
    state = reduceMidiPerformanceState(state, event([0xb0, 121, 0]));

    expect(state.channels[0]?.sustainEngaged).toBe(false);
    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([64]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([64]);
  });

  it("CC123 acts like note-off for every key and honors sustain", () => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    state = reduceMidiPerformanceState(state, event([0x90, 64, 90]));
    state = reduceMidiPerformanceState(state, event([0xb0, 64, 127]));
    state = reduceMidiPerformanceState(state, event([0xb0, 123, 0]));

    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([60, 64]);

    state = reduceMidiPerformanceState(state, event([0xb0, 64, 0]));
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([]);
  });

  it("CC123 clears both physical and sounding notes without sustain", () => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    state = reduceMidiPerformanceState(state, event([0xb0, 123, 0]));

    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([]);
  });

  it("system reset clears notes and controllers on every channel", () => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    state = reduceMidiPerformanceState(state, event([0x95, 67, 90]));
    state = reduceMidiPerformanceState(state, event([0xb5, 64, 127]));
    state = reduceMidiPerformanceState(state, event([0xff]));

    for (const channel of state.channels) {
      expect(channel.sustainEngaged).toBe(false);
      expect(notes(channel.pressedNotes)).toEqual([]);
      expect(notes(channel.soundingNotes)).toEqual([]);
    }
    expect(reduceMidiPerformanceState(state, event([0xff]))).toBe(state);
  });

  it.each([120, 121, 123])("applies CC%i only to its addressed channel", (controller) => {
    let state = createInitialMidiPerformanceState();
    state = reduceMidiPerformanceState(state, event([0x90, 60, 90]));
    state = reduceMidiPerformanceState(state, event([0x91, 67, 90]));
    state = reduceMidiPerformanceState(state, event([0xb1, 64, 127]));
    state = reduceMidiPerformanceState(state, event([0xb1, controller, 0]));

    expect(notes(state.channels[0]?.pressedNotes ?? new Set())).toEqual([60]);
    expect(notes(state.channels[0]?.soundingNotes ?? new Set())).toEqual([60]);
    expect(state.channels[0]?.sustainEngaged).toBe(false);
  });

  it("does not mutate previous snapshots", () => {
    const initial = createInitialMidiPerformanceState();
    const pressed = reduceMidiPerformanceState(initial, event([0x90, 60, 90]));
    const sustained = reduceMidiPerformanceState(pressed, event([0xb0, 64, 127]));

    expect(notes(initial.channels[0]?.pressedNotes ?? new Set())).toEqual([]);
    expect(pressed.channels[0]?.sustainEngaged).toBe(false);
    expect(sustained.channels[0]?.sustainEngaged).toBe(true);
  });

  it("returns the same state for events that cannot affect notes", () => {
    const state = createInitialMidiPerformanceState();

    expect(reduceMidiPerformanceState(state, event([0xa0, 60, 20]))).toBe(state);
    expect(reduceMidiPerformanceState(state, event([0xc0, 2]))).toBe(state);
    expect(reduceMidiPerformanceState(state, event([0xd0, 2]))).toBe(state);
    expect(reduceMidiPerformanceState(state, event([0xe0, 0, 64]))).toBe(state);
    expect(reduceMidiPerformanceState(state, event([0xb0, 7, 100]))).toBe(state);
    expect(reduceMidiPerformanceState(state, event([0xf8]))).toBe(state);
  });
});
