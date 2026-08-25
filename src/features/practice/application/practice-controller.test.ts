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
import {
  DEFAULT_SCORE_PREFERENCES,
  MemoryScorePreferencesRepository,
} from "@/features/score/application/score-preferences";
import { ScoreSession } from "@/features/score/application/score-session";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import {
  PracticeController,
  type PracticeScheduler,
} from "./practice-controller";

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), "public", "scores", name), "utf8");
}

class ManualTime implements PracticeScheduler {
  now = 0;
  private sequence = 0;
  private tasks: Array<{
    readonly id: number;
    readonly at: number;
    readonly callback: () => void;
    cancelled: boolean;
  }> = [];

  readonly clock = { now: () => this.now };

  schedule(callback: () => void, delayMs: number): () => void {
    const task = {
      id: ++this.sequence,
      at: this.now + delayMs,
      callback,
      cancelled: false,
    };
    this.tasks.push(task);
    return () => {
      task.cancelled = true;
    };
  }

  advance(milliseconds: number): void {
    const target = this.now + milliseconds;
    while (true) {
      const next = this.tasks
        .filter((task) => !task.cancelled && task.at <= target)
        .sort((left, right) => left.at - right.at || left.id - right.id)[0];
      if (next === undefined) {
        break;
      }
      next.cancelled = true;
      this.now = next.at;
      next.callback();
    }
    this.now = target;
  }
}

interface Harness {
  readonly access: FakeMidiAccessHandle;
  readonly input: FakeMidiInputHandle;
  readonly midi: MidiController;
  readonly score: ScoreSession;
  readonly practice: PracticeController;
  readonly time: ManualTime;
  emit(data: readonly number[]): void;
  load(id: "do-re-mi" | "do-mi-sol"): Promise<void>;
  stop(): Promise<void>;
}

async function createHarness(): Promise<Harness> {
  const time = new ManualTime();
  const input = new FakeMidiInputHandle({
    id: "practice-digital-piano",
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
    time.clock,
    {
      request(callback) {
        return time.schedule(() => callback(time.now), 16);
      },
    },
  );
  const score = new ScoreSession({
    preferences: new MemoryScorePreferencesRepository({
      ...DEFAULT_SCORE_PREFERENCES,
    }),
    parse: (xml, sourceName) => parseMusicXml(xml, { sourceName }),
    readFile: async (file) => file.text(),
    loadBuiltIn: async (definition) =>
      definition.id === "do-re-mi"
        ? fixture("do-re-mi.musicxml")
        : fixture("do-mi-sol.musicxml"),
  });
  await midi.initialize();
  await score.start();
  const practice = new PracticeController({
    midiController: midi,
    scoreSession: score,
    clock: time.clock,
    scheduler: time,
  });
  practice.start();
  practice.setRendererReady(true);

  return {
    access,
    input,
    midi,
    score,
    practice,
    time,
    emit(data) {
      access.emit(input.id, data, time.now);
    },
    async load(id) {
      await score.loadBuiltIn(id);
    },
    async stop() {
      practice.stop();
      score.stop();
      await midi.stop();
    },
  };
}

const harnesses: Harness[] = [];

async function harness(): Promise<Harness> {
  const created = await createHarness();
  harnesses.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map((current) => current.stop()));
});

describe("PracticeController", () => {
  it("evaluates before the visual frame, keeps a wrong target, and advances after green feedback", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);

    current.emit([0x90, 62, 88]);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: { type: "incorrect", midiNumber: 62 },
      incorrectMidiNumbers: [62],
      counters: {
        correctAttempts: 0,
        incorrectAttempts: 1,
        completedEvents: 0,
      },
    });
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);

    current.emit([0x80, 62, 0]);
    current.emit([0x90, 60, 72]);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: { type: "correct" },
      correctMidiNumbers: [60],
      counters: {
        correctAttempts: 1,
        incorrectAttempts: 1,
        completedEvents: 1,
        accuracy: 0.5,
      },
    });
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);

    current.time.advance(179);
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);
    current.time.advance(1);
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    expect(current.practice.getSnapshot().correctMidiNumbers).toEqual([]);
  });

  it("clears transient wrong feedback after the configured red interval", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.emit([0x90, 62, 88]);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: { type: "incorrect" },
      incorrectMidiNumbers: [62],
    });

    current.emit([0x80, 62, 0]);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: { type: "incorrect" },
      incorrectMidiNumbers: [62],
    });

    current.time.advance(499);
    expect(current.practice.getSnapshot().lastResult?.type).toBe("incorrect");
    current.time.advance(1);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: null,
      incorrectMidiNumbers: [],
      counters: { incorrectAttempts: 1 },
    });
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);
  });

  it("does not let an older wrong-note timer clear newer red feedback", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.emit([0x90, 62, 88]);
    current.emit([0x80, 62, 0]);

    current.time.advance(250);
    current.emit([0x90, 64, 82]);
    current.emit([0x80, 64, 0]);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: { type: "incorrect", midiNumber: 64 },
      incorrectMidiNumbers: [62, 64],
    });

    current.time.advance(250);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: { type: "incorrect", midiNumber: 64 },
      incorrectMidiNumbers: [64],
    });

    current.time.advance(249);
    expect(current.practice.getSnapshot().incorrectMidiNumbers).toEqual([64]);
    current.time.advance(1);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: null,
      incorrectMidiNumbers: [],
      counters: { incorrectAttempts: 2 },
    });
  });

  it("does not let a stale correct timer advance twice after manual navigation", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.emit([0x90, 60, 70]);

    current.score.next();
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    current.time.advance(500);

    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    expect(current.score.getSnapshot().position?.eventIndex).toBe(1);
  });

  it("counts a manually repeated ExpectedEvent only once as completed progress", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.emit([0x90, 60, 70]);
    current.emit([0x80, 60, 0]);
    current.time.advance(180);
    expect(current.score.getSnapshot().position?.eventIndex).toBe(1);

    current.score.previous();
    current.emit([0x90, 60, 74]);
    expect(current.practice.getSnapshot().counters).toMatchObject({
      correctAttempts: 2,
      completedEvents: 1,
      totalEvents: 5,
    });
  });

  it("does not lose an accepted note when renderer readiness changes during confirmation", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.emit([0x90, 60, 70]);
    const generation = current.practice.getSnapshot().targetGeneration;

    current.practice.setRendererReady(false);
    current.practice.setRendererReady(true);
    expect(current.practice.getSnapshot()).toMatchObject({
      targetGeneration: generation,
      lastResult: { type: "correct" },
      counters: { correctAttempts: 1, completedEvents: 1 },
    });

    current.time.advance(180);
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    expect(current.practice.getSnapshot().counters).toMatchObject({
      correctAttempts: 1,
      completedEvents: 1,
    });
  });

  it("defers one accepted advance until evaluation resumes", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.emit([0x90, 60, 70]);

    current.practice.setPaused(true);
    expect(current.practice.getSnapshot()).toMatchObject({
      paused: true,
      canEvaluate: false,
      lastResult: { type: "correct" },
    });
    current.time.advance(180);
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);
    expect(current.practice.getSnapshot().counters).toMatchObject({
      correctAttempts: 1,
      completedEvents: 1,
    });

    current.practice.setPaused(false);
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    current.time.advance(1_000);
    expect(current.score.getSnapshot().position?.eventIndex).toBe(1);
  });

  it("does not strand a correct event if MIDI disconnects during green confirmation", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.emit([0x90, 60, 70]);

    current.access.disconnectInput(current.input.id);
    await vi.waitFor(() => {
      expect(current.practice.getSnapshot().midiConnected).toBe(false);
    });
    expect(current.practice.getSnapshot().lastResult?.type).toBe("correct");

    current.time.advance(180);
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    expect(current.practice.getSnapshot().counters).toMatchObject({
      correctAttempts: 1,
      completedEvents: 1,
    });
  });

  it("cancels pending feedback and resets counters without reloading on restart", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    const document = current.score.getSnapshot().document;
    current.emit([0x90, 60, 70]);
    expect(current.practice.getSnapshot().counters.completedEvents).toBe(1);

    current.practice.restartExercise();
    expect(current.score.getSnapshot().document).toBe(document);
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: null,
      correctMidiNumbers: [],
      incorrectMidiNumbers: [],
      counters: {
        correctAttempts: 0,
        incorrectAttempts: 0,
        completedEvents: 0,
      },
    });
    current.time.advance(500);
    expect(current.score.getSnapshot().position?.eventIndex).toBe(0);
  });

  it("preserves valid chord notes across an extra and completes the last event once", async () => {
    const current = await harness();
    await current.load("do-mi-sol");

    current.emit([0x90, 60, 70]);
    current.time.advance(50);
    current.emit([0x90, 65, 70]);
    current.time.advance(50);
    current.emit([0x90, 64, 70]);
    expect(current.practice.getSnapshot()).toMatchObject({
      correctMidiNumbers: [60, 64],
      incorrectMidiNumbers: [65],
      counters: {
        correctAttempts: 2,
        incorrectAttempts: 1,
        extraNotes: 1,
        completedEvents: 0,
      },
    });
    current.time.advance(50);
    current.emit([0x90, 67, 70]);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: { type: "correct" },
      correctMidiNumbers: [60, 64, 67],
      counters: {
        correctAttempts: 3,
        incorrectAttempts: 1,
        extraNotes: 1,
        completedEvents: 1,
        totalEvents: 1,
        accuracy: 0.75,
      },
    });

    current.time.advance(180);
    expect(current.practice.getSnapshot().completed).toBe(true);
    expect(current.score.getSnapshot().position?.eventIndex).toBe(0);
    current.time.advance(1_000);
    expect(current.practice.getSnapshot().counters.completedEvents).toBe(1);
  });

  it("expires incomplete chord feedback centrally without recording an error", async () => {
    const current = await harness();
    await current.load("do-mi-sol");
    current.emit([0x90, 60, 70]);
    expect(current.practice.getSnapshot().correctMidiNumbers).toEqual([60]);

    current.time.advance(300);
    expect(current.practice.getSnapshot().correctMidiNumbers).toEqual([60]);
    current.time.advance(1);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: null,
      correctMidiNumbers: [],
      counters: { correctAttempts: 1, incorrectAttempts: 0 },
    });
  });

  it("keeps physical attacks observable but generates no attempts while paused", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.practice.setPaused(true);
    current.emit([0x90, 60, 70]);
    current.emit([0x90, 62, 70]);
    expect(current.practice.getSnapshot()).toMatchObject({
      paused: true,
      lastResult: null,
      counters: { correctAttempts: 0, incorrectAttempts: 0 },
    });
    expect(current.midi.getPerformanceStateSnapshot().channels[0]?.pressedNotes).toEqual(
      new Set([60, 62]),
    );

    current.practice.setPaused(false);
    // Still-held Note On messages are duplicates, even across pause.
    current.emit([0x90, 60, 70]);
    expect(current.practice.getSnapshot().counters.correctAttempts).toBe(0);
    current.emit([0x80, 60, 0]);
    current.emit([0x90, 60, 70]);
    expect(current.practice.getSnapshot().counters.correctAttempts).toBe(1);
  });

  it("discards a chord partial and its timers when changing score", async () => {
    const current = await harness();
    await current.load("do-mi-sol");
    current.emit([0x90, 60, 70]);
    expect(current.practice.getSnapshot().correctMidiNumbers).toEqual([60]);

    await current.load("do-re-mi");
    expect(current.score.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);
    expect(current.practice.getSnapshot()).toMatchObject({
      lastResult: null,
      correctMidiNumbers: [],
      counters: {
        correctAttempts: 0,
        incorrectAttempts: 0,
        completedEvents: 0,
        totalEvents: 5,
      },
    });
    current.time.advance(1_000);
    expect(current.score.getSnapshot().position?.eventIndex).toBe(0);
  });

  it("finishes the full linear exercise and never navigates beyond its final event", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    for (const note of [60, 62, 64, 65, 67]) {
      current.emit([0x90, note, 70]);
      current.emit([0x80, note, 0]);
      current.time.advance(180);
    }

    expect(current.practice.getSnapshot()).toMatchObject({
      completed: true,
      counters: {
        correctAttempts: 5,
        incorrectAttempts: 0,
        completedEvents: 5,
        totalEvents: 5,
        accuracy: 1,
      },
    });
    expect(current.score.getSnapshot().position?.eventIndex).toBe(4);
    current.time.advance(10_000);
    expect(current.score.getSnapshot().position?.eventIndex).toBe(4);
  });

  it("is restartable under Strict Mode style start-stop-start without duplicate evaluation", async () => {
    const current = await harness();
    await current.load("do-re-mi");
    current.practice.stop();
    current.practice.start();
    current.practice.setRendererReady(true);
    current.emit([0x90, 60, 70]);

    expect(current.practice.getSnapshot().counters).toMatchObject({
      correctAttempts: 1,
      completedEvents: 1,
    });
    expect(current.input.listenerCount).toBe(1);
  });

  it("clears partial state on disconnect and reconnect without a false hit", async () => {
    const current = await harness();
    await current.load("do-mi-sol");
    current.emit([0x90, 60, 70]);
    current.access.disconnectInput(current.input.id);
    await vi.waitFor(() => {
      expect(current.practice.getSnapshot().midiConnected).toBe(false);
    });
    expect(current.practice.getSnapshot().correctMidiNumbers).toEqual([]);

    const replacement = current.access.connectInput({
      id: current.input.id,
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
    });
    await vi.waitFor(() => {
      expect(current.practice.getSnapshot().midiConnected).toBe(true);
      expect(replacement.listenerCount).toBe(1);
    });
    expect(current.practice.getSnapshot().counters.completedEvents).toBe(0);
  });
});
