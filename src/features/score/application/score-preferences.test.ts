import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { PianoTrainerDatabase } from "@/core/storage/database";
import {
  DEFAULT_SCORE_PREFERENCES,
  IndexedDbScorePreferencesRepository,
  isScorePreferences,
  MemoryScorePreferencesRepository,
  type ScorePreferences,
} from "@/features/score/application/score-preferences";

const saved: ScorePreferences = {
  zoom: 120,
  viewMode: "score",
  handFocus: "right",
};

const databases: PianoTrainerDatabase[] = [];

afterEach(async () => {
  await Promise.all(databases.map((database) => database.delete()));
  databases.length = 0;
});

function createDatabase(): PianoTrainerDatabase {
  const database = new PianoTrainerDatabase(`score-preferences-${crypto.randomUUID()}`);
  databases.push(database);
  return database;
}

describe("score preferences", () => {
  it("validates the supported phase 3 preference combinations", () => {
    expect(isScorePreferences(saved)).toBe(true);
    expect(isScorePreferences({ ...saved, zoom: 90 })).toBe(false);
    expect(isScorePreferences({ ...saved, viewMode: "piano-roll" })).toBe(false);
    expect(isScorePreferences({ ...saved, handFocus: "unknown" })).toBe(false);
    expect(isScorePreferences(null)).toBe(false);
  });

  it("persists score preferences separately from MIDI settings", async () => {
    const database = createDatabase();
    const repository = new IndexedDbScorePreferencesRepository(database);

    expect(await repository.get()).toEqual(DEFAULT_SCORE_PREFERENCES);
    await repository.save(saved);

    expect(await repository.get()).toEqual(saved);
    expect(await database.settings.get("midi.input.preference")).toBeUndefined();
  });

  it("falls back when stored data is invalid", async () => {
    const database = createDatabase();
    await database.settings.put({
      key: "score.practice.preferences",
      value: { zoom: 900, viewMode: "score", handFocus: "both" },
      updatedAt: Date.now(),
      schemaVersion: 1,
    });

    const repository = new IndexedDbScorePreferencesRepository(database);
    expect(await repository.get()).toEqual(DEFAULT_SCORE_PREFERENCES);
  });

  it("provides an isolated in-memory repository for tests and fallbacks", async () => {
    const repository = new MemoryScorePreferencesRepository();
    expect(await repository.get()).toEqual(DEFAULT_SCORE_PREFERENCES);

    await repository.save(saved);
    expect(await repository.get()).toEqual(saved);
  });
});
