import { describe, expect, it } from "vitest";
import type { MidiEvent, RawMidiPacket } from "./events";
import { parseMidiMessage } from "./parser";

function parse(data: readonly number[], timing: Partial<RawMidiPacket> = {}): MidiEvent {
  const result = parseMidiMessage({ data, ...timing });
  expect(result).not.toBeNull();
  if (result === null) {
    throw new Error("Expected a valid MIDI event");
  }
  return result;
}

describe("parseMidiMessage", () => {
  it("normalizes a note-on with diagnostic note information and timing", () => {
    expect(parse([0x90, 60, 87], { timestamp: 10, observedAt: 12.5 })).toEqual({
      type: "note-on",
      channel: 0,
      note: 60,
      noteName: "C4",
      pitchClass: "C",
      octave: 4,
      velocity: 87,
      rawData: [0x90, 60, 87],
      timestamp: 10,
      observedAt: 12.5,
      latencyMs: 2.5,
    });
  });

  it("normalizes explicit note-off and preserves release velocity", () => {
    expect(parse([0x83, 127, 64])).toMatchObject({
      type: "note-off",
      channel: 3,
      note: 127,
      noteName: "G9",
      velocity: 64,
    });
  });

  it("normalizes note-on velocity zero as note-off", () => {
    expect(parse([0x9f, 0, 0])).toMatchObject({
      type: "note-off",
      channel: 15,
      note: 0,
      noteName: "C-1",
      velocity: 0,
    });
  });

  it("extracts all sixteen channels with the status mask", () => {
    for (let channel = 0; channel < 16; channel += 1) {
      expect(parse([0x90 | channel, 60, 1]).channel).toBe(channel);
    }
  });

  it("normalizes polyphonic key pressure", () => {
    expect(parse([0xa2, 61, 73])).toMatchObject({
      type: "polyphonic-key-pressure",
      channel: 2,
      note: 61,
      noteName: "C#4",
      pressure: 73,
    });
  });

  it.each([
    [0, false],
    [63, false],
    [64, true],
    [127, true],
  ] as const)("uses the MIDI threshold for CC64 value %i", (value, sustainEngaged) => {
    expect(parse([0xb4, 64, value])).toMatchObject({
      type: "control-change",
      channel: 4,
      controller: 64,
      controllerName: "Pedal de sustain",
      value,
      sustainEngaged,
    });
  });

  it("preserves arbitrary control changes", () => {
    expect(parse([0xbf, 74, 99])).toMatchObject({
      type: "control-change",
      channel: 15,
      controller: 74,
      controllerName: null,
      value: 99,
      sustainEngaged: null,
    });
  });

  it.each([
    [120, "Silenciar todos los sonidos"],
    [121, "Restablecer todos los controladores"],
    [123, "Apagar todas las notas"],
  ] as const)("names channel-mode CC%i", (controller, controllerName) => {
    expect(parse([0xb0, controller, 0])).toMatchObject({ controller, controllerName });
  });

  it("normalizes program change and channel pressure two-byte messages", () => {
    expect(parse([0xc7, 42])).toMatchObject({
      type: "program-change",
      channel: 7,
      program: 42,
    });
    expect(parse([0xde, 101])).toMatchObject({
      type: "channel-pressure",
      channel: 14,
      pressure: 101,
    });
  });

  it.each([
    [0, -8192, -1],
    [8192, 0, 0],
    [16383, 8191, 1],
  ] as const)("normalizes 14-bit pitch bend %i", (value14, value, normalizedValue) => {
    const lsb = value14 & 0x7f;
    const msb = value14 >> 7;
    expect(parse([0xe6, lsb, msb])).toMatchObject({
      type: "pitch-bend",
      channel: 6,
      value14,
      value,
      normalizedValue,
    });
  });

  it.each([
    [0xf8, "timing-clock"],
    [0xfa, "start"],
    [0xfb, "continue"],
    [0xfc, "stop"],
    [0xfe, "active-sensing"],
    [0xff, "reset"],
  ] as const)("normalizes system realtime 0x%s", (status, realtimeType) => {
    expect(parse([status])).toMatchObject({
      type: "system-realtime",
      channel: null,
      realtimeType,
    });
  });

  it("accepts Uint8Array and keeps a defensive raw-data copy", () => {
    const bytes = new Uint8Array([0x90, 60, 87]);
    const result = parseMidiMessage({ data: bytes });
    bytes[1] = 61;

    expect(result?.rawData).toEqual([0x90, 60, 87]);
    expect(Object.isFrozen(result?.rawData)).toBe(true);
  });

  const malformedOrUnsupportedPackets: readonly { readonly data: readonly number[] }[] = [
    { data: [] },
    { data: [0x40, 60, 1] },
    { data: [0x90] },
    { data: [0x90, 60] },
    { data: [0x90, 60, 1, 2] },
    { data: [0xc0] },
    { data: [0xc0, 1, 2] },
    { data: [0x90, -1, 1] },
    { data: [0x90, 128, 1] },
    { data: [0x90, 60.5, 1] },
    { data: [0x90, 60, 255] },
    { data: [0xf8, 0] },
    { data: [0xf9] },
    { data: [0xfd] },
    { data: [0xf0, 1, 2] },
    { data: [0xf1, 1] },
    { data: [0xf2, 1, 2] },
    { data: [0xf6] },
  ];

  it.each(malformedOrUnsupportedPackets)("safely ignores malformed or unsupported packet $data", ({ data }) => {
    expect(parseMidiMessage({ data })).toBeNull();
  });

  it("safely ignores an absent packet", () => {
    expect(parseMidiMessage(null)).toBeNull();
    expect(parseMidiMessage(undefined)).toBeNull();
  });

  it("does not throw for hostile ArrayLike getters", () => {
    const hostileData = Object.defineProperty({}, "length", {
      get(): never {
        throw new Error("unreadable driver buffer");
      },
    }) as ArrayLike<number>;
    const hostilePacket = new Proxy({} as RawMidiPacket, {
      get(): never {
        throw new Error("unreadable packet");
      },
    });

    expect(() => parseMidiMessage({ data: hostileData })).not.toThrow();
    expect(parseMidiMessage({ data: hostileData })).toBeNull();
    expect(() => parseMidiMessage(hostilePacket)).not.toThrow();
    expect(parseMidiMessage(hostilePacket)).toBeNull();
  });
});
