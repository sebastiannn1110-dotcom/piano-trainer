import type { MidiEvent } from "@/features/midi/domain/events";
import {
  classifyDuration,
  type RhythmDurationResult,
} from "./rhythm-evaluation";
import {
  resolveRhythmPolicy,
  type RhythmEvaluationPolicy,
  type RhythmPresetId,
} from "./rhythm-policy";

export interface DurationAttackContext {
  /** Prefer the id returned by RhythmEvaluator.evaluateAttack. */
  readonly attackId?: string;
  readonly expectedEventId?: string | null;
  readonly scoreNoteId?: string | null;
  readonly expectedDurationMs?: number | null;
}

export type DurationEndReason =
  | "note-off"
  | "sustain-release"
  | "reattack"
  | "all-sound-off"
  | "all-notes-off";

export interface DurationMeasurement {
  readonly attackId: string;
  readonly expectedEventId: string | null;
  readonly scoreNoteId: string | null;
  readonly midiNumber: number;
  readonly channel: number;
  readonly startedAtMs: number;
  readonly keyReleasedAtMs: number | null;
  readonly soundingEndedAtMs: number;
  readonly physicalKeyDurationMs: number | null;
  readonly effectiveSoundingDurationMs: number;
  readonly expectedDurationMs: number | null;
  /** Uses effectiveSoundingDurationMs, not merely physical key duration. */
  readonly durationResult: RhythmDurationResult | null;
  readonly usedSustain: boolean;
  readonly endReason: DurationEndReason;
}

export type DurationAbortReason = "reset" | "disconnect";

export interface DurationAbortedAttack {
  readonly attackId: string;
  readonly midiNumber: number;
  readonly channel: number;
  readonly reason: DurationAbortReason;
}

interface ActiveDuration {
  readonly sequence: number;
  readonly attackId: string;
  readonly expectedEventId: string | null;
  readonly scoreNoteId: string | null;
  readonly expectedDurationMs: number | null;
  readonly midiNumber: number;
  readonly channel: number;
  readonly startedAtMs: number;
  keyReleasedAtMs: number | null;
  usedSustain: boolean;
}

function noteKey(channel: number, midiNumber: number): string {
  return `${String(channel)}:${String(midiNumber)}`;
}

function requireMusicalTimestamp(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError("Musical timestamp must be a finite non-negative number");
  }
  return value;
}

function validateExpectedDuration(value: number | null): number | null {
  if (value !== null && (!Number.isFinite(value) || value <= 0)) {
    throw new RangeError("Expected duration must be finite and greater than zero");
  }
  return value;
}

/**
 * Measures physical and effective sounding durations from normalized MIDI.
 * Every timestamp is active musical time supplied by PracticeClock. Therefore
 * paused wall time is excluded by construction and this class owns no timer.
 */
export class DurationTracker {
  private readonly active = new Map<string, ActiveDuration>();
  private readonly sustainedChannels = new Set<number>();
  private policy: RhythmEvaluationPolicy;
  private sequence = 0;

  constructor(
    policy: RhythmPresetId | RhythmEvaluationPolicy = "normal",
  ) {
    this.policy = resolveRhythmPolicy(policy);
  }

  getActiveCount(): number {
    return this.active.size;
  }

  /** Updates future classifications without discarding pedal state. */
  setPolicy(policy: RhythmPresetId | RhythmEvaluationPolicy): void {
    if (this.active.size > 0) {
      throw new Error("Cannot change duration policy while notes are active");
    }
    this.policy = resolveRhythmPolicy(policy);
  }

  /** Seeds pedal state captured by MIDI before Rhythm mode starts. */
  setSustainState(channel: number, engaged: boolean): void {
    if (!Number.isInteger(channel) || channel < 0 || channel > 15) {
      throw new RangeError(`Invalid MIDI channel: ${String(channel)}`);
    }
    if (engaged) {
      this.sustainedChannels.add(channel);
    } else {
      this.sustainedChannels.delete(channel);
    }
  }

  handleMidiEvent(
    event: MidiEvent,
    musicalTimeMs: number,
    noteOnContext?: DurationAttackContext,
  ): readonly DurationMeasurement[] {
    const at = requireMusicalTimestamp(musicalTimeMs);

    if (event.type === "system-realtime") {
      if (event.realtimeType === "reset") {
        this.reset();
      }
      return Object.freeze([]);
    }

    if (event.type === "note-on") {
      if (event.velocity <= 0) {
        return this.releaseNote(event.channel, event.note, at);
      }
      return this.startNote(
        event.channel,
        event.note,
        at,
        noteOnContext,
      );
    }

    if (event.type === "note-off") {
      return this.releaseNote(event.channel, event.note, at);
    }

    if (event.type !== "control-change") {
      return Object.freeze([]);
    }

    if (event.controller === 64) {
      return this.changeSustain(event.channel, event.value >= 64, at);
    }
    if (event.controller === 120) {
      return this.finishChannel(event.channel, at, "all-sound-off", false);
    }
    if (event.controller === 121) {
      return this.changeSustain(event.channel, false, at);
    }
    if (event.controller === 123) {
      return this.releaseChannel(event.channel, at);
    }
    return Object.freeze([]);
  }

  reset(reason: DurationAbortReason = "reset"): readonly DurationAbortedAttack[] {
    const aborted = [...this.active.values()]
      .sort((left, right) => left.sequence - right.sequence)
      .map((state) =>
        Object.freeze({
          attackId: state.attackId,
          midiNumber: state.midiNumber,
          channel: state.channel,
          reason,
        }),
      );
    this.active.clear();
    this.sustainedChannels.clear();
    return Object.freeze(aborted);
  }

  disconnect(): readonly DurationAbortedAttack[] {
    return this.reset("disconnect");
  }

  private startNote(
    channel: number,
    midiNumber: number,
    at: number,
    context: DurationAttackContext | undefined,
  ): readonly DurationMeasurement[] {
    const key = noteKey(channel, midiNumber);
    const previous = this.active.get(key);
    if (previous !== undefined && previous.keyReleasedAtMs === null) {
      // A duplicate Note On while the physical key is still down does not open
      // a second voice or corrupt the original duration measurement.
      return Object.freeze([]);
    }

    const completed =
      previous === undefined
        ? []
        : [this.finish(previous, at, "reattack")];
    const expectedDurationMs = validateExpectedDuration(
      context?.expectedDurationMs ?? null,
    );
    this.sequence += 1;
    this.active.set(key, {
      sequence: this.sequence,
      attackId: context?.attackId ?? `duration/attack/${String(this.sequence)}`,
      expectedEventId: context?.expectedEventId ?? null,
      scoreNoteId: context?.scoreNoteId ?? null,
      expectedDurationMs,
      midiNumber,
      channel,
      startedAtMs: at,
      keyReleasedAtMs: null,
      usedSustain: false,
    });
    return Object.freeze(completed);
  }

  private releaseNote(
    channel: number,
    midiNumber: number,
    at: number,
  ): readonly DurationMeasurement[] {
    const key = noteKey(channel, midiNumber);
    const state = this.active.get(key);
    if (state === undefined || state.keyReleasedAtMs !== null) {
      return Object.freeze([]);
    }
    state.keyReleasedAtMs = Math.max(state.startedAtMs, at);
    if (this.sustainedChannels.has(channel)) {
      state.usedSustain = true;
      return Object.freeze([]);
    }
    return Object.freeze([this.finish(state, at, "note-off")]);
  }

  private changeSustain(
    channel: number,
    engaged: boolean,
    at: number,
  ): readonly DurationMeasurement[] {
    const wasEngaged = this.sustainedChannels.has(channel);
    if (engaged) {
      this.sustainedChannels.add(channel);
      return Object.freeze([]);
    }
    this.sustainedChannels.delete(channel);
    if (!wasEngaged) {
      return Object.freeze([]);
    }

    const released = [...this.active.values()]
      .filter(
        (state) =>
          state.channel === channel && state.keyReleasedAtMs !== null,
      )
      .sort((left, right) => left.sequence - right.sequence);
    return Object.freeze(
      released.map((state) => this.finish(state, at, "sustain-release")),
    );
  }

  private releaseChannel(
    channel: number,
    at: number,
  ): readonly DurationMeasurement[] {
    const states = [...this.active.values()]
      .filter((state) => state.channel === channel)
      .sort((left, right) => left.sequence - right.sequence);
    for (const state of states) {
      if (state.keyReleasedAtMs === null) {
        state.keyReleasedAtMs = Math.max(state.startedAtMs, at);
      }
      if (this.sustainedChannels.has(channel)) {
        state.usedSustain = true;
      }
    }
    if (this.sustainedChannels.has(channel)) {
      return Object.freeze([]);
    }
    return Object.freeze(
      states.map((state) => this.finish(state, at, "all-notes-off")),
    );
  }

  private finishChannel(
    channel: number,
    at: number,
    reason: DurationEndReason,
    releasePhysicalKeys: boolean,
  ): readonly DurationMeasurement[] {
    const states = [...this.active.values()]
      .filter((state) => state.channel === channel)
      .sort((left, right) => left.sequence - right.sequence);
    if (releasePhysicalKeys) {
      for (const state of states) {
        state.keyReleasedAtMs ??= Math.max(state.startedAtMs, at);
      }
    }
    return Object.freeze(
      states.map((state) => this.finish(state, at, reason)),
    );
  }

  private finish(
    state: ActiveDuration,
    at: number,
    endReason: DurationEndReason,
  ): DurationMeasurement {
    const soundingEndedAtMs = Math.max(
      state.startedAtMs,
      state.keyReleasedAtMs ?? state.startedAtMs,
      at,
    );
    const effectiveSoundingDurationMs = soundingEndedAtMs - state.startedAtMs;
    const keyReleasedAtMs = state.keyReleasedAtMs;
    const physicalKeyDurationMs =
      keyReleasedAtMs === null ? null : keyReleasedAtMs - state.startedAtMs;
    this.active.delete(noteKey(state.channel, state.midiNumber));
    return Object.freeze({
      attackId: state.attackId,
      expectedEventId: state.expectedEventId,
      scoreNoteId: state.scoreNoteId,
      midiNumber: state.midiNumber,
      channel: state.channel,
      startedAtMs: state.startedAtMs,
      keyReleasedAtMs,
      soundingEndedAtMs,
      physicalKeyDurationMs,
      effectiveSoundingDurationMs,
      expectedDurationMs: state.expectedDurationMs,
      durationResult:
        state.expectedDurationMs === null
          ? null
          : classifyDuration(
              state.expectedDurationMs,
              effectiveSoundingDurationMs,
              this.policy.duration,
            ),
      usedSustain: state.usedSustain,
      endReason,
    });
  }
}
