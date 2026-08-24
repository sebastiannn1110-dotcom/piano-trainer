import { AppError } from "@/core/errors/app-error";
import {
  DATABASE_SCHEMA_VERSION,
  getDatabase,
  type PianoTrainerDatabase,
} from "@/core/storage/database";

const SCORE_PREFERENCES_KEY = "score.practice.preferences";

export const SCORE_ZOOM_LEVELS = [80, 100, 120, 140] as const;
/** Phase 3 exposes the first two; the third is a typed extension point only. */
export const PLANNED_SCORE_VIEW_MODES = [
  "score",
  "score-keyboard",
  "score-roll-keyboard",
] as const;
export const SCORE_VIEW_MODES = ["score", "score-keyboard"] as const;
export const SCORE_HAND_FOCUSES = ["both", "right", "left"] as const;

export type ScoreZoom = (typeof SCORE_ZOOM_LEVELS)[number];
export type ScoreViewMode = (typeof SCORE_VIEW_MODES)[number];
export type PlannedScoreViewMode = (typeof PLANNED_SCORE_VIEW_MODES)[number];
export type ScoreHandFocus = (typeof SCORE_HAND_FOCUSES)[number];

export interface ScorePreferences {
  readonly zoom: ScoreZoom;
  readonly viewMode: ScoreViewMode;
  readonly handFocus: ScoreHandFocus;
}

export const DEFAULT_SCORE_PREFERENCES: ScorePreferences = {
  zoom: 100,
  viewMode: "score-keyboard",
  handFocus: "both",
};

export interface ScorePreferencesRepository {
  get(): Promise<ScorePreferences>;
  save(preferences: ScorePreferences): Promise<void>;
}

function includes<T>(values: readonly T[], value: unknown): value is T {
  return values.includes(value as T);
}

export function isScorePreferences(value: unknown): value is ScorePreferences {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    includes(SCORE_ZOOM_LEVELS, candidate.zoom) &&
    includes(SCORE_VIEW_MODES, candidate.viewMode) &&
    includes(SCORE_HAND_FOCUSES, candidate.handFocus)
  );
}

export class IndexedDbScorePreferencesRepository
  implements ScorePreferencesRepository
{
  constructor(private readonly injectedDatabase?: PianoTrainerDatabase) {}

  private get database(): PianoTrainerDatabase {
    return this.injectedDatabase ?? getDatabase();
  }

  async get(): Promise<ScorePreferences> {
    try {
      const record = await this.database.settings.get(SCORE_PREFERENCES_KEY);
      return isScorePreferences(record?.value)
        ? record.value
        : DEFAULT_SCORE_PREFERENCES;
    } catch (error) {
      throw new AppError(
        "STORAGE_READ_FAILED",
        "Could not read score practice preferences",
        "No pudimos leer las preferencias de partitura.",
        { cause: error },
      );
    }
  }

  async save(preferences: ScorePreferences): Promise<void> {
    try {
      await this.database.settings.put({
        key: SCORE_PREFERENCES_KEY,
        value: preferences,
        updatedAt: Date.now(),
        schemaVersion: DATABASE_SCHEMA_VERSION,
      });
    } catch (error) {
      throw new AppError(
        "STORAGE_WRITE_FAILED",
        "Could not persist score practice preferences",
        "No pudimos guardar las preferencias de partitura.",
        { cause: error },
      );
    }
  }
}

export class MemoryScorePreferencesRepository
  implements ScorePreferencesRepository
{
  constructor(private preferences: ScorePreferences = DEFAULT_SCORE_PREFERENCES) {}

  async get(): Promise<ScorePreferences> {
    return this.preferences;
  }

  async save(preferences: ScorePreferences): Promise<void> {
    this.preferences = preferences;
  }
}
