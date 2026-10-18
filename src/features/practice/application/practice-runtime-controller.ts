import type { PracticeController } from "./practice-controller";
import {
  DEFAULT_PRACTICE_PREFERENCES,
  normalizePracticePreferences,
  type PracticeMode,
  type PracticePreferences,
  type PracticePreferencesRepository,
} from "./practice-preferences";
import type { RhythmPracticeController } from "./rhythm-practice-controller";

type StoreListener = () => void;

type LearningRuntime = Pick<
  PracticeController,
  "start" | "stop" | "setRendererReady"
>;

type RhythmRuntime = Pick<
  RhythmPracticeController,
  | "start"
  | "stop"
  | "setRendererReady"
  | "setPreferences"
  | "setStorageWarning"
  | "prepareMetronomeFromUserGesture"
>;

export interface PracticeRuntimeDependencies {
  readonly learning: LearningRuntime;
  readonly rhythm: RhythmRuntime;
  readonly scoreSession: { restart(): void };
  readonly preferences: PracticePreferencesRepository;
}

export interface PracticeRuntimeSnapshot {
  readonly mode: PracticeMode;
  readonly preferences: PracticePreferences;
  readonly restoring: boolean;
  readonly storageWarning: string | null;
}

export const INITIAL_PRACTICE_RUNTIME_SNAPSHOT: PracticeRuntimeSnapshot =
  Object.freeze({
    mode: DEFAULT_PRACTICE_PREFERENCES.mode,
    preferences: DEFAULT_PRACTICE_PREFERENCES,
    restoring: true,
    storageWarning: null,
  });

/** Owns mode selection while keeping both practice strategies isolated. */
export class PracticeRuntimeController {
  private readonly listeners = new Set<StoreListener>();
  private snapshot = INITIAL_PRACTICE_RUNTIME_SNAPSHOT;
  private started = false;
  private lifecycle = 0;
  private rendererReady = false;
  private persistenceSequence = 0;
  private persistenceQueue: Promise<void> = Promise.resolve();

  constructor(private readonly dependencies: PracticeRuntimeDependencies) {}

  readonly subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): PracticeRuntimeSnapshot => this.snapshot;
  readonly getServerSnapshot = (): PracticeRuntimeSnapshot =>
    INITIAL_PRACTICE_RUNTIME_SNAPSHOT;

  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;
    const lifecycle = ++this.lifecycle;
    this.dependencies.learning.setRendererReady(this.rendererReady);
    this.dependencies.rhythm.setRendererReady(this.rendererReady);
    this.dependencies.learning.start();
    this.publish({ restoring: true });

    try {
      const preferences = normalizePracticePreferences(
        await this.dependencies.preferences.get(),
      );
      if (!this.isCurrent(lifecycle)) {
        return;
      }
      this.dependencies.rhythm.setPreferences({
        ...preferences,
        mode: "rhythm",
      });
      this.publish({
        mode: preferences.mode,
        preferences,
        restoring: false,
        storageWarning: null,
      });
      if (preferences.mode === "rhythm") {
        this.activate("rhythm");
      }
    } catch {
      if (!this.isCurrent(lifecycle)) {
        return;
      }
      this.publish({
        restoring: false,
        storageWarning:
          "No pudimos restaurar las preferencias de práctica; Aprendizaje sigue disponible.",
      });
    }
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    this.started = false;
    this.lifecycle += 1;
    this.dependencies.learning.stop();
    this.dependencies.rhythm.stop();
  }

  setRendererReady(ready: boolean): void {
    this.rendererReady = ready;
    this.dependencies.learning.setRendererReady(ready);
    this.dependencies.rhythm.setRendererReady(ready);
  }

  setMode(mode: PracticeMode): void {
    if (mode === this.snapshot.mode) {
      return;
    }
    const preferences = normalizePracticePreferences({
      ...this.snapshot.preferences,
      mode,
    });
    this.publish({ mode, preferences });
    this.activate(mode);
    void this.persist(preferences);
  }

  setSpeedPercent(speedPercent: number): void {
    this.updatePreferences({ speedPercent });
  }

  setTimingPreset(
    timingPreset: PracticePreferences["timingPreset"],
  ): void {
    this.updatePreferences({ timingPreset });
  }

  setCountInEnabled(countInEnabled: boolean): void {
    this.updatePreferences({ countInEnabled });
  }

  async setMetronomeEnabled(metronomeEnabled: boolean): Promise<void> {
    this.updatePreferences({ metronomeEnabled });
    if (metronomeEnabled && this.snapshot.mode === "rhythm") {
      await this.dependencies.rhythm.prepareMetronomeFromUserGesture();
    }
  }

  setMetronomeVolume(metronomeVolume: number): void {
    this.updatePreferences({ metronomeVolume });
  }

  private updatePreferences(
    patch: Partial<Omit<PracticePreferences, "mode">>,
  ): void {
    const preferences = normalizePracticePreferences({
      ...this.snapshot.preferences,
      ...patch,
    });
    this.dependencies.rhythm.setPreferences({
      ...preferences,
      mode: "rhythm",
    });
    this.publish({ preferences });
    void this.persist(preferences);
  }

  private activate(mode: PracticeMode): void {
    if (!this.started) {
      return;
    }
    this.dependencies.learning.stop();
    this.dependencies.rhythm.stop();
    this.dependencies.scoreSession.restart();
    if (mode === "learning") {
      this.dependencies.learning.start();
      this.dependencies.learning.setRendererReady(this.rendererReady);
    } else {
      this.dependencies.rhythm.start();
      this.dependencies.rhythm.setRendererReady(this.rendererReady);
    }
  }

  private async persist(preferences: PracticePreferences): Promise<void> {
    const sequence = ++this.persistenceSequence;
    const operation = this.persistenceQueue.then(() =>
      this.dependencies.preferences.save(preferences),
    );
    // Serialize slider/toggle writes so a slow older transaction can never
    // overwrite the newest selection. A rejection must not poison the queue.
    this.persistenceQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    try {
      await operation;
      if (!this.started || sequence !== this.persistenceSequence) {
        return;
      }
      this.dependencies.rhythm.setStorageWarning(null);
      this.publish({ storageWarning: null });
    } catch {
      if (!this.started || sequence !== this.persistenceSequence) {
        return;
      }
      const warning =
        "Los controles funcionan, pero no pudimos guardar las preferencias de práctica.";
      this.dependencies.rhythm.setStorageWarning(warning);
      this.publish({ storageWarning: warning });
    }
  }

  private isCurrent(lifecycle: number): boolean {
    return this.started && lifecycle === this.lifecycle;
  }

  private publish(patch: Partial<PracticeRuntimeSnapshot>): void {
    this.snapshot = Object.freeze({ ...this.snapshot, ...patch });
    for (const listener of this.listeners) {
      listener();
    }
  }
}
