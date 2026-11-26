export type PracticeView = "score" | "cascade";
export type NoteNameStyle = "solfege" | "letters";

export interface NotationPreferences {
  readonly view: PracticeView;
  readonly names: NoteNameStyle;
  readonly showOctave: boolean;
}

export const NOTATION_PREFERENCES_KEY = "learning.v1.presentation";
export const DEFAULT_NOTATION_PREFERENCES: NotationPreferences = Object.freeze({
  view: "score", names: "solfege", showOctave: true,
});

export function isNotationPreferences(value: unknown): value is NotationPreferences {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (record.view === "score" || record.view === "cascade") &&
    (record.names === "solfege" || record.names === "letters") &&
    typeof record.showOctave === "boolean" &&
    Object.keys(record).every(key => ["view", "names", "showOctave"].includes(key));
}
