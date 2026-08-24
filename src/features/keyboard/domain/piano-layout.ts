import {
  describeMidiNote,
  type MidiPitchClass,
} from "@/features/midi/domain/note";

export const NPK10_FIRST_MIDI_NOTE = 21;
export const NPK10_LAST_MIDI_NOTE = 108;
export const NPK10_KEY_COUNT = 88;
export const NPK10_WHITE_KEY_COUNT = 52;
export const NPK10_BLACK_KEY_COUNT = 36;

/** Width of a black key relative to one white key. */
const BLACK_KEY_WIDTH_IN_WHITE_KEYS = 0.62;
const PERCENT_PRECISION = 8;

const BLACK_PITCH_CLASSES: ReadonlySet<MidiPitchClass> = new Set([
  "C#",
  "D#",
  "F#",
  "G#",
  "A#",
]);

export type PianoKeyKind = "white" | "black";

interface PianoKeyDescriptorBase {
  /** MIDI note number, using C4 = 60. */
  readonly midiNote: number;
  readonly noteName: string;
  readonly pitchClass: MidiPitchClass;
  readonly octave: number;
  readonly kind: PianoKeyKind;
  /** Zero-based position among all 88 keys, from A0 to C8. */
  readonly keyboardIndex: number;
  /** Left edge as a percentage of the complete 88-key keyboard width. */
  readonly leftPercent: number;
  /** Key width as a percentage of the complete 88-key keyboard width. */
  readonly widthPercent: number;
}

export interface WhitePianoKeyDescriptor extends PianoKeyDescriptorBase {
  readonly kind: "white";
  /** Zero-based position among the 52 white keys. */
  readonly whiteIndex: number;
  readonly blackIndex: null;
  readonly boundaryAfterWhite: null;
}

export interface BlackPianoKeyDescriptor extends PianoKeyDescriptorBase {
  readonly kind: "black";
  readonly whiteIndex: null;
  /** Zero-based position among the 36 black keys. */
  readonly blackIndex: number;
  /**
   * Zero-based white-key index immediately to the left of this key. The
   * black key is centered on the boundary after that white key.
   */
  readonly boundaryAfterWhite: number;
}

export type PianoKeyDescriptor =
  | WhitePianoKeyDescriptor
  | BlackPianoKeyDescriptor;

function toStablePercent(value: number): number {
  return Number(value.toFixed(PERCENT_PRECISION));
}

export function isNoteInNpk10Range(note: number): boolean {
  return (
    Number.isInteger(note) &&
    note >= NPK10_FIRST_MIDI_NOTE &&
    note <= NPK10_LAST_MIDI_NOTE
  );
}

export function isBlackPianoKey(midiNote: number): boolean {
  const note = describeMidiNote(midiNote);
  return note !== null && BLACK_PITCH_CLASSES.has(note.pitchClass);
}

function createNpk10PianoKeys(): readonly PianoKeyDescriptor[] {
  const keys: PianoKeyDescriptor[] = [];
  const whiteWidthPercent = 100 / NPK10_WHITE_KEY_COUNT;
  const blackWidthPercent =
    whiteWidthPercent * BLACK_KEY_WIDTH_IN_WHITE_KEYS;
  let whiteKeyCount = 0;
  let blackKeyCount = 0;

  for (
    let midiNote = NPK10_FIRST_MIDI_NOTE;
    midiNote <= NPK10_LAST_MIDI_NOTE;
    midiNote += 1
  ) {
    const note = describeMidiNote(midiNote);
    if (note === null) {
      throw new RangeError(`Invalid MIDI note in NPK-10 layout: ${midiNote}`);
    }

    const common = {
      midiNote,
      noteName: note.name,
      pitchClass: note.pitchClass,
      octave: note.octave,
      keyboardIndex: midiNote - NPK10_FIRST_MIDI_NOTE,
    } as const;

    if (!BLACK_PITCH_CLASSES.has(note.pitchClass)) {
      const descriptor: WhitePianoKeyDescriptor = Object.freeze({
        ...common,
        kind: "white",
        whiteIndex: whiteKeyCount,
        blackIndex: null,
        boundaryAfterWhite: null,
        leftPercent: toStablePercent(whiteKeyCount * whiteWidthPercent),
        widthPercent: toStablePercent(whiteWidthPercent),
      });
      keys.push(descriptor);
      whiteKeyCount += 1;
      continue;
    }

    const boundaryAfterWhite = whiteKeyCount - 1;
    const descriptor: BlackPianoKeyDescriptor = Object.freeze({
      ...common,
      kind: "black",
      whiteIndex: null,
      blackIndex: blackKeyCount,
      boundaryAfterWhite,
      leftPercent: toStablePercent(
        (whiteKeyCount - BLACK_KEY_WIDTH_IN_WHITE_KEYS / 2) *
          whiteWidthPercent,
      ),
      widthPercent: toStablePercent(blackWidthPercent),
    });
    keys.push(descriptor);
    blackKeyCount += 1;
  }

  if (
    keys.length !== NPK10_KEY_COUNT ||
    whiteKeyCount !== NPK10_WHITE_KEY_COUNT ||
    blackKeyCount !== NPK10_BLACK_KEY_COUNT
  ) {
    throw new Error("The NPK-10 piano layout does not contain 88 valid keys");
  }

  return Object.freeze(keys);
}

/** Immutable A0-C8 layout for the NUX NPK-10 keyboard. */
export const NPK10_PIANO_KEYS = createNpk10PianoKeys();
