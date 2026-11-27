export type PracticeView = "score" | "cascade";
export type NoteNameStyle = "solfege" | "letters";
export interface NotationPreferences {
  readonly view: PracticeView;
  readonly names: NoteNameStyle;
  readonly showOctave: boolean;
  readonly settingsOpen: boolean;
  readonly concentration: boolean;
  readonly cascadeVariant: "classic" | "perspective" | "hands";
  readonly handsLayout: "auto" | "columns" | "rows";
  readonly keyboardRange: "song" | "full";
  readonly keyboardScale: number;
  readonly keyboardHeight: number;
  readonly anticipationBeats: number;
  readonly perspectiveIntensity: number;
  readonly scoreLayout: "horizontal" | "systems";
}
export const NOTATION_PREFERENCES_KEY = "learning.v1.presentation";
export const DEFAULT_NOTATION_PREFERENCES: NotationPreferences = Object.freeze({
  view: "score", names: "solfege", showOctave: true, settingsOpen: false, concentration: false,
  cascadeVariant: "classic", handsLayout: "auto", keyboardRange: "song", keyboardScale: 1,
  keyboardHeight: 140, anticipationBeats: 8, perspectiveIntensity: .35, scoreLayout: "horizontal",
});
type PreviousPreferences = Pick<NotationPreferences, "view" | "names" | "showOctave"> & Partial<NotationPreferences>;
/** Old three-field backups remain valid; unknown/session fields are still rejected. */
export function isNotationPreferences(value: unknown): value is PreviousPreferences {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  const choices: Record<string, readonly unknown[]> = {
    view: ["score", "cascade"], names: ["solfege", "letters"], showOctave: [true, false],
    settingsOpen: [true, false], concentration: [true, false], cascadeVariant: ["classic", "perspective", "hands"],
    handsLayout: ["auto", "columns", "rows"], keyboardRange: ["song", "full"], scoreLayout: ["horizontal", "systems"],
  };
  const ranges: Record<string, readonly [number, number]> = {
    keyboardScale: [.75, 1.5], keyboardHeight: [80, 240], anticipationBeats: [4, 12], perspectiveIntensity: [0, .65],
  };
  if (!["view", "names", "showOctave"].every(key => Object.hasOwn(record, key))) return false;
  return Object.entries(record).every(([key, entry]) => {
    if (choices[key]) return choices[key].includes(entry);
    const range = ranges[key];
    return range !== undefined && typeof entry === "number" && Number.isFinite(entry) && entry >= range[0] && entry <= range[1];
  });
}
export function normalizeNotationPreferences(value: unknown): NotationPreferences | null {
  return isNotationPreferences(value) ? { ...DEFAULT_NOTATION_PREFERENCES, ...value } : null;
}
