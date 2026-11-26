import type { MusicalTime } from "./musical-time";
import type { ScorePitchStep } from "./pitch";

export type ScoreHand = "right" | "left" | "unknown";
export type ScoreHandSource = "musicxml-name" | "inferred-order" | "unknown";

export interface ScoreSource {
  readonly format: "musicxml";
  readonly name: string | null;
  readonly contentHash: string;
}

export interface TimeSignature {
  readonly beats: number;
  readonly beatType: number;
}

export interface KeySignature {
  readonly fifths: number;
  readonly mode: string | null;
}

export type ScoreClefSign =
  | "G"
  | "F"
  | "C"
  | "percussion"
  | "TAB"
  | "none"
  | "other";

export interface ScoreClef {
  readonly sign: ScoreClefSign;
  readonly sourceSign: string;
  readonly line: number | null;
  readonly octaveChange: number;
}

export interface TempoMark {
  /** Quarter notes per minute. */
  readonly bpm: number;
  readonly source: "sound" | "metronome";
}

export interface TempoChange extends TempoMark {
  readonly id: string;
  readonly measureIndex: number;
  readonly onset: MusicalTime;
  readonly onsetBeats: number;
}

export type ScoreWarningCode =
  | "DUPLICATE_SOURCE_ID"
  | "INVALID_ATTRIBUTES"
  | "INVALID_CHORD"
  | "INVALID_DURATION"
  | "INVALID_MEASURE"
  | "INVALID_PITCH"
  | "MEASURE_OVERFLOW"
  | "PART_MEASURE_MISMATCH"
  | "UNSUPPORTED_CLEF"
  | "UNSUPPORTED_ELEMENT"
  | "UNSUPPORTED_GRACE_NOTE"
  | "UNSUPPORTED_MICROTONAL_PITCH"
  | "UNSUPPORTED_TIME_SIGNATURE"
  | "UNSUPPORTED_TRANSPOSITION"
  | "UNSUPPORTED_UNPITCHED_NOTE";

export interface ScoreWarning {
  readonly code: ScoreWarningCode;
  readonly message: string;
  readonly sourceRef: Partial<MusicXmlSourceRef> | null;
}

export interface ScorePart {
  readonly id: string;
  readonly sourcePartId: string;
  readonly name: string;
  readonly staffIds: readonly string[];
  readonly measureIds: readonly string[];
}

export interface ScoreStaff {
  readonly id: string;
  readonly partId: string;
  readonly number: number;
  readonly name: string;
  readonly initialClef: ScoreClef | null;
  readonly hand: {
    readonly value: ScoreHand;
    readonly source: ScoreHandSource;
  };
}

export interface MeasureClefChange {
  readonly staffId: string;
  readonly clef: ScoreClef;
}

export interface ScoreMeasure {
  readonly id: string;
  readonly index: number;
  readonly displayNumber: string;
  readonly implicit: boolean;
  readonly duration: MusicalTime;
  readonly durationBeats: number;
  readonly timeSignature: TimeSignature | null;
  readonly keySignature: KeySignature | null;
  readonly clefs: readonly MeasureClefChange[];
  readonly events: readonly ScoreMeasureEvent[];
}

export interface MusicXmlSourceRef {
  readonly partSourceId: string;
  readonly partIndex: number;
  readonly measureIndex: number;
  readonly measureNumber: string;
  /** Zero-based ordinal among every MusicXML note element in the measure. */
  readonly noteOrdinal: number;
  readonly staffNumber: number;
  readonly voice: string;
  readonly xmlId: string | null;
}

interface ScoreEventBase {
  readonly id: string;
  readonly measureId: string;
  readonly measureIndex: number;
  readonly beat: number;
  readonly onset: MusicalTime;
  readonly onsetBeats: number;
  readonly duration: MusicalTime;
  readonly durationBeats: number;
  readonly staffId: string;
  readonly staff: number;
  readonly partId: string;
  readonly voice: string;
  readonly sourceRef: MusicXmlSourceRef;
}

export interface ScoreNote extends ScoreEventBase {
  readonly kind: "note";
  /** Explicit assignment independent of staff/voice (e.g. crossed hands). */
  readonly assignedHand?: "right" | "left";
  readonly midiNumber: number;
  readonly step: ScorePitchStep;
  readonly pitchName: string;
  readonly displayName: string;
  readonly octave: number;
  readonly alter: number;
  readonly accidental: string | null;
  readonly chordId: string | null;
  readonly chordIndex: number | null;
  readonly tie: {
    readonly start: boolean;
    readonly stop: boolean;
  };
}

export interface ScoreRest extends ScoreEventBase {
  readonly kind: "rest";
}

export type ScoreMeasureEvent = ScoreNote | ScoreRest;

export interface Score {
  readonly id: string;
  readonly title: string;
  readonly composer: string | null;
  readonly tempo: TempoMark | null;
  readonly tempoMap: readonly TempoChange[];
  readonly timeSignature: TimeSignature | null;
  readonly keySignature: KeySignature | null;
  readonly parts: readonly ScorePart[];
  readonly staves: readonly ScoreStaff[];
  readonly measures: readonly ScoreMeasure[];
  readonly warnings: readonly ScoreWarning[];
  readonly source: ScoreSource;
}

