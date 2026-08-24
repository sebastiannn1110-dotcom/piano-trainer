import { describe, expect, it } from "vitest";
import {
  createPianoKeyVisualState,
  EMPTY_PIANO_KEY_VISUAL_STATE,
  getPianoKeyVisualLayers,
} from "./key-visual-state";

describe("piano key visual state", () => {
  it("starts with every present and future layer inactive", () => {
    expect(EMPTY_PIANO_KEY_VISUAL_STATE).toEqual({
      isPressed: false,
      isSustained: false,
      expected: false,
      feedback: "none",
    });
    expect(getPianoKeyVisualLayers(EMPTY_PIANO_KEY_VISUAL_STATE)).toEqual([]);
    expect(Object.isFrozen(EMPTY_PIANO_KEY_VISUAL_STATE)).toBe(true);
  });

  it("keeps physical press and pedal sustain as independent layers", () => {
    const state = createPianoKeyVisualState({
      isPressed: true,
      isSustained: true,
    });

    expect(getPianoKeyVisualLayers(state)).toEqual(["physical", "sustained"]);
    expect(Object.isFrozen(state)).toBe(true);
  });

  it.each(["correct", "incorrect"] as const)(
    "reserves the expected and %s feedback layers without evaluating notes",
    (feedback) => {
      const state = createPianoKeyVisualState({
        expected: true,
        feedback,
      });

      expect(getPianoKeyVisualLayers(state)).toEqual(["expected", feedback]);
    },
  );

  it("returns an immutable layer list", () => {
    const layers = getPianoKeyVisualLayers(
      createPianoKeyVisualState({ isPressed: true }),
    );

    expect(Object.isFrozen(layers)).toBe(true);
  });
});
