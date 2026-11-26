import type { ScoreNote } from "@/features/score/domain";
import { DEFAULT_NOTATION_PREFERENCES, type NotationPreferences } from "./notation-preferences";

export type NoteLabelPreferences = Pick<NotationPreferences, "names" | "showOctave">;
export type WrittenPitch = Pick<ScoreNote, "step" | "alter" | "octave">;
const SOLFEGE: Readonly<Record<string, string>> = Object.freeze({
  C: "Do", D: "Re", E: "Mi", F: "Fa", G: "Sol", A: "La", B: "Si",
});
const MIDI_PITCHES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** Written spelling is authoritative: Db and C# keep distinct names at MIDI 61. */
export function formatWrittenNote(
  note: WrittenPitch | string,
  preferences: NoteLabelPreferences = DEFAULT_NOTATION_PREFERENCES,
): string {
  if (typeof note !== "string") {
    const accidental = note.alter > 0 ? "♯".repeat(note.alter) : "♭".repeat(-note.alter);
    return `${preferences.names === "solfege" ? SOLFEGE[note.step] : note.step}${accidental}${preferences.showOctave ? note.octave : ""}`;
  }
  return note.replace(/^([A-G])([#b♯♭]*)(-?\d+)?$/, (_, step: string, accidental: string, octave = "") =>
    `${preferences.names === "solfege" ? SOLFEGE[step] : step}${accidental.replaceAll("#", "♯").replaceAll("b", "♭")}${preferences.showOctave ? octave : ""}`,
  );
}

/** A bare MIDI event has no written spelling. Its stable fallback uses sharps. */
export function formatMidiNote(
  midiNumber: number,
  preferences: NoteLabelPreferences = DEFAULT_NOTATION_PREFERENCES,
): string {
  if (!Number.isInteger(midiNumber) || midiNumber < 0 || midiNumber > 127) return `MIDI ${String(midiNumber)}`;
  return formatWrittenNote(`${MIDI_PITCHES[midiNumber % 12]}${Math.floor(midiNumber / 12) - 1}`, preferences);
}

/** Spoken names are useful in feedback and screen-reader labels. */
export function formatNoteWords(note: WrittenPitch | string, preferences: NoteLabelPreferences = DEFAULT_NOTATION_PREFERENCES): string {
  return formatWrittenNote(note, preferences)
    .replaceAll("♯♯", " doble sostenido ").replaceAll("♭♭", " doble bemol ")
    .replaceAll("♯", " sostenido ").replaceAll("♭", " bemol ").trim();
}

/** Pedagogical feedback keeps the optional octave reference secondary in solfège. */
export function formatFeedbackNote(note: WrittenPitch | string | number, preferences: NoteLabelPreferences = DEFAULT_NOTATION_PREFERENCES): string {
  if (typeof note === "number" && (!Number.isInteger(note) || note < 0 || note > 127)) return formatMidiNote(note, preferences);
  const written = typeof note === "number" ? formatMidiNote(note, { names: "letters", showOctave: true }) : note;
  if (preferences.names === "letters") return formatWrittenNote(written, preferences);
  const name = formatNoteWords(written, { ...preferences, showOctave: false });
  const secondary = formatWrittenNote(written, { names: "letters", showOctave: true }).replaceAll("♯", "#").replaceAll("♭", "b");
  return preferences.showOctave ? `${name} (${secondary})` : name;
}

/** Only for authored musical instructions/keys/sequences, never arbitrary prose or titles. */
export function formatInstructionNotes(instruction: string, preferences: NoteLabelPreferences = DEFAULT_NOTATION_PREFERENCES): string {
  const letters: Readonly<Record<string, string>> = { Do: "C", Re: "D", Mi: "E", Fa: "F", Sol: "G", La: "A", Si: "B" };
  return instruction.replace(/\b(Do|Re|Mi|Fa|Sol|La|Si)(?: (doble sostenido|doble bemol|sostenido|bemol)|([#b♯♭]{1,2}))?(-?\d+)?(?![\p{L}\d])/gu,
    (_, syllable: string, words: string | undefined, symbol: string | undefined, octave = "") => {
      const accidental = words === "sostenido" ? "#" : words === "bemol" ? "b" : words === "doble sostenido" ? "##" : words === "doble bemol" ? "bb" : symbol ?? "";
      return formatWrittenNote(`${letters[syllable]}${accidental}${octave}`, preferences);
    });
}
