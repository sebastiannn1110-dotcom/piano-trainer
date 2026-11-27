import type { ExpectedEvent } from "@/features/score/domain/expected-event";

export type CascadeVariant = "classic" | "perspective" | "hands";
export type CascadePanelHand = "left" | "right" | "both";
export type CascadeHandsLayout = "auto" | "columns" | "rows";

/** Unknown assignments stay visible in both panels until corrected in review. */
export function belongsToCascadeHand(hand: string, panel: CascadePanelHand): boolean {
  return panel === "both" || hand === panel || hand === "unknown";
}

export function cascadePanelHands(events: readonly ExpectedEvent[], variant: CascadeVariant, focus: CascadePanelHand): readonly CascadePanelHand[] {
  if (variant !== "hands") return ["both"];
  if (focus !== "both") return [focus];
  const notes = events.flatMap(event => event.notes);
  const hands: CascadePanelHand[] = [];
  if (notes.some(note => belongsToCascadeHand(note.hand, "left"))) hands.push("left");
  if (notes.some(note => belongsToCascadeHand(note.hand, "right"))) hands.push("right");
  return hands.length ? hands : ["left", "right"];
}

/** Stable for the selected score/fragment/hand, never recomputed from a moving pitch cutoff. */
export function cascadeHandRange(events: readonly ExpectedEvent[], hand: CascadePanelHand): readonly [number, number] {
  const notes = events.flatMap(event => event.notes.filter(note => belongsToCascadeHand(note.hand, hand)).map(note => note.midiNumber));
  return notes.length ? notes.reduce<readonly [number, number]>((range, note) => [Math.min(range[0], note), Math.max(range[1], note)], [108, 21]) : [48, 72];
}
