import { describe, expect, it } from "vitest";
import {
  describeMidiNote,
  getMidiNoteName,
  isMidiNoteNumber,
  MIDI_PITCH_CLASSES,
} from "./note";

describe("MIDI note names", () => {
  it.each([
    [0, "C-1", "C", -1],
    [1, "C#-1", "C#", -1],
    [12, "C0", "C", 0],
    [21, "A0", "A", 0],
    [60, "C4", "C", 4],
    [69, "A4", "A", 4],
    [127, "G9", "G", 9],
  ] as const)("maps MIDI %i to %s", (number, name, pitchClass, octave) => {
    expect(describeMidiNote(number)).toEqual({ number, name, pitchClass, octave });
    expect(getMidiNoteName(number)).toBe(name);
  });

  it("maps every protocol note to one of the twelve pitch classes", () => {
    for (let note = 0; note <= 127; note += 1) {
      const descriptor = describeMidiNote(note);
      expect(descriptor).not.toBeNull();
      expect(MIDI_PITCH_CLASSES).toContain(descriptor?.pitchClass);
      expect(descriptor?.name).toBe(`${descriptor?.pitchClass}${descriptor?.octave}`);
    }
  });

  it.each([-1, 128, 60.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid note number %s",
    (value) => {
      expect(isMidiNoteNumber(value)).toBe(false);
      expect(describeMidiNote(value)).toBeNull();
      expect(getMidiNoteName(value)).toBeNull();
    },
  );
});
