import type {
  MidiChannel,
  MidiControlChangeEvent,
  MidiEvent,
  MidiSystemRealtimeType,
  RawMidiPacket,
} from "./events";
import { describeMidiNote } from "./note";
import { createMidiEventTiming } from "./timing";

const STATUS_MASK = 0xf0;
const CHANNEL_MASK = 0x0f;
const DATA_BYTE_MAX = 0x7f;

const CHANNEL_MESSAGE_LENGTHS: Readonly<Record<number, number>> = {
  0x80: 3,
  0x90: 3,
  0xa0: 3,
  0xb0: 3,
  0xc0: 2,
  0xd0: 2,
  0xe0: 3,
};

const CONTROLLER_NAMES: Readonly<Record<number, string>> = {
  1: "Rueda de modulación",
  7: "Volumen del canal",
  10: "Panorámica",
  11: "Control de expresión",
  64: "Pedal de sustain",
  66: "Pedal sostenuto",
  67: "Pedal suave",
  120: "Silenciar todos los sonidos",
  121: "Restablecer todos los controladores",
  123: "Apagar todas las notas",
};

const SYSTEM_REALTIME_TYPES: Readonly<Record<number, MidiSystemRealtimeType>> = {
  0xf8: "timing-clock",
  0xfa: "start",
  0xfb: "continue",
  0xfc: "stop",
  0xfe: "active-sensing",
  0xff: "reset",
};

function isByte(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xff;
}

function isDataByte(value: unknown): value is number {
  return isByte(value) && value <= DATA_BYTE_MAX;
}

function getPacketLength(data: ArrayLike<number>): number | null {
  const { length } = data;
  return Number.isSafeInteger(length) && length >= 0 ? length : null;
}

function readValidatedMessage(data: ArrayLike<number>): readonly number[] | null {
  const length = getPacketLength(data);
  if (length === null || length === 0) {
    return null;
  }

  const status = data[0];
  if (!isByte(status) || status < 0x80) {
    return null;
  }

  const realtimeType = SYSTEM_REALTIME_TYPES[status];
  if (realtimeType !== undefined) {
    return length === 1 ? Object.freeze([status]) : null;
  }

  const messageType = status & STATUS_MASK;
  const expectedLength = CHANNEL_MESSAGE_LENGTHS[messageType];
  if (expectedLength === undefined || length !== expectedLength) {
    return null;
  }

  const result = [status];
  for (let index = 1; index < expectedLength; index += 1) {
    const value = data[index];
    if (!isDataByte(value)) {
      return null;
    }
    result.push(value);
  }

  return Object.freeze(result);
}

function controllerName(controller: number): string | null {
  return CONTROLLER_NAMES[controller] ?? null;
}

function parseMidiMessageUnchecked(
  packet: RawMidiPacket | null | undefined,
): MidiEvent | null {
  if (
    packet === null ||
    packet === undefined ||
    packet.data === null ||
    packet.data === undefined
  ) {
    return null;
  }

  const rawData = readValidatedMessage(packet.data);
  if (rawData === null) {
    return null;
  }

  const status = rawData[0];
  if (status === undefined) {
    return null;
  }

  const timing = createMidiEventTiming(packet.timestamp, packet.observedAt);
  const realtimeType = SYSTEM_REALTIME_TYPES[status];
  if (realtimeType !== undefined) {
    return {
      type: "system-realtime",
      channel: null,
      realtimeType,
      rawData,
      ...timing,
    };
  }

  const messageType = status & STATUS_MASK;
  const channel: MidiChannel = status & CHANNEL_MASK;
  const firstDataByte = rawData[1];

  if (firstDataByte === undefined) {
    return null;
  }

  if (messageType === 0xc0) {
    return {
      type: "program-change",
      channel,
      program: firstDataByte,
      rawData,
      ...timing,
    };
  }

  if (messageType === 0xd0) {
    return {
      type: "channel-pressure",
      channel,
      pressure: firstDataByte,
      rawData,
      ...timing,
    };
  }

  const secondDataByte = rawData[2];
  if (secondDataByte === undefined) {
    return null;
  }

  if (messageType === 0xb0) {
    const event: MidiControlChangeEvent = {
      type: "control-change",
      channel,
      controller: firstDataByte,
      controllerName: controllerName(firstDataByte),
      value: secondDataByte,
      sustainEngaged: firstDataByte === 64 ? secondDataByte >= 64 : null,
      rawData,
      ...timing,
    };
    return event;
  }

  if (messageType === 0xe0) {
    const value14 = (secondDataByte << 7) | firstDataByte;
    const value = value14 - 8192;
    const normalizedValue = value < 0 ? value / 8192 : value / 8191;
    return {
      type: "pitch-bend",
      channel,
      value14,
      value,
      normalizedValue,
      rawData,
      ...timing,
    };
  }

  const note = describeMidiNote(firstDataByte);
  if (note === null) {
    return null;
  }

  const noteProperties = {
    note: note.number,
    noteName: note.name,
    pitchClass: note.pitchClass,
    octave: note.octave,
  } as const;

  if (messageType === 0x80 || (messageType === 0x90 && secondDataByte === 0)) {
    return {
      type: "note-off",
      channel,
      ...noteProperties,
      velocity: secondDataByte,
      rawData,
      ...timing,
    };
  }

  if (messageType === 0x90) {
    return {
      type: "note-on",
      channel,
      ...noteProperties,
      velocity: secondDataByte,
      rawData,
      ...timing,
    };
  }

  if (messageType === 0xa0) {
    return {
      type: "polyphonic-key-pressure",
      channel,
      ...noteProperties,
      pressure: secondDataByte,
      rawData,
      ...timing,
    };
  }

  return null;
}

/**
 * Parses one complete Web MIDI packet into a normalized, DOM-independent event.
 * Malformed, truncated, system-common and SysEx packets are ignored safely.
 * The boundary also rejects unusual `ArrayLike` implementations whose getters
 * throw, so untrusted driver data cannot break the event loop.
 */
export function parseMidiMessage(packet: RawMidiPacket | null | undefined): MidiEvent | null {
  try {
    return parseMidiMessageUnchecked(packet);
  } catch {
    return null;
  }
}
