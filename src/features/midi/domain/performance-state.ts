import type { MidiChannel, MidiEvent } from "./events";
import type { MidiNoteNumber } from "./note";

export const MIDI_CHANNEL_COUNT = 16;

export interface MidiChannelPerformanceState {
  readonly sustainEngaged: boolean;
  /** Keys currently held down by the performer. */
  readonly pressedNotes: ReadonlySet<MidiNoteNumber>;
  /** Notes currently sounding, including notes held only by sustain. */
  readonly soundingNotes: ReadonlySet<MidiNoteNumber>;
}

export interface MidiPerformanceState {
  /** Zero-based MIDI channels (indices 0..15 correspond to channels 1..16). */
  readonly channels: readonly MidiChannelPerformanceState[];
}

function createChannelState(): MidiChannelPerformanceState {
  return {
    sustainEngaged: false,
    pressedNotes: new Set<MidiNoteNumber>(),
    soundingNotes: new Set<MidiNoteNumber>(),
  };
}

export function createInitialMidiPerformanceState(): MidiPerformanceState {
  return {
    channels: Array.from({ length: MIDI_CHANNEL_COUNT }, createChannelState),
  };
}

export function getMidiChannelState(
  state: MidiPerformanceState,
  channel: MidiChannel,
): MidiChannelPerformanceState | null {
  if (!Number.isInteger(channel) || channel < 0 || channel >= MIDI_CHANNEL_COUNT) {
    return null;
  }
  return state.channels[channel] ?? null;
}

function replaceChannel(
  state: MidiPerformanceState,
  channel: MidiChannel,
  nextChannelState: MidiChannelPerformanceState,
): MidiPerformanceState {
  const channels = [...state.channels];
  channels[channel] = nextChannelState;
  return { channels };
}

function withoutNote(
  notes: ReadonlySet<MidiNoteNumber>,
  note: MidiNoteNumber,
): ReadonlySet<MidiNoteNumber> {
  if (!notes.has(note)) {
    return notes;
  }
  const next = new Set(notes);
  next.delete(note);
  return next;
}

function withNote(
  notes: ReadonlySet<MidiNoteNumber>,
  note: MidiNoteNumber,
): ReadonlySet<MidiNoteNumber> {
  if (notes.has(note)) {
    return notes;
  }
  return new Set(notes).add(note);
}

function intersectNotes(
  left: ReadonlySet<MidiNoteNumber>,
  right: ReadonlySet<MidiNoteNumber>,
): ReadonlySet<MidiNoteNumber> {
  return new Set([...left].filter((note) => right.has(note)));
}

/**
 * Reduces normalized events into the physical/sounding state for every channel.
 * It implements Damper Pedal (CC64), All Sound Off (CC120), Reset All
 * Controllers (CC121), All Notes Off (CC123), and System Reset (0xFF).
 */
export function reduceMidiPerformanceState(
  state: MidiPerformanceState,
  event: MidiEvent,
): MidiPerformanceState {
  if (event.type === "system-realtime" && event.realtimeType === "reset") {
    const alreadyReset = state.channels.every(
      (channel) =>
        !channel.sustainEngaged &&
        channel.pressedNotes.size === 0 &&
        channel.soundingNotes.size === 0,
    );
    return alreadyReset ? state : createInitialMidiPerformanceState();
  }

  if (event.channel === null) {
    return state;
  }

  const current = getMidiChannelState(state, event.channel);
  if (current === null) {
    return state;
  }

  if (event.type === "note-on") {
    const pressedNotes = withNote(current.pressedNotes, event.note);
    const soundingNotes = withNote(current.soundingNotes, event.note);
    if (pressedNotes === current.pressedNotes && soundingNotes === current.soundingNotes) {
      return state;
    }
    return replaceChannel(state, event.channel, {
      ...current,
      pressedNotes,
      soundingNotes,
    });
  }

  if (event.type === "note-off") {
    const pressedNotes = withoutNote(current.pressedNotes, event.note);
    const soundingNotes = current.sustainEngaged
      ? current.soundingNotes
      : withoutNote(current.soundingNotes, event.note);
    if (pressedNotes === current.pressedNotes && soundingNotes === current.soundingNotes) {
      return state;
    }
    return replaceChannel(state, event.channel, {
      ...current,
      pressedNotes,
      soundingNotes,
    });
  }

  if (event.type !== "control-change") {
    return state;
  }

  if (event.controller === 64) {
    const sustainEngaged = event.value >= 64;
    const soundingNotes = sustainEngaged
      ? current.soundingNotes
      : intersectNotes(current.soundingNotes, current.pressedNotes);
    if (
      sustainEngaged === current.sustainEngaged &&
      (sustainEngaged || soundingNotes.size === current.soundingNotes.size)
    ) {
      return state;
    }
    return replaceChannel(state, event.channel, {
      ...current,
      sustainEngaged,
      soundingNotes,
    });
  }

  if (event.controller === 120) {
    if (current.soundingNotes.size === 0) {
      return state;
    }
    return replaceChannel(state, event.channel, {
      ...current,
      soundingNotes: new Set<MidiNoteNumber>(),
    });
  }

  if (event.controller === 121) {
    const soundingNotes = intersectNotes(current.soundingNotes, current.pressedNotes);
    if (!current.sustainEngaged && soundingNotes.size === current.soundingNotes.size) {
      return state;
    }
    return replaceChannel(state, event.channel, {
      ...current,
      sustainEngaged: false,
      soundingNotes,
    });
  }

  if (event.controller === 123) {
    if (
      current.pressedNotes.size === 0 &&
      (current.sustainEngaged || current.soundingNotes.size === 0)
    ) {
      return state;
    }
    return replaceChannel(state, event.channel, {
      ...current,
      pressedNotes: new Set<MidiNoteNumber>(),
      soundingNotes: current.sustainEngaged
        ? current.soundingNotes
        : new Set<MidiNoteNumber>(),
    });
  }

  return state;
}
