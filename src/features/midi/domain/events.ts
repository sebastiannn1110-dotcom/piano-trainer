import type { MidiNoteNumber, MidiPitchClass } from "./note";
import type { MidiEventTiming } from "./timing";

/** Zero-based MIDI channel number (0..15). */
export type MidiChannel = number;

export interface RawMidiPacket {
  readonly data: ArrayLike<number>;
  readonly timestamp?: number | null;
  readonly observedAt?: number | null;
}

interface MidiEventBase extends MidiEventTiming {
  readonly channel: MidiChannel | null;
  /** A defensive copy containing exactly one validated MIDI message. */
  readonly rawData: readonly number[];
}

interface MidiChannelEventBase extends MidiEventBase {
  readonly channel: MidiChannel;
}

interface MidiNoteEventBase extends MidiChannelEventBase {
  readonly note: MidiNoteNumber;
  readonly noteName: string;
  readonly pitchClass: MidiPitchClass;
  readonly octave: number;
}

export interface MidiNoteOnEvent extends MidiNoteEventBase {
  readonly type: "note-on";
  readonly velocity: number;
}

export interface MidiNoteOffEvent extends MidiNoteEventBase {
  readonly type: "note-off";
  /** Release velocity. A note-on message with velocity zero reports zero here. */
  readonly velocity: number;
}

export interface MidiPolyphonicKeyPressureEvent extends MidiNoteEventBase {
  readonly type: "polyphonic-key-pressure";
  readonly pressure: number;
}

export interface MidiControlChangeEvent extends MidiChannelEventBase {
  readonly type: "control-change";
  readonly controller: number;
  readonly controllerName: string | null;
  readonly value: number;
  /** Non-null only for CC64 (Damper/Sustain Pedal). */
  readonly sustainEngaged: boolean | null;
}

export interface MidiProgramChangeEvent extends MidiChannelEventBase {
  readonly type: "program-change";
  readonly program: number;
}

export interface MidiChannelPressureEvent extends MidiChannelEventBase {
  readonly type: "channel-pressure";
  readonly pressure: number;
}

export interface MidiPitchBendEvent extends MidiChannelEventBase {
  readonly type: "pitch-bend";
  /** Unsigned 14-bit value (0..16383), with 8192 as the center. */
  readonly value14: number;
  /** Centered value in the MIDI range -8192..8191. */
  readonly value: number;
  /** Normalized value in the range -1..1. */
  readonly normalizedValue: number;
}

export type MidiSystemRealtimeType =
  | "timing-clock"
  | "start"
  | "continue"
  | "stop"
  | "active-sensing"
  | "reset";

export interface MidiSystemRealtimeEvent extends MidiEventBase {
  readonly type: "system-realtime";
  readonly channel: null;
  readonly realtimeType: MidiSystemRealtimeType;
}

export type MidiChannelEvent =
  | MidiNoteOnEvent
  | MidiNoteOffEvent
  | MidiPolyphonicKeyPressureEvent
  | MidiControlChangeEvent
  | MidiProgramChangeEvent
  | MidiChannelPressureEvent
  | MidiPitchBendEvent;

export type MidiEvent = MidiChannelEvent | MidiSystemRealtimeEvent;
