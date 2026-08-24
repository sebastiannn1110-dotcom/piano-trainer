import { AppError } from "@/core/errors/app-error";
import {
  DATABASE_SCHEMA_VERSION,
  getDatabase,
  type PianoTrainerDatabase,
} from "@/core/storage/database";

const MIDI_INPUT_PREFERENCE_KEY = "midi.input.preference";
const MIDI_AUTO_SELECTION_SUPPRESSED_KEY = "midi.input.auto-selection-suppressed";

export interface MidiInputPreference {
  id: string;
  name: string;
  manufacturer: string;
  identityKey: string;
  lastSeenAt: number;
}

export interface SettingsRepository {
  getMidiInputPreference(): Promise<MidiInputPreference | null>;
  getMidiAutoSelectionSuppressed(): Promise<boolean>;
  saveMidiInputPreference(preference: MidiInputPreference): Promise<void>;
  clearMidiInputPreference(): Promise<void>;
}

function isMidiInputPreference(value: unknown): value is MidiInputPreference {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.manufacturer === "string" &&
    typeof candidate.identityKey === "string" &&
    typeof candidate.lastSeenAt === "number"
  );
}

export class IndexedDbSettingsRepository implements SettingsRepository {
  constructor(private readonly injectedDatabase?: PianoTrainerDatabase) {}

  private get database(): PianoTrainerDatabase {
    return this.injectedDatabase ?? getDatabase();
  }

  async getMidiInputPreference(): Promise<MidiInputPreference | null> {
    try {
      const record = await this.database.settings.get(MIDI_INPUT_PREFERENCE_KEY);
      return isMidiInputPreference(record?.value) ? record.value : null;
    } catch (error) {
      throw new AppError(
        "STORAGE_READ_FAILED",
        "Could not read the saved MIDI input preference",
        "No pudimos leer la configuración MIDI guardada.",
        { cause: error },
      );
    }
  }

  async getMidiAutoSelectionSuppressed(): Promise<boolean> {
    try {
      const record = await this.database.settings.get(MIDI_AUTO_SELECTION_SUPPRESSED_KEY);
      return record?.value === true;
    } catch (error) {
      throw new AppError(
        "STORAGE_READ_FAILED",
        "Could not read the MIDI auto-selection setting",
        "No pudimos leer la configuración MIDI guardada.",
        { cause: error },
      );
    }
  }

  async saveMidiInputPreference(preference: MidiInputPreference): Promise<void> {
    try {
      await this.database.transaction("rw", this.database.settings, async () => {
        await this.database.settings.put({
          key: MIDI_INPUT_PREFERENCE_KEY,
          value: preference,
          updatedAt: Date.now(),
          schemaVersion: DATABASE_SCHEMA_VERSION,
        });
        await this.database.settings.delete(MIDI_AUTO_SELECTION_SUPPRESSED_KEY);
      });
    } catch (error) {
      throw new AppError(
        "STORAGE_WRITE_FAILED",
        "Could not persist the MIDI input preference",
        "No pudimos guardar el dispositivo MIDI seleccionado.",
        { cause: error },
      );
    }
  }

  async clearMidiInputPreference(): Promise<void> {
    try {
      await this.database.transaction("rw", this.database.settings, async () => {
        await this.database.settings.delete(MIDI_INPUT_PREFERENCE_KEY);
        await this.database.settings.put({
          key: MIDI_AUTO_SELECTION_SUPPRESSED_KEY,
          value: true,
          updatedAt: Date.now(),
          schemaVersion: DATABASE_SCHEMA_VERSION,
        });
      });
    } catch (error) {
      throw new AppError(
        "STORAGE_WRITE_FAILED",
        "Could not clear the MIDI input preference",
        "No pudimos borrar el dispositivo MIDI guardado.",
        { cause: error },
      );
    }
  }
}

export class MemorySettingsRepository implements SettingsRepository {
  private preference: MidiInputPreference | null;
  private autoSelectionSuppressed: boolean;

  constructor(
    initialPreference: MidiInputPreference | null = null,
    autoSelectionSuppressed = false,
  ) {
    this.preference = initialPreference;
    this.autoSelectionSuppressed = autoSelectionSuppressed;
  }

  async getMidiInputPreference(): Promise<MidiInputPreference | null> {
    return this.preference;
  }

  async getMidiAutoSelectionSuppressed(): Promise<boolean> {
    return this.autoSelectionSuppressed;
  }

  async saveMidiInputPreference(preference: MidiInputPreference): Promise<void> {
    this.preference = preference;
    this.autoSelectionSuppressed = false;
  }

  async clearMidiInputPreference(): Promise<void> {
    this.preference = null;
    this.autoSelectionSuppressed = true;
  }
}
