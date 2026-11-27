import type { MidiEvent } from '@/features/midi/domain';

export type MusicalInputKind = 'midi' | 'microphone';
export interface AcousticAttack {
  readonly id: string;
  /** Stable acoustic onset, shared by voices confirmed in separate frames. */
  readonly observationId?: string;
  readonly midi: number;
  readonly confidence: number;
  readonly capturedAtMs: number;
  readonly observedAtMs: number;
  readonly generation: number;
}
export interface MusicalInputSnapshot {
  readonly kind: MusicalInputKind;
  readonly ready: boolean;
  readonly generation: number;
  readonly capabilities: {readonly physicalRelease: boolean; readonly velocity: boolean; readonly pedal: boolean; readonly timing: boolean};
}
export type MusicalInputEvent =
  | {readonly source: 'midi'; readonly generation: number; readonly event: MidiEvent}
  | {readonly source: 'microphone'; readonly generation: number; readonly sequence: number; readonly attacks: readonly AcousticAttack[]};
export interface MusicalInputSource {
  getSnapshot(): MusicalInputSnapshot;
  subscribe(listener: () => void): () => void;
  subscribeToEvents(listener: (event: MusicalInputEvent) => void): () => void;
}
export const MIDI_CAPABILITIES = Object.freeze({physicalRelease:true,velocity:true,pedal:true,timing:true});
export const MICROPHONE_CAPABILITIES = Object.freeze({physicalRelease:false,velocity:false,pedal:false,timing:false});
export const MIN_ACOUSTIC_CONFIDENCE = 0.76;
