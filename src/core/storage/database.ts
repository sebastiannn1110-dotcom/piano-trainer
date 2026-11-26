import Dexie, { type EntityTable } from "dexie";
import type { TranscribedSong } from "@/features/transcription/domain/types";

export const DATABASE_NAME = "piano-trainer";
export const DATABASE_SCHEMA_VERSION = 2;

export interface StoredSetting {
  key: string;
  value: unknown;
  updatedAt: number;
  schemaVersion: number;
}

export class PianoTrainerDatabase extends Dexie {
  settings!: EntityTable<StoredSetting, "key">;
  songs!: EntityTable<TranscribedSong, "id">;

  constructor(name = DATABASE_NAME) {
    super(name);

    this.version(1).stores({
      settings: "&key, updatedAt, schemaVersion",
    });
    this.version(DATABASE_SCHEMA_VERSION).stores({
      settings: "&key, updatedAt, schemaVersion",
      songs: "&id, updatedAt, status, title",
    });
  }
}

let database: PianoTrainerDatabase | undefined;

export function getDatabase(): PianoTrainerDatabase {
  database ??= new PianoTrainerDatabase();
  return database;
}
