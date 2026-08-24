import { describe, expect, it } from "vitest";
import {
  isBlackPianoKey,
  isNoteInNpk10Range,
  NPK10_BLACK_KEY_COUNT,
  NPK10_FIRST_MIDI_NOTE,
  NPK10_KEY_COUNT,
  NPK10_LAST_MIDI_NOTE,
  NPK10_PIANO_KEYS,
  NPK10_WHITE_KEY_COUNT,
} from "./piano-layout";

describe("NPK-10 piano layout", () => {
  it("covers the complete 88-key A0-C8 range in MIDI order", () => {
    expect(NPK10_PIANO_KEYS).toHaveLength(NPK10_KEY_COUNT);
    expect(NPK10_PIANO_KEYS[0]).toMatchObject({
      midiNote: NPK10_FIRST_MIDI_NOTE,
      noteName: "A0",
      keyboardIndex: 0,
      kind: "white",
    });
    expect(NPK10_PIANO_KEYS.at(-1)).toMatchObject({
      midiNote: NPK10_LAST_MIDI_NOTE,
      noteName: "C8",
      keyboardIndex: NPK10_KEY_COUNT - 1,
      kind: "white",
    });

    expect(NPK10_PIANO_KEYS.map((key) => key.midiNote)).toEqual(
      Array.from(
        { length: NPK10_KEY_COUNT },
        (_, index) => NPK10_FIRST_MIDI_NOTE + index,
      ),
    );
    expect(NPK10_PIANO_KEYS.find((key) => key.midiNote === 60)).toMatchObject({
      noteName: "C4",
      pitchClass: "C",
      octave: 4,
    });
  });

  it("contains 52 white keys and 36 black keys with contiguous indices", () => {
    const whiteKeys = NPK10_PIANO_KEYS.filter((key) => key.kind === "white");
    const blackKeys = NPK10_PIANO_KEYS.filter((key) => key.kind === "black");

    expect(whiteKeys).toHaveLength(NPK10_WHITE_KEY_COUNT);
    expect(blackKeys).toHaveLength(NPK10_BLACK_KEY_COUNT);
    expect(whiteKeys.map((key) => key.whiteIndex)).toEqual(
      Array.from({ length: NPK10_WHITE_KEY_COUNT }, (_, index) => index),
    );
    expect(blackKeys.map((key) => key.blackIndex)).toEqual(
      Array.from({ length: NPK10_BLACK_KEY_COUNT }, (_, index) => index),
    );
  });

  it("anchors every black key to the stable boundary immediately on its left", () => {
    const whiteKeys = NPK10_PIANO_KEYS.filter((key) => key.kind === "white");
    const blackKeys = NPK10_PIANO_KEYS.filter((key) => key.kind === "black");

    for (const key of blackKeys) {
      const leftWhite = whiteKeys[key.boundaryAfterWhite];
      expect(leftWhite).toBeDefined();
      expect(leftWhite?.midiNote).toBe(key.midiNote - 1);
      expect(key.leftPercent + key.widthPercent / 2).toBeCloseTo(
        ((key.boundaryAfterWhite + 1) / NPK10_WHITE_KEY_COUNT) * 100,
        7,
      );
    }

    expect(blackKeys[0]).toMatchObject({
      midiNote: 22,
      noteName: "A#0",
      boundaryAfterWhite: 0,
    });
    expect(blackKeys.find((key) => key.midiNote === 25)).toMatchObject({
      noteName: "C#1",
      boundaryAfterWhite: 2,
    });
  });

  it("provides complete, non-overflowing percentage geometry", () => {
    const whiteKeys = NPK10_PIANO_KEYS.filter((key) => key.kind === "white");
    const lastWhiteKey = whiteKeys.at(-1);

    expect(whiteKeys[0]?.leftPercent).toBe(0);
    expect(lastWhiteKey).toBeDefined();
    expect(
      (lastWhiteKey?.leftPercent ?? 0) + (lastWhiteKey?.widthPercent ?? 0),
    ).toBeCloseTo(100, 7);

    for (const key of NPK10_PIANO_KEYS) {
      expect(key.leftPercent).toBeGreaterThanOrEqual(0);
      expect(key.widthPercent).toBeGreaterThan(0);
      expect(key.leftPercent + key.widthPercent).toBeLessThanOrEqual(100);
    }
  });

  it("freezes both the layout and every descriptor", () => {
    expect(Object.isFrozen(NPK10_PIANO_KEYS)).toBe(true);
    expect(NPK10_PIANO_KEYS.every((key) => Object.isFrozen(key))).toBe(true);
  });

  it("recognizes only integral notes in the NPK-10 range", () => {
    expect(isNoteInNpk10Range(21)).toBe(true);
    expect(isNoteInNpk10Range(60)).toBe(true);
    expect(isNoteInNpk10Range(108)).toBe(true);
    expect(isNoteInNpk10Range(20)).toBe(false);
    expect(isNoteInNpk10Range(109)).toBe(false);
    expect(isNoteInNpk10Range(60.5)).toBe(false);
    expect(isNoteInNpk10Range(Number.NaN)).toBe(false);
  });

  it("classifies key color across the protocol range", () => {
    expect(isBlackPianoKey(21)).toBe(false);
    expect(isBlackPianoKey(22)).toBe(true);
    expect(isBlackPianoKey(60)).toBe(false);
    expect(isBlackPianoKey(61)).toBe(true);
    expect(isBlackPianoKey(-1)).toBe(false);
    expect(isBlackPianoKey(128)).toBe(false);
  });
});
