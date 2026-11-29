import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { PianoTrainerDatabase } from "@/core/storage/database";
import {
  DEFAULT_PRACTICE_PREFERENCES,
  IndexedDbPracticePreferencesRepository,
  isPracticePreferences,
  MemoryPracticePreferencesRepository,
  normalizePracticePreferences,
  PRACTICE_PREFERENCES_KEY,
  type PracticePreferences,
} from "@/features/practice/application/practice-preferences";

const databases: PianoTrainerDatabase[] = [];

const rhythmPreferences: PracticePreferences = {
  ...DEFAULT_PRACTICE_PREFERENCES,
  mode: "rhythm",
  speedPercent: 75,
  metronomeEnabled: true,
  metronomeVolume: 0.4,
  countInEnabled: false,
  timingPreset: "strict",
};

afterEach(async () => {
  await Promise.all(databases.map((database) => database.delete()));
  databases.length = 0;
});

function createDatabase(): PianoTrainerDatabase {
  const database = new PianoTrainerDatabase(
    `practice-preferences-${crypto.randomUUID()}`,
  );
  databases.push(database);
  return database;
}

describe("practice preferences", () => {
  it("defaults to explicit preparation with independent visual and audio guides", () => {
    expect(DEFAULT_PRACTICE_PREFERENCES).toEqual({
      preparationSeconds:3,resumePreparation:false,visualCounter:true,respectRests:true,restToleranceMs:80,followOnAdvance:false,hideSettingsOnStart:true,
      mode: "learning",
      speedPercent: 100,
      metronomeEnabled: false,
      metronomeVolume: 0.65,
      countInEnabled: true,
      timingPreset: "normal",
    });
    expect(isPracticePreferences(DEFAULT_PRACTICE_PREFERENCES)).toBe(true);
  });

  it("validates complete supported preference values", () => {
    expect(isPracticePreferences(rhythmPreferences)).toBe(true);
    expect(isPracticePreferences({ ...rhythmPreferences, mode: "free" })).toBe(
      false,
    );
    expect(
      isPracticePreferences({ ...rhythmPreferences, speedPercent: 151 }),
    ).toBe(false);
    expect(
      isPracticePreferences({ ...rhythmPreferences, metronomeVolume: -0.1 }),
    ).toBe(false);
    expect(
      isPracticePreferences({ ...rhythmPreferences, timingPreset: "expert" }),
    ).toBe(false);
    expect(isPracticePreferences(null)).toBe(false);
  });

  it("clamps numeric values and recovers invalid fields independently", () => {
    expect(
      normalizePracticePreferences({
        mode: "rhythm",
        speedPercent: 900,
        metronomeEnabled: true,
        metronomeVolume: -2,
        countInEnabled: "yes",
        timingPreset: "unknown",
      }),
    ).toEqual({
      ...DEFAULT_PRACTICE_PREFERENCES,
      mode: "rhythm",
      speedPercent: 150,
      metronomeEnabled: true,
      metronomeVolume: 0,
      countInEnabled: true,
      timingPreset: "normal",
    });

    expect(
      normalizePracticePreferences({
        speedPercent: Number.NaN,
        metronomeVolume: Number.POSITIVE_INFINITY,
      }),
    ).toEqual(DEFAULT_PRACTICE_PREFERENCES);
  });

  it("persists the selected mode and settings under a separate key", async () => {
    const database = createDatabase();
    const repository = new IndexedDbPracticePreferencesRepository(database);

    expect(await repository.get()).toEqual(DEFAULT_PRACTICE_PREFERENCES);
    await repository.save(rhythmPreferences);

    expect(await repository.get()).toEqual(rhythmPreferences);
    expect((await database.settings.get(PRACTICE_PREFERENCES_KEY))?.value).toEqual(
      rhythmPreferences,
    );
    expect(await database.settings.get("score.practice.preferences")).toBeUndefined();
    expect(await database.settings.get("midi.input.preference")).toBeUndefined();
  });

  it("normalizes stale persisted data instead of rejecting all valid fields", async () => {
    const database = createDatabase();
    await database.settings.put({
      key: PRACTICE_PREFERENCES_KEY,
      value: {
        mode: "rhythm",
        speedPercent: 10,
        metronomeEnabled: true,
        metronomeVolume: 4,
      },
      updatedAt: Date.now(),
      schemaVersion: 1,
    });

    const repository = new IndexedDbPracticePreferencesRepository(database);
    expect(await repository.get()).toEqual({
      ...DEFAULT_PRACTICE_PREFERENCES,
      mode: "rhythm",
      speedPercent: 25,
      metronomeEnabled: true,
      metronomeVolume: 1,
      countInEnabled: true,
      timingPreset: "normal",
    });
  });

  it("provides an isolated normalized memory repository", async () => {
    const repository = new MemoryPracticePreferencesRepository({
      ...rhythmPreferences,
      speedPercent: 200,
      metronomeVolume: -1,
    });

    expect(await repository.get()).toEqual({
      ...rhythmPreferences,
      speedPercent: 150,
      metronomeVolume: 0,
    });

    await repository.save(DEFAULT_PRACTICE_PREFERENCES);
    expect(await repository.get()).toEqual(DEFAULT_PRACTICE_PREFERENCES);
  });
});
