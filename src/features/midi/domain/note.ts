/** The canonical, sharp-based pitch class names used by MIDI diagnostics. */
export const MIDI_PITCH_CLASSES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

export type MidiPitchClass = (typeof MIDI_PITCH_CLASSES)[number];
export type MidiNoteNumber = number;

export interface MidiNoteDescriptor {
  readonly number: MidiNoteNumber;
  readonly pitchClass: MidiPitchClass;
  readonly octave: number;
  readonly name: string;
}

/** Returns true only for integral MIDI note numbers in the protocol range. */
export function isMidiNoteNumber(value: unknown): value is MidiNoteNumber {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 127;
}

/**
 * Describes a MIDI note using scientific pitch notation where MIDI 60 is C4.
 * Invalid values return null rather than being rounded or wrapped.
 */
export function describeMidiNote(note: number): MidiNoteDescriptor | null {
  if (!isMidiNoteNumber(note)) {
    return null;
  }

  const pitchClass = MIDI_PITCH_CLASSES[note % MIDI_PITCH_CLASSES.length];
  if (pitchClass === undefined) {
    return null;
  }

  const octave = Math.floor(note / MIDI_PITCH_CLASSES.length) - 1;

  return {
    number: note,
    pitchClass,
    octave,
    name: `${pitchClass}${octave}`,
  };
}

/** Convenience form for callers that only need e.g. `C4`. */
export function getMidiNoteName(note: number): string | null {
  return describeMidiNote(note)?.name ?? null;
}
