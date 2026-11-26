import { describe, expect, it } from "vitest";
import { formatFeedbackNote, formatInstructionNotes, formatMidiNote, formatWrittenNote } from "./note-names";

describe("written and MIDI note labels", () => {
  it("defaults to Do–Re–Mi, preserves octaves, sharps and flats", () => {
    expect([60, 62, 64].map(note => formatMidiNote(note))).toEqual(["Do4", "Re4", "Mi4"]);
    expect(formatWrittenNote("C#4")).toBe("Do♯4");
    expect(formatWrittenNote("Db4")).toBe("Re♭4");
    expect(formatWrittenNote({ step: "F", alter: 1, octave: 4 })).toBe("Fa♯4");
    expect(formatWrittenNote({ step: "B", alter: -2, octave: 3 })).toBe("Si♭♭3");
    expect(formatFeedbackNote("Db4")).toBe("Re bemol (Db4)");
  });

  it("switches labels without changing pitch objects or inferring written spelling from MIDI", () => {
    const written = Object.freeze({ step: "D" as const, alter: -1, octave: 4 });
    expect(formatWrittenNote(written, { names: "letters", showOctave: true })).toBe("D♭4");
    expect(formatMidiNote(61, { names: "letters", showOctave: true })).toBe("C♯4");
    expect(formatWrittenNote(written, { names: "solfege", showOctave: false })).toBe("Re♭");
    expect(written).toEqual({ step: "D", alter: -1, octave: 4 });
    expect(formatFeedbackNote(60, { names: "letters", showOctave: false })).toBe("C");
    expect(formatFeedbackNote(60, { names: "solfege", showOctave: false })).toBe("Do");
  });

  it("retains A0, C8 and the complete MIDI range independently of viewport", () => {
    expect([21, 60, 108].map(note => formatMidiNote(note))).toEqual(["La0", "Do4", "Do8"]);
    expect(formatMidiNote(0)).toBe("Do-1");
    expect(formatWrittenNote("C-1", { names: "letters", showOctave: false })).toBe("C");
    expect(formatMidiNote(128)).toBe("MIDI 128");
  });

  it("formats authored musical instructions and initial notes with the selected spelling and octave", () => {
    const preferences = { names: "letters", showOctave: true } as const;
    expect(formatInstructionNotes("Mi5 · Re sostenido5 · Mi5", preferences)).toBe("E5 · D♯5 · E5");
    expect(formatInstructionNotes("Encuentra Do, Re, Mi, Fa y Sol.", preferences)).toBe("Encuentra C, D, E, F y G.");
    expect(formatInstructionNotes("La menor", preferences)).toBe("A menor");
    expect(formatInstructionNotes("Do4 · Re4 · Mi4", { ...preferences, showOctave: false })).toBe("C · D · E");
  });
});
