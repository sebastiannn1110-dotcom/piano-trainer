import Dexie, { type EntityTable } from "dexie";

export const DATABASE_NAME = "piano-trainer";
export const DATABASE_SCHEMA_VERSION = 1;

export interface StoredSetting {
  key: string;
  value: unknown;
  updatedAt: number;
  schemaVersion: number;
}

export class PianoTrainerDatabase extends Dexie {
  settings!: EntityTable<StoredSetting, "key">;

  constructor(name = DATABASE_NAME) {
    super(name);

    this.version(DATABASE_SCHEMA_VERSION).stores({
      settings: "&key, updatedAt, schemaVersion",
    });
  }
}

let database: PianoTrainerDatabase | undefined;

export function getDatabase(): PianoTrainerDatabase {
  database ??= new PianoTrainerDatabase();
  return database;
}
