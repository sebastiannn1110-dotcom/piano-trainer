import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemorySettingsRepository } from "@/core/storage/settings-repository";
import { MidiController } from "@/features/midi/application/midi-controller";
import {
  FakeMidiAccessHandle,
  FakeMidiGateway,
  FakeMidiInputHandle,
} from "@/features/midi/infrastructure";
import type {
  Metronome,
  MetronomeTick,
} from "@/features/practice/infrastructure/web-audio-metronome";
import {
  DEFAULT_SCORE_PREFERENCES,
  MemoryScorePreferencesRepository,
} from "@/features/score/application/score-preferences";
import { ScoreSession } from "@/features/score/application/score-session";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import type { PracticePreferences } from "./practice-preferences";
import {
  RhythmPracticeController,
  type RhythmWakeScheduler,
} from "./rhythm-practice-controller";

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), "public", "scores", name), "utf8");
}

class ManualTime implements RhythmWakeScheduler {
  value = 0;
  private sequence = 0;
  private tasks: Array<{
    readonly id: number;
    readonly deadline: number;
    readonly callback: () => void;
    cancelled: boolean;
  }> = [];

  readonly now = (): number => this.value;

  schedule(callback: () => void, delayMs: number): () => void {
    const task = {
      id: ++this.sequence,
      deadline: this.value + delayMs,
      callback,
      cancelled: false,
    };
    this.tasks.push(task);
    return () => {
      task.cancelled = true;
    };
  }

  pending(): number {
    return this.tasks.filter((task) => !task.cancelled).length;
  }

  advance(milliseconds: number): void {
    const target = this.value + milliseconds;
    while (true) {
      const next = this.tasks
        .filter((task) => !task.cancelled && task.deadline <= target)
        .sort(
          (left, right) =>
            left.deadline - right.deadline || left.id - right.id,
        )[0];
      if (next === undefined) {
        break;
      }
      next.cancelled = true;
      this.value = next.deadline;
      next.callback();
    }
    this.value = target;
  }

  /** Simulates one throttled wake after the monotonic source jumped ahead. */
  jump(milliseconds: number): void {
    this.value += milliseconds;
    const next = this.tasks
      .filter((task) => !task.cancelled && task.deadline <= this.value)
      .sort(
        (left, right) =>
          left.deadline - right.deadline || left.id - right.id,
      )[0];
    if (next !== undefined) {
      next.cancelled = true;
      next.callback();
    }
  }
}

class FakeMetronome implements Metronome {
  prepareCount = 0;
  silenceCount = 0;
  ready = false;
  readonly ticks: MetronomeTick[] = [];

  async prepareFromUserGesture(): Promise<boolean> {
    this.prepareCount += 1;
    this.ready = true;
    return true;
  }

  scheduleTick(tick: MetronomeTick): boolean {
    if (!this.ready) return false;
    this.ticks.push(tick);
    return true;
  }

  silence(): void {
    this.silenceCount += 1;
  }

  async dispose(): Promise<void> {
    this.ready = false;
  }
}

class DeferredMetronome extends FakeMetronome {
  private deferred = true;
  private readonly resolvers: Array<(ready: boolean) => void> = [];

  override prepareFromUserGesture(): Promise<boolean> {
    this.prepareCount += 1;
    if (!this.deferred) {
      this.ready = true;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      this.resolvers.push(resolve);
    });
  }

  resolvePreparation(): void {
    this.deferred = false;
    this.ready = true;
    for (const resolve of this.resolvers.splice(0)) {
      resolve(true);
    }
  }
}

const RHYTHM_PREFERENCES: PracticePreferences = Object.freeze({
  mode: "rhythm",
  speedPercent: 100,
  metronomeEnabled: true,
  metronomeVolume: 0.65,
  countInEnabled: true,
  timingPreset: "normal",
});

const UNISON_SCORE = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1"><measure number="1">
    <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
    <note id="right-c4"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note>
    <backup><duration>4</duration></backup>
    <note id="left-c4"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>2</voice></note>
  </measure></part>
</score-partwise>`;

const FINAL_EIGHTH_SCORE = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1"><measure number="1">
    <attributes><divisions>2</divisions><time><beats>1</beats><beat-type>8</beat-type></time></attributes>
    <direction><sound tempo="120"/></direction>
    <note id="final-c4"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type></note>
  </measure></part>
</score-partwise>`;

const FINAL_QUARTER_SCORE = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1"><measure number="1">
    <attributes><divisions>1</divisions><time><beats>1</beats><beat-type>4</beat-type></time></attributes>
    <direction><sound tempo="60"/></direction>
    <note id="final-c4"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
  </measure></part>
</score-partwise>`;

interface Harness {
  readonly time: ManualTime;
  readonly metronome: FakeMetronome;
  readonly input: FakeMidiInputHandle;
  readonly access: FakeMidiAccessHandle;
  readonly midi: MidiController;
  readonly score: ScoreSession;
  readonly rhythm: RhythmPracticeController;
  emit(data: readonly number[]): void;
  stop(): Promise<void>;
}

interface HarnessOptions {
  readonly scoreXml?: string;
  readonly metronome?: FakeMetronome;
}

async function createHarness(
  preferences: PracticePreferences = RHYTHM_PREFERENCES,
  options: HarnessOptions = {},
): Promise<Harness> {
  const time = new ManualTime();
  const metronome = options.metronome ?? new FakeMetronome();
  const input = new FakeMidiInputHandle({
    id: "rhythm-digital-piano",
    name: "Digital Piano",
    manufacturer: "DREAM S.A.S.",
  });
  const access = new FakeMidiAccessHandle([input]);
  const midi = new MidiController(
    new FakeMidiGateway({
      access,
      permission: { state: "granted", querySupported: true },
    }),
    new MemorySettingsRepository(),
    { now: time.now },
    {
      request(callback) {
        callback(time.now());
        return () => undefined;
      },
    },
  );
  const score = new ScoreSession({
    preferences: new MemoryScorePreferencesRepository({
      ...DEFAULT_SCORE_PREFERENCES,
    }),
    parse: (xml, sourceName) => parseMusicXml(xml, { sourceName }),
    readFile: async (file) => file.text(),
    loadBuiltIn: async () =>
      options.scoreXml ?? fixture("do-re-mi.musicxml"),
  });
  await midi.initialize();
  await score.start();
  await score.loadBuiltIn("do-re-mi");
  const rhythm = new RhythmPracticeController({
    midiController: midi,
    scoreSession: score,
    preferences,
    metronome,
    timeSource: { now: time.now },
    scheduler: time,
  });
  rhythm.start();
  rhythm.setRendererReady(true);
  return {
    time,
    metronome,
    input,
    access,
    midi,
    score,
    rhythm,
    emit(data) {
      access.emit(input.id, data, time.now());
    },
    async stop() {
      rhythm.stop();
      score.stop();
      await midi.stop();
    },
  };
}

const harnesses: Harness[] = [];

async function harness(
  preferences?: PracticePreferences,
  options?: HarnessOptions,
): Promise<Harness> {
  const created = await createHarness(preferences, options);
  harnesses.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map((current) => current.stop()));
});

describe("RhythmPracticeController", () => {
  it.each([
    { status: "count-in", elapsedMs: 1_000 },
    { status: "running", elapsedMs: 3_500 },
  ])(
    "silences the metronome when microphone input replaces MIDI during $status",
    async ({ status, elapsedMs }) => {
      const current = await harness();
      await current.rhythm.startExercise();
      current.time.advance(elapsedMs);
      expect(current.rhythm.getSnapshot().status).toBe(status);
      expect(current.metronome.ticks.length).toBeGreaterThan(0);
      expect(current.time.pending()).toBe(1);
      const ticksBeforeSwitch = [...current.metronome.ticks];
      const silenceCountBeforeSwitch = current.metronome.silenceCount;

      current.rhythm.setMidiInputEnabled(false);
      const paused = current.rhythm.getSnapshot();
      const position = current.score.getSnapshot().position;
      expect(paused.status).toBe("paused");
      expect(current.metronome.silenceCount).toBeGreaterThan(silenceCountBeforeSwitch);
      expect(current.time.pending()).toBe(0);

      current.emit([0x90, 60, 90]);
      current.time.advance(5_000);
      expect(current.metronome.ticks).toEqual(ticksBeforeSwitch);
      expect(current.rhythm.getSnapshot().evaluations).toEqual(paused.evaluations);
      expect(current.score.getSnapshot().position).toEqual(position);
      expect(current.midi.getSnapshot().activeInput?.connection).toBe("open");

      // Selecting MIDI again must not restart the transport or audible ticks.
      current.rhythm.setMidiInputEnabled(true);
      current.time.advance(5_000);
      expect(current.time.pending()).toBe(0);
      expect(current.metronome.ticks).toEqual(ticksBeforeSwitch);
      expect(current.rhythm.getSnapshot().status).toBe("paused");
      expect(current.rhythm.getSnapshot().evaluations).toEqual(paused.evaluations);
      expect(current.score.getSnapshot().position).toEqual(position);
    },
  );

  it("runs count-in, metronome, cursor and misses from one monotonic wake", async () => {
    const current = await harness();
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "idle",
      originalBpm: 80,
      effectiveBpm: 80,
      canStart: true,
    });

    await expect(current.rhythm.startExercise()).resolves.toBe(true);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "count-in",
      countInRemaining: 4,
      metronomeTickCount: 1,
    });
    expect(current.metronome.prepareCount).toBe(1);
    expect(current.metronome.ticks[0]).toMatchObject({
      accented: true,
      deadlineMs: 0,
    });
    expect(current.time.pending()).toBe(1);

    current.time.advance(750);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "count-in",
      countInRemaining: 3,
      metronomeBeat: 2,
    });

    // One late callback crosses the rest of count-in plus C and D deadlines.
    current.time.jump(3_351);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "running",
      scoreElapsedMs: 1_101,
      currentExpectedEventId: expect.stringContaining("expected"),
      counters: { missedNotes: 2 },
    });
    expect(current.score.getSnapshot().position?.eventIndex).toBe(1);
    expect(current.time.pending()).toBe(1);

    current.time.advance(50);
    expect(current.rhythm.getSnapshot().counters.missedNotes).toBe(2);
    expect(current.time.pending()).toBe(1);
  });

  it("separates pitch, timing and sustain-aware duration while pause freezes time", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    await current.rhythm.startExercise();

    // A real pianist can put the pedal down before the attack. The controller
    // must preserve that CC64 state even though no duration is active yet.
    current.emit([0xb0, 64, 127]);
    current.emit([0x90, 60, 88]);
    current.time.advance(100);
    current.emit([0x80, 60, 0]);
    expect(current.rhythm.getSnapshot().durations).toHaveLength(0);

    current.time.advance(650);
    current.emit([0xb0, 64, 0]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: {
        correctPitch: 1,
        onTime: 1,
        durationOk: 1,
      },
      durations: [
        {
          physicalKeyDurationMs: 100,
          effectiveSoundingDurationMs: 750,
          durationResult: "ok",
          usedSustain: true,
        },
      ],
    });

    current.time.advance(250);
    current.emit([0x90, 62, 76]);
    current.time.advance(100);
    current.emit([0x80, 62, 0]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: {
        correctPitch: 2,
        late: 1,
        durationShort: 1,
      },
    });

    current.rhythm.pause();
    const paused = current.rhythm.getSnapshot();
    current.time.advance(5_000);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "paused",
      scoreElapsedMs: paused.scoreElapsedMs,
      counters: { missedNotes: 0 },
    });

    current.rhythm.resume();
    current.time.advance(400);
    current.emit([0x90, 65, 70]);
    current.emit([0x80, 65, 0]);
    expect(current.rhythm.getSnapshot().counters.incorrectPitch).toBe(1);
    current.time.advance(400);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: { missedNotes: 1, incorrectPitch: 1 },
      lastFeedback: { kind: "missed" },
    });
  });

  it("treats velocity-zero Note On as release so a rapid reattack is evaluated", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    await current.rhythm.startExercise();

    current.emit([0x90, 62, 70]);
    current.emit([0x90, 62, 0]);
    current.emit([0x90, 62, 71]);

    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: { incorrectPitch: 2 },
      evaluations: [
        { type: "attack", midiNumber: 62, velocity: 70 },
        { type: "attack", midiNumber: 62, velocity: 71 },
      ],
    });
  });

  it("aborts a pending duration on MIDI reset without scoring a false release", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    await current.rhythm.startExercise();
    current.emit([0x90, 60, 84]);
    expect(current.rhythm.getSnapshot().counters.durationPending).toBe(1);

    current.emit([0xff]);

    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: { durationPending: 0 },
      durations: [],
      performanceEvents: [{ durationResult: "not-evaluated" }],
    });
  });

  it("auto-pauses exactly once on disconnect and resumes after reconnection", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    await current.rhythm.startExercise();
    current.time.advance(100);
    current.emit([0x90, 60, 82]);
    expect(current.rhythm.getSnapshot().counters.durationPending).toBe(1);

    current.access.disconnectInput(current.input.id);
    await vi.waitFor(() => {
      expect(current.rhythm.getSnapshot()).toMatchObject({
        status: "paused",
        midiConnected: false,
        autoPausedByDisconnect: true,
        counters: { durationPending: 0 },
        performanceEvents: [{ durationResult: "not-evaluated" }],
      });
    });
    const pausedAt = current.rhythm.getSnapshot().scoreElapsedMs;
    current.time.advance(5_000);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      scoreElapsedMs: pausedAt,
      counters: { missedNotes: 0 },
    });

    current.access.connectInput(current.input);
    await vi.waitFor(() => {
      expect(current.rhythm.getSnapshot().midiConnected).toBe(true);
    });
    expect(current.rhythm.getSnapshot().status).toBe("paused");
    current.rhythm.resume();
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "running",
      autoPausedByDisconnect: false,
    });
  });

  it("applies persisted speed and stays restartable without duplicate wakes", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      speedPercent: 50,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    expect(current.rhythm.getSnapshot()).toMatchObject({
      originalBpm: 80,
      effectiveBpm: 40,
    });
    await current.rhythm.startExercise();
    expect(current.time.pending()).toBe(1);
    current.rhythm.stopExercise();
    expect(current.time.pending()).toBe(0);
    await current.rhythm.startExercise();
    expect(current.time.pending()).toBe(1);
    current.time.advance(100);
    expect(current.rhythm.getSnapshot().metronomeTickCount).toBe(1);
  });

  it("changes speed while paused without moving the playhead or reopening resolved notes", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    await current.rhythm.startExercise();
    current.emit([0x90, 60, 90]);
    current.emit([0x80, 60, 0]);
    current.time.advance(750);
    current.rhythm.pause();
    const before = current.rhythm.getSnapshot();

    current.rhythm.setPreferences({
      ...before.preferences,
      speedPercent: 50,
    });
    const retimed = current.rhythm.getSnapshot();
    expect(retimed).toMatchObject({
      status: "paused",
      effectiveBpm: 40,
      counters: { correctPitch: 1, missedNotes: 0 },
    });
    expect(retimed.scoreBeat).toBeCloseTo(before.scoreBeat, 6);

    current.rhythm.resume();
    current.emit([0x90, 62, 90]);
    current.emit([0x80, 62, 0]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: { correctPitch: 2, missedNotes: 0, onTime: 2 },
      performanceEvents: [
        { rhythmEvaluationId: "rhythm/attack/1" },
        { rhythmEvaluationId: "rhythm/attack/2" },
      ],
    });
  });

  it("treats two notated unison heads as one physical rhythm target", async () => {
    const current = await harness(
      {
        ...RHYTHM_PREFERENCES,
        metronomeEnabled: false,
        countInEnabled: false,
      },
      { scoreXml: UNISON_SCORE },
    );
    const unisonEvent = current.score.getSnapshot().expectedEvent;
    expect(unisonEvent?.midiNumbers).toEqual([60]);
    expect(unisonEvent?.noteIds.map((id) => id.split("/").at(-1))).toEqual([
      "left-c4",
      "right-c4",
    ]);

    await current.rhythm.startExercise();
    current.emit([0x90, 60, 90]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: {
        expectedNotes: 1,
        correctPitch: 1,
        missedNotes: 0,
      },
      evaluations: [
        {
          scoreNoteIds: unisonEvent?.noteIds,
          pitchResult: "correct",
        },
      ],
    });
    expect(current.rhythm.getFeedbackSnapshot().correctNoteIds).toEqual(
      unisonEvent?.noteIds,
    );

    current.emit([0x80, 60, 0]);
    current.time.advance(3_000);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "completed",
      counters: { expectedNotes: 1, missedNotes: 0, noteAccuracy: 1 },
    });
  });

  it("keeps the final association window open after the visual barline", async () => {
    const current = await harness(
      {
        ...RHYTHM_PREFERENCES,
        metronomeEnabled: false,
        countInEnabled: false,
      },
      { scoreXml: FINAL_EIGHTH_SCORE },
    );
    await current.rhythm.startExercise();

    current.time.advance(300);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "running",
      scoreBeat: 0.5,
      counters: { missedNotes: 0 },
    });
    current.emit([0x90, 60, 90]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: { correctPitch: 1, late: 1, missedNotes: 0 },
      evaluations: [{ timingOffsetMs: 300, timingResult: "late" }],
    });
    current.emit([0x80, 60, 0]);
    current.time.advance(100);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "completed",
      counters: { missedNotes: 0 },
    });
  });

  it("measures a real long release after the final evaluation tail", async () => {
    const current = await harness(
      {
        ...RHYTHM_PREFERENCES,
        metronomeEnabled: false,
        countInEnabled: false,
      },
      { scoreXml: FINAL_QUARTER_SCORE },
    );
    await current.rhythm.startExercise();
    current.emit([0x90, 60, 90]);

    current.time.advance(1_800);
    expect(current.rhythm.getSnapshot().status).toBe("completed");
    current.emit([0x80, 60, 0]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      durations: [
        {
          physicalKeyDurationMs: 1_800,
          effectiveSoundingDurationMs: 1_800,
          expectedDurationMs: 1_000,
          durationResult: "long",
        },
      ],
      counters: { durationLong: 1, durationPending: 0 },
    });
  });

  it("applies a paused Normal-to-Strict change to later durations", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    await current.rhythm.startExercise();
    current.emit([0x90, 60, 90]);
    current.time.advance(750);
    current.emit([0x80, 60, 0]);
    current.rhythm.pause();
    current.rhythm.setPreferences({
      ...current.rhythm.getSnapshot().preferences,
      timingPreset: "strict",
    });
    current.rhythm.resume();

    current.emit([0x90, 62, 90]);
    current.time.advance(600);
    current.emit([0x80, 62, 0]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      counters: { durationOk: 1, durationShort: 1 },
      durations: [
        { durationResult: "ok" },
        {
          expectedDurationMs: 750,
          effectiveSoundingDurationMs: 600,
          durationResult: "short",
        },
      ],
    });
  });

  it("preserves sustain pressed before Start when the first note releases", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    current.emit([0xb0, 64, 127]);
    expect(current.midi.getSnapshot().pedal.engaged).toBe(true);

    await current.rhythm.startExercise();
    current.emit([0x90, 60, 88]);
    current.time.advance(100);
    current.emit([0x80, 60, 0]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      durations: [],
      counters: { durationPending: 1 },
    });

    current.time.advance(650);
    current.emit([0xb0, 64, 0]);
    expect(current.rhythm.getSnapshot()).toMatchObject({
      durations: [
        {
          physicalKeyDurationMs: 100,
          effectiveSoundingDurationMs: 750,
          usedSustain: true,
          durationResult: "ok",
        },
      ],
      counters: { durationPending: 0 },
    });
  });

  it("invalidates an async metronome start stopped before AudioContext resumes", async () => {
    const metronome = new DeferredMetronome();
    const current = await harness(RHYTHM_PREFERENCES, { metronome });

    const pendingStart = current.rhythm.startExercise();
    current.rhythm.stopExercise();
    metronome.resolvePreparation();
    await expect(pendingStart).resolves.toBe(false);
    expect(current.rhythm.getSnapshot().status).toBe("idle");
    expect(current.time.pending()).toBe(0);

    await expect(current.rhythm.startExercise()).resolves.toBe(true);
    expect(current.time.pending()).toBe(1);
  });

  it("clears visual feedback and aborts pending duration on explicit Stop", async () => {
    const current = await harness({
      ...RHYTHM_PREFERENCES,
      metronomeEnabled: false,
      countInEnabled: false,
    });
    await current.rhythm.startExercise();
    current.emit([0x90, 60, 90]);
    expect(current.rhythm.getFeedbackSnapshot().correctNoteIds).not.toEqual([]);
    expect(current.rhythm.getSnapshot().counters.durationPending).toBe(1);

    current.rhythm.stopExercise();
    expect(current.rhythm.getFeedbackSnapshot()).toMatchObject({
      correctNoteIds: [],
      hasIncorrectScoreFeedback: false,
      lastResult: null,
    });
    expect(current.rhythm.getSnapshot()).toMatchObject({
      status: "idle",
      counters: { durationPending: 0 },
      performanceEvents: [{ durationResult: "not-evaluated" }],
    });
  });
});
