import { describe, expect, it } from "vitest";
import { createScorePitch, isScorePitchStep } from "./pitch";

describe("score pitch", () => {
  it.each([
    ["C", 0, 4, 60, "C4"],
    ["D", 0, 4, 62, "D4"],
    ["E", 0, 4, 64, "E4"],
    ["G", 0, 4, 67, "G4"],
    ["C", 1, 4, 61, "C#4"],
    ["D", -1, 4, 61, "Db4"],
  ] as const)("maps %s alteration %s octave %s to MIDI %s", (step, alter, octave, midi, name) => {
    const pitch = createScorePitch(step, alter, octave);
    expect(pitch?.midiNumber).toBe(midi);
    expect(pitch?.displayName).toBe(name);
  });

  it("preserves spelling instead of normalizing flats to sharps", () => {
    expect(createScorePitch("C", 1, 4)?.pitchName).toBe("C#");
    expect(createScorePitch("D", -1, 4)?.pitchName).toBe("Db");
  });

  it("rejects microtonal, extreme and out-of-MIDI pitches", () => {
    expect(createScorePitch("C", 0.5, 4)).toBeNull();
    expect(createScorePitch("C", 3, 4)).toBeNull();
    expect(createScorePitch("C", 0, 20)).toBeNull();
    expect(isScorePitchStep("H")).toBe(false);
    expect(isScorePitchStep("toString")).toBe(false);
    expect(isScorePitchStep("A")).toBe(true);
  });
});
