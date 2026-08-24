export type PianoKeyFeedback = "none" | "correct" | "incorrect";

/**
 * Independent visual layers for one piano key. Physical and sustain may both
 * be true when the same pitch is received on more than one MIDI channel.
 * Expected/feedback are reserved for a later learning phase.
 */
export interface PianoKeyVisualState {
  readonly isPressed: boolean;
  readonly isSustained: boolean;
  readonly expected: boolean;
  readonly feedback: PianoKeyFeedback;
}

export type PianoKeyVisualLayer =
  | "physical"
  | "sustained"
  | "expected"
  | "correct"
  | "incorrect";

export const EMPTY_PIANO_KEY_VISUAL_STATE: PianoKeyVisualState = Object.freeze({
  isPressed: false,
  isSustained: false,
  expected: false,
  feedback: "none",
});

export function createPianoKeyVisualState(
  state: Partial<PianoKeyVisualState> = {},
): PianoKeyVisualState {
  return Object.freeze({
    isPressed: state.isPressed ?? false,
    isSustained: state.isSustained ?? false,
    expected: state.expected ?? false,
    feedback: state.feedback ?? "none",
  });
}

/** Returns every active layer without imposing a color or precedence policy. */
export function getPianoKeyVisualLayers(
  state: PianoKeyVisualState,
): readonly PianoKeyVisualLayer[] {
  const layers: PianoKeyVisualLayer[] = [];
  if (state.isPressed) {
    layers.push("physical");
  }
  if (state.isSustained) {
    layers.push("sustained");
  }
  if (state.expected) {
    layers.push("expected");
  }
  if (state.feedback !== "none") {
    layers.push(state.feedback);
  }
  return Object.freeze(layers);
}
