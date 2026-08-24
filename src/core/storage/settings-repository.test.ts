import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PianoTrainerDatabase } from "@/core/storage/database";
import { IndexedDbSettingsRepository } from "@/core/storage/settings-repository";

describe("IndexedDbSettingsRepository", () => {
  let database: PianoTrainerDatabase;

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    database = new PianoTrainerDatabase(`settings-test-${crypto.randomUUID()}`);
  });

  afterEach(async () => {
    await database.delete();
  });

  it("persists and restores the preferred MIDI input", async () => {
    const repository = new IndexedDbSettingsRepository(database);
    const preference = {
      id: "nux-1",
      name: "NUX NPK-10",
      manufacturer: "Cherub Technology",
    };

    await repository.saveMidiInputPreference(preference);

    await expect(repository.getMidiInputPreference()).resolves.toEqual(preference);
  });

  it("returns null when no input has been selected", async () => {
    const repository = new IndexedDbSettingsRepository(database);

    await expect(repository.getMidiInputPreference()).resolves.toBeNull();
  });

  it("clears a saved preference", async () => {
    const repository = new IndexedDbSettingsRepository(database);
    await repository.saveMidiInputPreference({
      id: "other-1",
      name: "Other keyboard",
      manufacturer: "Acme",
    });

    await repository.clearMidiInputPreference();

    await expect(repository.getMidiInputPreference()).resolves.toBeNull();
  });
});
