import { logger } from "@/core/logging/logger";
import type { MidiController } from "@/features/midi/application/midi-controller";
import {
  createInitialMidiPerformanceState,
  MIDI_CHANNEL_COUNT,
  reduceMidiPerformanceState,
  type MidiEvent,
  type MidiPerformanceState,
} from "@/features/midi/domain";
import type {
  PianoKeyFeedback,
  PianoKeyVisualState,
} from "@/features/keyboard/domain/key-visual-state";
import {
  isNoteInNpk10Range,
  NPK10_FIRST_MIDI_NOTE,
  NPK10_LAST_MIDI_NOTE,
  NPK10_PIANO_KEYS,
} from "@/features/keyboard/domain/piano-layout";

export type KeyboardPhysicalState = "idle" | "pressed" | "sustained";

/**
 * Immutable view of one key. Channel numbers are one-based for presentation,
 * matching the MIDI diagnostics shown elsewhere in the application.
 */
export interface KeyboardKeySnapshot extends PianoKeyVisualState {
  readonly noteNumber: number;
  readonly noteName: string;
  readonly physical: KeyboardPhysicalState;
  readonly detected: boolean;
  readonly isSounding: boolean;
  readonly pressedChannels: readonly number[];
  readonly sustainedChannels: readonly number[];
  readonly soundingChannels: readonly number[];
}

export interface KeyboardSummarySnapshot {
  readonly connected: boolean;
  readonly inputSource: "midi" | "microphone";
  readonly detectedNotes: readonly number[];
  readonly inputId: string | null;
  readonly expectedNotes: readonly number[];
  readonly correctNotes: readonly number[];
  readonly incorrectNotes: readonly number[];
  readonly pressedNotes: readonly number[];
  readonly sustainedNotes: readonly number[];
  readonly soundingNotes: readonly number[];
  readonly expectedNoteNames: readonly string[];
  readonly correctNoteNames: readonly string[];
  readonly incorrectNoteNames: readonly string[];
  readonly pressedNoteNames: readonly string[];
  readonly sustainedNoteNames: readonly string[];
  readonly soundingNoteNames: readonly string[];
  readonly sustainChannels: readonly number[];
  readonly lastActiveNote: number | null;
  readonly lastActiveNoteName: string | null;
}

export interface VirtualKeyboardFrameScheduler {
  request(callback: () => void): () => void;
}

type StoreListener = () => void;
type MidiControllerSource = Pick<
  MidiController,
  "getPerformanceStateSnapshot" | "getSnapshot" | "subscribe" | "subscribeToEvents"
>;

const KEY_DESCRIPTOR_BY_NOTE = new Map(
  NPK10_PIANO_KEYS.map((key) => [key.midiNote, key] as const),
);

function frozenNumbers(values: number[]): readonly number[] {
  return Object.freeze(values);
}

function frozenStrings(values: string[]): readonly string[] {
  return Object.freeze(values);
}

function createIdleKeySnapshot(noteNumber: number): KeyboardKeySnapshot {
  const descriptor = KEY_DESCRIPTOR_BY_NOTE.get(noteNumber);
  if (descriptor === undefined) {
    throw new RangeError(`MIDI note ${noteNumber} is outside the NPK-10 range`);
  }

  return Object.freeze({
    noteNumber,
    noteName: descriptor.noteName,
    physical: "idle",
    detected: false,
    expected: false,
    feedback: "none",
    isPressed: false,
    isSustained: false,
    isSounding: false,
    pressedChannels: Object.freeze([]),
    sustainedChannels: Object.freeze([]),
    soundingChannels: Object.freeze([]),
  });
}

const SERVER_KEY_SNAPSHOTS = new Map<number, KeyboardKeySnapshot>(
  NPK10_PIANO_KEYS.map((key) => [key.midiNote, createIdleKeySnapshot(key.midiNote)]),
);

const SERVER_SUMMARY_SNAPSHOT: KeyboardSummarySnapshot = Object.freeze({
  connected: false,
  inputSource: "midi",
  detectedNotes: Object.freeze([]),
  inputId: null,
  expectedNotes: Object.freeze([]),
  correctNotes: Object.freeze([]),
  incorrectNotes: Object.freeze([]),
  pressedNotes: Object.freeze([]),
  sustainedNotes: Object.freeze([]),
  soundingNotes: Object.freeze([]),
  expectedNoteNames: Object.freeze([]),
  correctNoteNames: Object.freeze([]),
  incorrectNoteNames: Object.freeze([]),
  pressedNoteNames: Object.freeze([]),
  sustainedNoteNames: Object.freeze([]),
  soundingNoteNames: Object.freeze([]),
  sustainChannels: Object.freeze([]),
  lastActiveNote: null,
  lastActiveNoteName: null,
});

function requireRangeNote(noteNumber: number): number {
  if (!isNoteInNpk10Range(noteNumber)) {
    throw new RangeError(
      `MIDI note ${String(noteNumber)} is outside the NPK-10 range ` +
        `${NPK10_FIRST_MIDI_NOTE}..${NPK10_LAST_MIDI_NOTE}`,
    );
  }
  return noteNumber;
}

function getServerKeySnapshot(noteNumber: number): KeyboardKeySnapshot {
  const note = requireRangeNote(noteNumber);
  const snapshot = SERVER_KEY_SNAPSHOTS.get(note);
  if (snapshot === undefined) {
    throw new RangeError(`Missing virtual key snapshot for MIDI note ${note}`);
  }
  return snapshot;
}

function sameNumbers(left: readonly number[], right: readonly number[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function sameKeySnapshot(
  left: KeyboardKeySnapshot,
  right: KeyboardKeySnapshot,
): boolean {
  return (
    left.detected === right.detected &&
    left.physical === right.physical &&
    left.expected === right.expected &&
    left.feedback === right.feedback &&
    left.isPressed === right.isPressed &&
    left.isSustained === right.isSustained &&
    left.isSounding === right.isSounding &&
    sameNumbers(left.pressedChannels, right.pressedChannels) &&
    sameNumbers(left.sustainedChannels, right.sustainedChannels) &&
    sameNumbers(left.soundingChannels, right.soundingChannels)
  );
}

function sameSummarySnapshot(
  left: KeyboardSummarySnapshot,
  right: KeyboardSummarySnapshot,
): boolean {
  return (
    left.inputSource === right.inputSource &&
    sameNumbers(left.detectedNotes, right.detectedNotes) &&
    left.connected === right.connected &&
    left.inputId === right.inputId &&
    left.lastActiveNote === right.lastActiveNote &&
    left.lastActiveNoteName === right.lastActiveNoteName &&
    sameNumbers(left.expectedNotes, right.expectedNotes) &&
    sameNumbers(left.correctNotes, right.correctNotes) &&
    sameNumbers(left.incorrectNotes, right.incorrectNotes) &&
    sameNumbers(left.pressedNotes, right.pressedNotes) &&
    sameNumbers(left.sustainedNotes, right.sustainedNotes) &&
    sameNumbers(left.soundingNotes, right.soundingNotes) &&
    sameStrings(left.expectedNoteNames, right.expectedNoteNames) &&
    sameStrings(left.correctNoteNames, right.correctNoteNames) &&
    sameStrings(left.incorrectNoteNames, right.incorrectNoteNames) &&
    sameStrings(left.pressedNoteNames, right.pressedNoteNames) &&
    sameStrings(left.sustainedNoteNames, right.sustainedNoteNames) &&
    sameStrings(left.soundingNoteNames, right.soundingNoteNames) &&
    sameNumbers(left.sustainChannels, right.sustainChannels)
  );
}

function createBrowserFrameScheduler(): VirtualKeyboardFrameScheduler {
  return {
    request(callback) {
      if (typeof globalThis.requestAnimationFrame === "function") {
        const id = globalThis.requestAnimationFrame(() => callback());
        return () => globalThis.cancelAnimationFrame(id);
      }

      const id = globalThis.setTimeout(callback, 16);
      return () => globalThis.clearTimeout(id);
    },
  };
}

function collectChangedNotes(
  previous: MidiPerformanceState,
  next: MidiPerformanceState,
): ReadonlySet<number> {
  const candidates = new Set<number>();

  for (let channel = 0; channel < MIDI_CHANNEL_COUNT; channel += 1) {
    const previousChannel = previous.channels[channel];
    const nextChannel = next.channels[channel];
    if (previousChannel === undefined || nextChannel === undefined) {
      continue;
    }

    for (const note of previousChannel.pressedNotes) {
      candidates.add(note);
    }
    for (const note of previousChannel.soundingNotes) {
      candidates.add(note);
    }
    for (const note of nextChannel.pressedNotes) {
      candidates.add(note);
    }
    for (const note of nextChannel.soundingNotes) {
      candidates.add(note);
    }
  }

  const changed = new Set<number>();
  for (const note of candidates) {
    if (!isNoteInNpk10Range(note)) {
      continue;
    }
    for (let channel = 0; channel < MIDI_CHANNEL_COUNT; channel += 1) {
      const previousChannel = previous.channels[channel];
      const nextChannel = next.channels[channel];
      if (
        previousChannel !== undefined &&
        nextChannel !== undefined &&
        (previousChannel.pressedNotes.has(note) !== nextChannel.pressedNotes.has(note) ||
          previousChannel.soundingNotes.has(note) !== nextChannel.soundingNotes.has(note))
      ) {
        changed.add(note);
        break;
      }
    }
  }

  return changed;
}

/**
 * External-store adapter for the 88-key keyboard. MIDI events update its pure
 * performance state synchronously; React-facing snapshots are coalesced to one
 * animation frame and only changed keys notify their own subscribers.
 */
export class VirtualKeyboardStore {
  private inputSource: "midi" | "microphone" = "midi";
  private detectedNotes = new Set<number>();
  private performanceState = createInitialMidiPerformanceState();
  private expectedNotes = new Set<number>();
  private feedbackNotes = new Map<number, PianoKeyFeedback>();
  private readonly keySnapshots = new Map(SERVER_KEY_SNAPSHOTS);
  private summarySnapshot = SERVER_SUMMARY_SNAPSHOT;
  private readonly keyListeners = new Map<number, Set<StoreListener>>();
  private readonly summaryListeners = new Set<StoreListener>();
  private readonly dirtyNotes = new Set<number>();
  private summaryDirty = false;
  private activeInputId: string | null = null;
  private lastActiveNote: number | null = null;
  private cancelPendingFrame: (() => void) | null = null;
  private unsubscribeFromEvents: (() => void) | null = null;
  private unsubscribeFromController: (() => void) | null = null;
  private started = false;

  constructor(
    private readonly controller: MidiControllerSource,
    private readonly frameScheduler: VirtualKeyboardFrameScheduler =
      createBrowserFrameScheduler(),
  ) {}

  readonly subscribeKey = (noteNumber: number, listener: StoreListener): (() => void) => {
    const note = requireRangeNote(noteNumber);
    const listeners = this.keyListeners.get(note) ?? new Set<StoreListener>();
    this.keyListeners.set(note, listeners);
    listeners.add(listener);
    let subscribed = true;

    return () => {
      if (!subscribed) {
        return;
      }
      subscribed = false;
      listeners.delete(listener);
      if (listeners.size === 0) {
        this.keyListeners.delete(note);
      }
    };
  };

  readonly getKeySnapshot = (noteNumber: number): KeyboardKeySnapshot => {
    const note = requireRangeNote(noteNumber);
    return this.keySnapshots.get(note) ?? getServerKeySnapshot(note);
  };

  readonly getServerKeySnapshot = (noteNumber: number): KeyboardKeySnapshot =>
    getServerKeySnapshot(noteNumber);

  readonly subscribeSummary = (listener: StoreListener): (() => void) => {
    this.summaryListeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) {
        return;
      }
      subscribed = false;
      this.summaryListeners.delete(listener);
    };
  };

  readonly getSummarySnapshot = (): KeyboardSummarySnapshot => this.summarySnapshot;

  readonly getServerSummarySnapshot = (): KeyboardSummarySnapshot =>
    SERVER_SUMMARY_SNAPSHOT;

  /**
   * Updates the score-owned expected layer without changing physical MIDI or
   * future evaluation feedback. Only keys entering or leaving the set are
   * marked dirty, and publication shares the store's animation-frame batch.
   */
  setExpectedNotes(noteNumbers: readonly number[]): void {
    const nextExpectedNotes = new Set(
      noteNumbers.filter(isNoteInNpk10Range).sort((left, right) => left - right),
    );

    const changedNotes = new Set<number>();
    for (const note of this.expectedNotes) {
      if (!nextExpectedNotes.has(note)) {
        changedNotes.add(note);
      }
    }
    for (const note of nextExpectedNotes) {
      if (!this.expectedNotes.has(note)) {
        changedNotes.add(note);
      }
    }

    if (changedNotes.size === 0) {
      return;
    }

    this.expectedNotes = nextExpectedNotes;
    for (const note of changedNotes) {
      this.dirtyNotes.add(note);
    }
    this.summaryDirty = true;
    this.schedulePublication();
  }

  /**
   * Replaces only the evaluation layer. Correct wins over neutral and
   * incorrect wins if a caller supplies the same pitch in both lists.
   */
  setEvaluationFeedback(
    correctNoteNumbers: readonly number[],
    incorrectNoteNumbers: readonly number[],
  ): void {
    const nextFeedback = new Map<number, PianoKeyFeedback>();
    for (const note of correctNoteNumbers) {
      if (isNoteInNpk10Range(note)) {
        nextFeedback.set(note, "correct");
      }
    }
    for (const note of incorrectNoteNumbers) {
      if (isNoteInNpk10Range(note)) {
        nextFeedback.set(note, "incorrect");
      }
    }

    const changedNotes = new Set<number>();
    for (const [note, feedback] of this.feedbackNotes) {
      if ((nextFeedback.get(note) ?? "none") !== feedback) {
        changedNotes.add(note);
      }
    }
    for (const [note, feedback] of nextFeedback) {
      if ((this.feedbackNotes.get(note) ?? "none") !== feedback) {
        changedNotes.add(note);
      }
    }
    if (changedNotes.size === 0) {
      return;
    }

    this.feedbackNotes = nextFeedback;
    for (const note of changedNotes) {
      this.dirtyNotes.add(note);
    }
    this.summaryDirty = true;
    this.schedulePublication();
  }

  setInputSource(source: "midi" | "microphone"): void {
    if (source === this.inputSource) return;
    this.inputSource = source;
    this.detectedNotes.clear();
    this.activeInputId = null;
    this.performanceState = createInitialMidiPerformanceState();
    this.lastActiveNote = null;
    if (source === "midi") this.syncControllerLifecycle();
    this.markAllKeysDirty();this.summaryDirty = true;this.schedulePublication();
  }
  /** Acoustic observations are estimates, never physical key/pedal state. */
  setDetectedNotes(notes: readonly number[]): void {
    const next = new Set(this.inputSource === "microphone" ? notes.filter(isNoteInNpk10Range) : []);
    let changed = false;
    for (const note of new Set([...this.detectedNotes,...next])) {
      if (this.detectedNotes.has(note) !== next.has(note)) {this.dirtyNotes.add(note);changed = true;}
    }
    if (!changed) return;
    this.detectedNotes = next;
    this.summaryDirty = true;this.schedulePublication();
  }

  start(): void {
    if (this.started) {
      return;
    }

    this.started = true;
    this.unsubscribeFromController = this.controller.subscribe(
      this.handleControllerSnapshot,
    );
    this.unsubscribeFromEvents = this.controller.subscribeToEvents(this.handleMidiEvent);
    this.syncControllerLifecycle();
  }

  stop(): void {
    if (!this.started) {
      return;
    }

    this.started = false;
    this.unsubscribeFromEvents?.();
    this.unsubscribeFromEvents = null;
    this.unsubscribeFromController?.();
    this.unsubscribeFromController = null;
    this.cancelPendingFrame?.();
    this.cancelPendingFrame = null;
    this.performanceState = createInitialMidiPerformanceState();
    this.detectedNotes.clear();
    this.activeInputId = null;
    this.lastActiveNote = null;
    this.markAllKeysDirty();
    this.summaryDirty = true;
    this.flushPublication();
  }

  private readonly handleControllerSnapshot = (): void => {
    if (this.started) {
      this.syncControllerLifecycle();
    }
  };

  private readonly handleMidiEvent = (event: MidiEvent): void => {
    if (!this.started || this.inputSource !== "midi" || this.activeInputId === null) {
      return;
    }

    const snapshot = this.controller.getSnapshot();
    if (
      snapshot.status !== "connected" ||
      snapshot.activeInput?.id !== this.activeInputId
    ) {
      this.syncControllerLifecycle();
      if (this.activeInputId === null) {
        return;
      }
    }

    const previous = this.performanceState;
    const next = reduceMidiPerformanceState(previous, event);
    const changedNotes = collectChangedNotes(previous, next);
    const nextLastActiveNote =
      event.type === "note-on" && isNoteInNpk10Range(event.note)
        ? event.note
        : event.type === "system-realtime" && event.realtimeType === "reset"
          ? null
          : this.lastActiveNote;

    if (next === previous && nextLastActiveNote === this.lastActiveNote) {
      return;
    }

    this.performanceState = next;
    this.lastActiveNote = nextLastActiveNote;
    for (const note of changedNotes) {
      this.dirtyNotes.add(note);
    }
    this.summaryDirty = true;
    this.schedulePublication();
  };

  private syncControllerLifecycle(): void {
    if (this.inputSource !== "midi") return;
    const snapshot = this.controller.getSnapshot();
    const nextInputId =
      snapshot.status === "connected" ? (snapshot.activeInput?.id ?? null) : null;
    if (nextInputId === this.activeInputId) {
      return;
    }

    this.activeInputId = nextInputId;
    this.performanceState =
      nextInputId === null
        ? createInitialMidiPerformanceState()
        : this.controller.getPerformanceStateSnapshot();
    this.lastActiveNote =
      nextInputId !== null &&
      !snapshot.readingIsHistorical &&
      snapshot.lastNote !== null &&
      isNoteInNpk10Range(snapshot.lastNote.noteNumber)
        ? snapshot.lastNote.noteNumber
        : null;
    this.markAllKeysDirty();
    this.summaryDirty = true;
    this.schedulePublication();
  }

  private markAllKeysDirty(): void {
    for (
      let note = NPK10_FIRST_MIDI_NOTE;
      note <= NPK10_LAST_MIDI_NOTE;
      note += 1
    ) {
      this.dirtyNotes.add(note);
    }
  }

  private schedulePublication(): void {
    if (this.cancelPendingFrame !== null) {
      return;
    }

    let ranSynchronously = false;
    const cancel = this.frameScheduler.request(() => {
      ranSynchronously = true;
      this.cancelPendingFrame = null;
      this.flushPublication();
    });
    this.cancelPendingFrame = ranSynchronously ? null : cancel;
  }

  private flushPublication(): void {
    const dirtyNotes = [...this.dirtyNotes];
    const shouldPublishSummary = this.summaryDirty;
    this.dirtyNotes.clear();
    this.summaryDirty = false;
    const changedNotes: number[] = [];

    for (const note of dirtyNotes) {
      const previous = this.getKeySnapshot(note);
      const next = this.createKeySnapshot(note);
      if (!sameKeySnapshot(previous, next)) {
        this.keySnapshots.set(note, next);
        changedNotes.push(note);
      }
    }

    let summaryChanged = false;
    if (shouldPublishSummary) {
      const nextSummary = this.createSummarySnapshot();
      if (!sameSummarySnapshot(this.summarySnapshot, nextSummary)) {
        this.summarySnapshot = nextSummary;
        summaryChanged = true;
      }
    }

    for (const note of changedNotes) {
      this.notify(this.keyListeners.get(note));
    }
    if (summaryChanged) {
      this.notify(this.summaryListeners);
    }
  }

  private createKeySnapshot(noteNumber: number): KeyboardKeySnapshot {
    const descriptor = KEY_DESCRIPTOR_BY_NOTE.get(noteNumber);
    if (descriptor === undefined) {
      return getServerKeySnapshot(noteNumber);
    }

    const pressedChannels: number[] = [];
    const sustainedChannels: number[] = [];
    const soundingChannels: number[] = [];

    for (let channel = 0; channel < MIDI_CHANNEL_COUNT; channel += 1) {
      const channelState = this.performanceState.channels[channel];
      if (channelState === undefined) {
        continue;
      }
      const displayChannel = channel + 1;
      const pressed = channelState.pressedNotes.has(noteNumber);
      const sounding = channelState.soundingNotes.has(noteNumber);
      if (pressed) {
        pressedChannels.push(displayChannel);
      }
      if (sounding) {
        soundingChannels.push(displayChannel);
        if (!pressed) {
          sustainedChannels.push(displayChannel);
        }
      }
    }

    const isPressed = pressedChannels.length > 0;
    const isSustained = sustainedChannels.length > 0;
    const isSounding = soundingChannels.length > 0;

    return Object.freeze({
      noteNumber,
      noteName: descriptor.noteName,
      physical: isPressed ? "pressed" : isSustained ? "sustained" : "idle",
      detected: this.detectedNotes.has(noteNumber),
      expected: this.expectedNotes.has(noteNumber),
      feedback: this.feedbackNotes.get(noteNumber) ?? "none",
      isPressed,
      isSustained,
      isSounding,
      pressedChannels: frozenNumbers(pressedChannels),
      sustainedChannels: frozenNumbers(sustainedChannels),
      soundingChannels: frozenNumbers(soundingChannels),
    });
  }

  private createSummarySnapshot(): KeyboardSummarySnapshot {
    const expectedNotes: number[] = [];
    const correctNotes: number[] = [];
    const incorrectNotes: number[] = [];
    const pressedNotes: number[] = [];
    const sustainedNotes: number[] = [];
    const soundingNotes: number[] = [];
    const expectedNoteNames: string[] = [];
    const correctNoteNames: string[] = [];
    const incorrectNoteNames: string[] = [];
    const pressedNoteNames: string[] = [];
    const sustainedNoteNames: string[] = [];
    const soundingNoteNames: string[] = [];

    for (const descriptor of NPK10_PIANO_KEYS) {
      const key = this.createKeySnapshot(descriptor.midiNote);
      if (key.expected) {
        expectedNotes.push(key.noteNumber);
        expectedNoteNames.push(key.noteName);
      }
      if (key.feedback === "correct") {
        correctNotes.push(key.noteNumber);
        correctNoteNames.push(key.noteName);
      } else if (key.feedback === "incorrect") {
        incorrectNotes.push(key.noteNumber);
        incorrectNoteNames.push(key.noteName);
      }
      if (key.isPressed) {
        pressedNotes.push(key.noteNumber);
        pressedNoteNames.push(key.noteName);
      }
      if (key.isSustained) {
        sustainedNotes.push(key.noteNumber);
        sustainedNoteNames.push(key.noteName);
      }
      if (key.isSounding) {
        soundingNotes.push(key.noteNumber);
        soundingNoteNames.push(key.noteName);
      }
    }

    const sustainChannels = this.performanceState.channels.flatMap((channel, index) =>
      channel.sustainEngaged ? [index + 1] : [],
    );
    const lastActiveDescriptor =
      this.lastActiveNote === null
        ? null
        : (KEY_DESCRIPTOR_BY_NOTE.get(this.lastActiveNote) ?? null);

    return Object.freeze({
      connected: this.activeInputId !== null,
      inputSource: this.inputSource,
      detectedNotes: frozenNumbers([...this.detectedNotes].sort((a,b)=>a-b)),
      inputId: this.activeInputId,
      expectedNotes: frozenNumbers(expectedNotes),
      correctNotes: frozenNumbers(correctNotes),
      incorrectNotes: frozenNumbers(incorrectNotes),
      pressedNotes: frozenNumbers(pressedNotes),
      sustainedNotes: frozenNumbers(sustainedNotes),
      soundingNotes: frozenNumbers(soundingNotes),
      expectedNoteNames: frozenStrings(expectedNoteNames),
      correctNoteNames: frozenStrings(correctNoteNames),
      incorrectNoteNames: frozenStrings(incorrectNoteNames),
      pressedNoteNames: frozenStrings(pressedNoteNames),
      sustainedNoteNames: frozenStrings(sustainedNoteNames),
      soundingNoteNames: frozenStrings(soundingNoteNames),
      sustainChannels: frozenNumbers(sustainChannels),
      lastActiveNote: this.lastActiveNote,
      lastActiveNoteName: lastActiveDescriptor?.noteName ?? null,
    });
  }

  private notify(listeners: ReadonlySet<StoreListener> | undefined): void {
    if (listeners === undefined) {
      return;
    }
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        logger.error("A virtual keyboard subscriber failed", error);
      }
    }
  }
}
