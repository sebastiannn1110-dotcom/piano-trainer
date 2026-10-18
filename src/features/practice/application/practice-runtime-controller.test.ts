import { describe, expect, it, vi } from "vitest";
import {
  MemoryPracticePreferencesRepository,
  type PracticePreferences,
  type PracticePreferencesRepository,
} from "./practice-preferences";
import { PracticeRuntimeController } from "./practice-runtime-controller";

const RHYTHM: PracticePreferences = {
  mode: "rhythm",
  speedPercent: 50,
  metronomeEnabled: true,
  metronomeVolume: 0.4,
  countInEnabled: true,
  timingPreset: "strict",
};

function strategy() {
  return {
    start: vi.fn(),
    stop: vi.fn(),
    stopExercise: vi.fn(),
    setRendererReady: vi.fn(),
    setPreferences: vi.fn(),
    setStorageWarning: vi.fn(),
    prepareMetronomeFromUserGesture: vi.fn(async () => true),
  };
}

describe("PracticeRuntimeController", () => {
  it("starts safely in Learning then restores and activates persisted Rhythm", async () => {
    const learning = strategy();
    const rhythm = strategy();
    const scoreSession = { restart: vi.fn() };
    const runtime = new PracticeRuntimeController({
      learning,
      rhythm,
      scoreSession,
      preferences: new MemoryPracticePreferencesRepository(RHYTHM),
    });

    await runtime.start();

    expect(learning.start).toHaveBeenCalledOnce();
    expect(learning.stop).toHaveBeenCalledOnce();
    expect(rhythm.start).toHaveBeenCalledOnce();
    expect(scoreSession.restart).toHaveBeenCalledOnce();
    expect(runtime.getSnapshot()).toMatchObject({
      mode: "rhythm",
      restoring: false,
      preferences: RHYTHM,
    });
  });

  it("switches strategies with a score restart and persists normalized controls", async () => {
    const learning = strategy();
    const rhythm = strategy();
    const scoreSession = { restart: vi.fn() };
    const repository = new MemoryPracticePreferencesRepository();
    const runtime = new PracticeRuntimeController({
      learning,
      rhythm,
      scoreSession,
      preferences: repository,
    });
    await runtime.start();

    runtime.setMode("rhythm");
    runtime.setSpeedPercent(500);
    runtime.setMetronomeVolume(-2);
    runtime.setTimingPreset("beginner");
    runtime.setCountInEnabled(false);
    await runtime.setMetronomeEnabled(true);

    expect(runtime.getSnapshot()).toMatchObject({
      mode: "rhythm",
      preferences: {
        speedPercent: 150,
        metronomeVolume: 0,
        timingPreset: "beginner",
        countInEnabled: false,
        metronomeEnabled: true,
      },
    });
    await vi.waitFor(async () => {
      expect(await repository.get()).toEqual(runtime.getSnapshot().preferences);
    });
    expect(rhythm.prepareMetronomeFromUserGesture).toHaveBeenCalledOnce();
    expect(scoreSession.restart).toHaveBeenCalledOnce();
  });

  it("ignores a stale restore after Strict Mode stop/start", async () => {
    let resolveFirst: ((value: PracticePreferences) => void) | undefined;
    let calls = 0;
    const repository: PracticePreferencesRepository = {
      get: vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return new Promise<PracticePreferences>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return RHYTHM;
      }),
      save: vi.fn(async () => undefined),
    };
    const learning = strategy();
    const rhythm = strategy();
    const runtime = new PracticeRuntimeController({
      learning,
      rhythm,
      scoreSession: { restart: vi.fn() },
      preferences: repository,
    });

    const stale = runtime.start();
    runtime.stop();
    await runtime.start();
    resolveFirst?.({ ...RHYTHM, mode: "learning" });
    await stale;

    expect(runtime.getSnapshot()).toMatchObject({
      mode: "rhythm",
      restoring: false,
    });
    expect(rhythm.start).toHaveBeenCalledOnce();
  });

  it("keeps Learning available and reports a storage restore warning", async () => {
    const learning = strategy();
    const runtime = new PracticeRuntimeController({
      learning,
      rhythm: strategy(),
      scoreSession: { restart: vi.fn() },
      preferences: {
        get: vi.fn(async () => {
          throw new Error("blocked");
        }),
        save: vi.fn(async () => undefined),
      },
    });

    await runtime.start();

    expect(learning.start).toHaveBeenCalledOnce();
    expect(runtime.getSnapshot()).toMatchObject({
      mode: "learning",
      restoring: false,
      storageWarning: expect.stringContaining("Aprendizaje"),
    });
  });

  it("serializes rapid persistence so the newest slider value wins", async () => {
    let releaseFirst: (() => void) | undefined;
    const firstSave = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const saved: PracticePreferences[] = [];
    const save = vi.fn(async (preferences: PracticePreferences) => {
      saved.push(preferences);
      if (saved.length === 1) {
        await firstSave;
      }
    });
    const runtime = new PracticeRuntimeController({
      learning: strategy(),
      rhythm: strategy(),
      scoreSession: { restart: vi.fn() },
      preferences: {
        get: vi.fn(async () => ({ ...RHYTHM, mode: "learning" as const })),
        save,
      },
    });
    await runtime.start();

    runtime.setSpeedPercent(50);
    runtime.setSpeedPercent(75);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    releaseFirst?.();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));

    expect(saved.map(({ speedPercent }) => speedPercent)).toEqual([50, 75]);
    expect(runtime.getSnapshot().preferences.speedPercent).toBe(75);
  });

  it("reports the latest save failure and clears it after a successful retry", async () => {
    let shouldFail = true;
    const rhythm = strategy();
    const runtime = new PracticeRuntimeController({
      learning: strategy(),
      rhythm,
      scoreSession: { restart: vi.fn() },
      preferences: {
        get: vi.fn(async () => ({ ...RHYTHM, mode: "learning" as const })),
        save: vi.fn(async () => {
          if (shouldFail) throw new Error("quota");
        }),
      },
    });
    await runtime.start();

    runtime.setSpeedPercent(50);
    await vi.waitFor(() => {
      expect(runtime.getSnapshot().storageWarning).toContain("no pudimos guardar");
    });
    expect(rhythm.setStorageWarning).toHaveBeenLastCalledWith(
      expect.stringContaining("no pudimos guardar"),
    );

    shouldFail = false;
    runtime.setSpeedPercent(75);
    await vi.waitFor(() => {
      expect(runtime.getSnapshot().storageWarning).toBeNull();
    });
    expect(rhythm.setStorageWarning).toHaveBeenLastCalledWith(null);
  });
});
