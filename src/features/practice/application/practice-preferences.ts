import { AppError } from "@/core/errors/app-error";
import {
  DATABASE_SCHEMA_VERSION,
  getDatabase,
  type PianoTrainerDatabase,
} from "@/core/storage/database";

export const PRACTICE_PREFERENCES_KEY = "practice.rhythm.preferences";

export const PRACTICE_MODES = ["learning", "rhythm"] as const;
export const TIMING_PRESETS = ["beginner", "normal", "strict"] as const;

export const MIN_SPEED_PERCENT = 25;
export const MAX_SPEED_PERCENT = 150;

export type PracticeMode = (typeof PRACTICE_MODES)[number];
export type TimingPreset = (typeof TIMING_PRESETS)[number];

export interface PracticePreferences {
  readonly mode: PracticeMode;
  readonly speedPercent: number;
  readonly metronomeEnabled: boolean;
  readonly metronomeVolume: number;
  readonly countInEnabled: boolean;
  readonly timingPreset: TimingPreset;
}

/**
 * Learning remains the default so loading Phase 5 cannot silently change the
 * validated Phase 4 interaction. The selected mode is persisted deliberately.
 */
export const DEFAULT_PRACTICE_PREFERENCES: PracticePreferences = Object.freeze({
  mode: "learning",
  speedPercent: 100,
  metronomeEnabled: false,
  metronomeVolume: 0.65,
  countInEnabled: true,
  timingPreset: "normal",
});

export interface PracticePreferencesRepository {
  get(): Promise<PracticePreferences>;
  save(preferences: PracticePreferences): Promise<void>;
}

function includes<T>(values: readonly T[], value: unknown): value is T {
  return values.includes(value as T);
}

function finiteNumberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function isPracticePreferences(
  value: unknown,
): value is PracticePreferences {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    includes(PRACTICE_MODES, candidate.mode) &&
    typeof candidate.speedPercent === "number" &&
    Number.isFinite(candidate.speedPercent) &&
    candidate.speedPercent >= MIN_SPEED_PERCENT &&
    candidate.speedPercent <= MAX_SPEED_PERCENT &&
    typeof candidate.metronomeEnabled === "boolean" &&
    typeof candidate.metronomeVolume === "number" &&
    Number.isFinite(candidate.metronomeVolume) &&
    candidate.metronomeVolume >= 0 &&
    candidate.metronomeVolume <= 1 &&
    typeof candidate.countInEnabled === "boolean" &&
    includes(TIMING_PRESETS, candidate.timingPreset)
  );
}

/**
 * Recovers each valid field independently. Numeric values are clamped so a
 * stale slider value cannot make the rhythm session unusable.
 */
export function normalizePracticePreferences(
  value: unknown,
): PracticePreferences {
  const candidate =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};

  return Object.freeze({
    mode: includes(PRACTICE_MODES, candidate.mode)
      ? candidate.mode
      : DEFAULT_PRACTICE_PREFERENCES.mode,
    speedPercent: clamp(
      finiteNumberOr(
        candidate.speedPercent,
        DEFAULT_PRACTICE_PREFERENCES.speedPercent,
      ),
      MIN_SPEED_PERCENT,
      MAX_SPEED_PERCENT,
    ),
    metronomeEnabled:
      typeof candidate.metronomeEnabled === "boolean"
        ? candidate.metronomeEnabled
        : DEFAULT_PRACTICE_PREFERENCES.metronomeEnabled,
    metronomeVolume: clamp(
      finiteNumberOr(
        candidate.metronomeVolume,
        DEFAULT_PRACTICE_PREFERENCES.metronomeVolume,
      ),
      0,
      1,
    ),
    countInEnabled:
      typeof candidate.countInEnabled === "boolean"
        ? candidate.countInEnabled
        : DEFAULT_PRACTICE_PREFERENCES.countInEnabled,
    timingPreset: includes(TIMING_PRESETS, candidate.timingPreset)
      ? candidate.timingPreset
      : DEFAULT_PRACTICE_PREFERENCES.timingPreset,
  });
}

export class IndexedDbPracticePreferencesRepository
  implements PracticePreferencesRepository
{
  constructor(private readonly injectedDatabase?: PianoTrainerDatabase) {}

  private get database(): PianoTrainerDatabase {
    return this.injectedDatabase ?? getDatabase();
  }

  async get(): Promise<PracticePreferences> {
    try {
      const record = await this.database.settings.get(PRACTICE_PREFERENCES_KEY);
      return normalizePracticePreferences(record?.value);
    } catch (error) {
      throw new AppError(
        "STORAGE_READ_FAILED",
        "Could not read rhythm practice preferences",
        "No pudimos leer las preferencias de práctica.",
        { cause: error },
      );
    }
  }

  async save(preferences: PracticePreferences): Promise<void> {
    try {
      await this.database.settings.put({
        key: PRACTICE_PREFERENCES_KEY,
        value: normalizePracticePreferences(preferences),
        updatedAt: Date.now(),
        schemaVersion: DATABASE_SCHEMA_VERSION,
      });
    } catch (error) {
      throw new AppError(
        "STORAGE_WRITE_FAILED",
        "Could not persist rhythm practice preferences",
        "No pudimos guardar las preferencias de práctica.",
        { cause: error },
      );
    }
  }
}

export class MemoryPracticePreferencesRepository
  implements PracticePreferencesRepository
{
  private preferences: PracticePreferences;

  constructor(initialPreferences: unknown = DEFAULT_PRACTICE_PREFERENCES) {
    this.preferences = normalizePracticePreferences(initialPreferences);
  }

  async get(): Promise<PracticePreferences> {
    return this.preferences;
  }

  async save(preferences: PracticePreferences): Promise<void> {
    this.preferences = normalizePracticePreferences(preferences);
  }
}
