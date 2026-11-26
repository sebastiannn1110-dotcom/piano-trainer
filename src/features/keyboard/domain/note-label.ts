import { formatWrittenNote, formatNoteWords } from "@/features/notation/domain/note-names";

/** Translate the written spelling; never change a flat into an enharmonic sharp. */
export function spanishNoteLabel(name: string): string {
  return formatWrittenNote(name);
}

export function spanishPitchName(name: string): string {
  return formatNoteWords(name, { names: "solfege", showOctave: false });
}
