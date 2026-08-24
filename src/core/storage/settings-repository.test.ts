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
      identityKey: "cherub technology::nux npk 10",
      lastSeenAt: 1_700_000_000_000,
    };

    await repository.saveMidiInputPreference(preference);

    await expect(repository.getMidiInputPreference()).resolves.toEqual(preference);
    await expect(repository.getMidiAutoSelectionSuppressed()).resolves.toBe(false);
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
      identityKey: "acme::other keyboard",
      lastSeenAt: 1_700_000_000_000,
    });

    await repository.clearMidiInputPreference();

    await expect(repository.getMidiInputPreference()).resolves.toBeNull();
    await expect(repository.getMidiAutoSelectionSuppressed()).resolves.toBe(true);
  });

  it("allows automatic selection again after a manual input is saved", async () => {
    const repository = new IndexedDbSettingsRepository(database);
    await repository.clearMidiInputPreference();

    await repository.saveMidiInputPreference({
      id: "nux-returned",
      name: "NUX NPK-10",
      manufacturer: "Cherub Technology",
      identityKey: "cherub technology::nux npk 10",
      lastSeenAt: 1_700_000_000_000,
    });

    await expect(repository.getMidiAutoSelectionSuppressed()).resolves.toBe(false);
  });
});
