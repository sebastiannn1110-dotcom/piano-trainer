"use client";

import { useEffect, useSyncExternalStore } from "react";
import { DATABASE_SCHEMA_VERSION, getDatabase } from "@/core/storage/database";
import {
  DEFAULT_NOTATION_PREFERENCES, isNotationPreferences, normalizeNotationPreferences, NOTATION_PREFERENCES_KEY,
  type NotationPreferences,
} from "../domain/notation-preferences";

export type { NotationPreferences } from "../domain/notation-preferences";

export interface NotationPreferencesPersistence {
  read(): Promise<unknown>;
  write(value: NotationPreferences): Promise<void>;
}

const persistence: NotationPreferencesPersistence = {
  async read() { return (await getDatabase().settings.get(NOTATION_PREFERENCES_KEY))?.value; },
  async write(value) {
    const database = getDatabase();
    await database.transaction("rw", database.settings, async () => {
      const recoveryKey = "recovery.presentation.before-expanded-view.v1";
      const previous = await database.settings.get(NOTATION_PREFERENCES_KEY);
      if (previous && !(await database.settings.get(recoveryKey))) {
        await database.settings.put({ ...previous, key: recoveryKey });
      }
      await database.settings.put({ key: NOTATION_PREFERENCES_KEY, value,
        updatedAt: Date.now(), schemaVersion: DATABASE_SCHEMA_VERSION });
    });
  },
};

/** Presentation only. This store never owns MIDI, playback, position or autoplay. */
export class NotationPreferencesStore {
  private snapshot = DEFAULT_NOTATION_PREFERENCES;
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void> | null = null;
  private pendingWrite: Promise<void> = Promise.resolve();
  private revision = 0;
  private persistenceError: string | null = null;

  constructor(private readonly storage: NotationPreferencesPersistence = persistence) {}

  readonly getSnapshot = (): NotationPreferences => this.snapshot;
  readonly getServerSnapshot = (): NotationPreferences => DEFAULT_NOTATION_PREFERENCES;
  readonly getPersistenceError = (): string | null => this.persistenceError;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Deduplicated across 88 key subscribers and Strict Mode effect replay. */
  readonly load = (reload = false): Promise<void> => {
    if (this.loading !== null && !reload) return this.loading;
    const revision = this.revision;
    this.loading = this.pendingWrite.then(() => this.storage.read()).then(value => {
      const normalized = normalizeNotationPreferences(value);
      if (revision === this.revision && normalized) this.publish(normalized);
    }).catch(() => {
      this.persistenceError = "No se pudieron recuperar las preferencias de presentación de este navegador.";
    });
    return this.loading;
  };

  readonly setPreferences = (patch: Partial<NotationPreferences>): void => {
    const next = { ...this.snapshot, ...patch };
    if (!isNotationPreferences(next)) return;
    this.revision++;
    this.publish(next);
    this.pendingWrite = this.pendingWrite.then(() => this.storage.write(next)).then(() => {
      this.persistenceError = null;
    }).catch(() => {
      this.persistenceError = "La preferencia funciona en esta sesión, pero no se pudo guardar en este navegador.";
    });
  };

  readonly resetView = (): void => this.setPreferences(DEFAULT_NOTATION_PREFERENCES);

  readonly flush = (): Promise<void> => this.pendingWrite;

  private publish(value: NotationPreferences): void {
    if (Object.keys(DEFAULT_NOTATION_PREFERENCES).every(key => this.snapshot[key as keyof NotationPreferences] === value[key as keyof NotationPreferences])) return;
    this.snapshot = Object.freeze({ ...value });
    for (const listener of this.listeners) listener();
  }
}

export const notationPreferencesStore = new NotationPreferencesStore();

export function useNotationPreferences(): NotationPreferences {
  const preferences = useSyncExternalStore(notationPreferencesStore.subscribe,
    notationPreferencesStore.getSnapshot, notationPreferencesStore.getServerSnapshot);
  useEffect(() => { void notationPreferencesStore.load(); }, []);
  return preferences;
}
