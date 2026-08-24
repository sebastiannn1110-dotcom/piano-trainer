import {
  DEFAULT_SCORE_PREFERENCES,
  type ScoreHandFocus,
  type ScorePreferences,
  type ScorePreferencesRepository,
  type ScoreViewMode,
  type ScoreZoom,
} from "@/features/score/application/score-preferences";
import {
  DEFAULT_BUILT_IN_SCORE_ID,
  fetchBuiltInScore,
  getBuiltInScore,
  type BuiltInScoreDefinition,
} from "@/features/score/application/built-in-scores";
import {
  buildExpectedTimeline,
  createInitialScorePosition,
  filterExpectedTimelineByHand,
  getExpectedEventAtPosition,
  moveToMeasure,
  moveToNextExpectedEvent,
  moveToNextMeasure,
  moveToPreviousExpectedEvent,
  moveToPreviousMeasure,
  type CurrentScorePosition,
  type ExpectedEvent,
  type Score,
} from "@/features/score/domain";

export type ScoreSessionStatus = "idle" | "loading" | "ready" | "error";

export interface ScoreDocument {
  readonly key: string;
  readonly sourceName: string;
  readonly xml: string;
  readonly score: Score;
  readonly timeline: readonly ExpectedEvent[];
}

export interface ScoreSessionError {
  readonly kind: "catalog" | "import";
  readonly code: string;
  readonly message: string;
  readonly detail: string;
}

export interface ScoreSessionSnapshot {
  readonly status: ScoreSessionStatus;
  readonly document: ScoreDocument | null;
  readonly selectedBuiltInId: BuiltInScoreDefinition["id"] | null;
  readonly visibleTimeline: readonly ExpectedEvent[];
  readonly position: CurrentScorePosition | null;
  readonly expectedEvent: ExpectedEvent | null;
  readonly preferences: ScorePreferences;
  readonly importError: ScoreSessionError | null;
  readonly storageWarning: string | null;
  readonly isPlaying: boolean;
}

export interface ScoreSessionDependencies {
  readonly preferences: ScorePreferencesRepository;
  readonly parse: (xml: string, sourceName: string) => Score;
  readonly readFile: (file: File) => Promise<string>;
  readonly loadBuiltIn?: (
    definition: BuiltInScoreDefinition,
  ) => Promise<string>;
  readonly schedule?: (callback: () => void, delayMs: number) => () => void;
}

type StoreListener = () => void;

const EMPTY_EVENTS: readonly ExpectedEvent[] = Object.freeze([]);

const SERVER_SNAPSHOT: ScoreSessionSnapshot = Object.freeze({
  status: "idle",
  document: null,
  selectedBuiltInId: null,
  visibleTimeline: EMPTY_EVENTS,
  position: null,
  expectedEvent: null,
  preferences: DEFAULT_SCORE_PREFERENCES,
  importError: null,
  storageWarning: null,
  isPlaying: false,
});

function defaultSchedule(callback: () => void, delayMs: number): () => void {
  const timeout = window.setTimeout(callback, delayMs);
  return () => window.clearTimeout(timeout);
}

function toSessionError(
  error: unknown,
  kind: ScoreSessionError["kind"],
): ScoreSessionError {
  const candidate = error as {
    code?: unknown;
    message?: unknown;
    userMessage?: unknown;
  };
  return Object.freeze({
    kind,
    code: typeof candidate?.code === "string" ? candidate.code : "MUSICXML_LOAD_FAILED",
    message:
      typeof candidate?.userMessage === "string"
        ? candidate.userMessage
        : "No pudimos interpretar esta partitura MusicXML.",
    detail:
      typeof candidate?.message === "string"
        ? candidate.message
        : "Unknown MusicXML loading error",
  });
}

function snapshotWith(
  snapshot: ScoreSessionSnapshot,
  patch: Partial<ScoreSessionSnapshot>,
): ScoreSessionSnapshot {
  return Object.freeze({ ...snapshot, ...patch });
}

function playbackDelay(document: ScoreDocument, event: ExpectedEvent): number {
  const bpm = document.score.tempo?.bpm ?? 90;
  const duration = Math.max(0.25, event.durationBeats);
  return Math.max(180, Math.round((60_000 / bpm) * duration));
}

/**
 * Renderer- and MIDI-independent source of score navigation state. Real MIDI
 * events never enter this class, which makes future evaluation an explicit
 * adapter instead of an accidental side effect of Phase 3.
 */
export class ScoreSession {
  private snapshot: ScoreSessionSnapshot = SERVER_SNAPSHOT;
  private readonly listeners = new Set<StoreListener>();
  private operation = 0;
  private initialized = false;
  private disposed = false;
  private cancelPlayback: (() => void) | null = null;

  constructor(private readonly dependencies: ScoreSessionDependencies) {}

  readonly subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): ScoreSessionSnapshot => this.snapshot;
  readonly getServerSnapshot = (): ScoreSessionSnapshot => SERVER_SNAPSHOT;

  async initialize(): Promise<void> {
    if (this.initialized || this.disposed) {
      return;
    }
    this.initialized = true;

    try {
      const preferences = await this.dependencies.preferences.get();
      if (!this.disposed) {
        this.publish({ preferences });
      }
    } catch {
      if (!this.disposed) {
        this.publish({
          storageWarning:
            "Las preferencias de partitura no se pudieron restaurar; esta sesión seguirá funcionando.",
        });
      }
    }

    if (!this.disposed) {
      await this.loadBuiltIn(DEFAULT_BUILT_IN_SCORE_ID);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.operation += 1;
    this.stopPlayback();
    this.listeners.clear();
  }

  async loadBuiltIn(id: string): Promise<void> {
    const definition = getBuiltInScore(id);
    if (definition === null) {
      this.fail(new Error(`Unknown built-in score: ${id}`), "catalog");
      return;
    }

    const operation = ++this.operation;
    this.stopPlayback();
    this.publish({ status: "loading", importError: null });
    try {
      const xml = await (this.dependencies.loadBuiltIn ?? fetchBuiltInScore)(
        definition,
      );
      this.commitXml(
        xml,
        definition.title,
        `built-in:${definition.id}`,
        definition.id,
        operation,
      );
    } catch (error) {
      if (this.isCurrent(operation)) {
        this.fail(error, "catalog");
      }
    }
  }

  async importFile(file: File): Promise<void> {
    const operation = ++this.operation;
    this.stopPlayback();
    this.publish({ status: "loading", importError: null });
    try {
      const xml = await this.dependencies.readFile(file);
      this.commitXml(xml, file.name, `file:${file.name}`, null, operation);
    } catch (error) {
      if (this.isCurrent(operation)) {
        this.fail(error, "import");
      }
    }
  }

  next(): void {
    this.move((_document, timeline, position) =>
      moveToNextExpectedEvent(timeline, position),
    );
  }

  previous(): void {
    this.move((_document, timeline, position) =>
      moveToPreviousExpectedEvent(timeline, position),
    );
  }

  nextMeasure(): void {
    this.move((document, timeline, position) =>
      moveToNextMeasure(document.score, timeline, position),
    );
  }

  previousMeasure(): void {
    this.move((document, timeline, position) =>
      moveToPreviousMeasure(document.score, timeline, position),
    );
  }

  goToMeasure(measureIndex: number): void {
    this.move((document, timeline) =>
      moveToMeasure(document.score, timeline, measureIndex),
    );
  }

  togglePlayback(): void {
    if (this.snapshot.isPlaying) {
      this.stopPlayback();
      return;
    }
    if (this.snapshot.document === null || this.snapshot.expectedEvent === null) {
      return;
    }
    this.publish({ isPlaying: true });
    this.scheduleNextPlaybackStep();
  }

  setZoom(zoom: ScoreZoom): void {
    this.updatePreferences({ ...this.snapshot.preferences, zoom });
  }

  setViewMode(viewMode: ScoreViewMode): void {
    this.updatePreferences({ ...this.snapshot.preferences, viewMode });
  }

  setHandFocus(handFocus: ScoreHandFocus): void {
    if (handFocus === this.snapshot.preferences.handFocus) {
      return;
    }
    const preferences = { ...this.snapshot.preferences, handFocus };
    const visibleTimeline = this.filteredTimeline(
      this.snapshot.document,
      handFocus,
    );
    const previous = this.snapshot.position;
    const sameEventIndex =
      previous?.eventId === null || previous === null
        ? -1
        : visibleTimeline.findIndex((event) => event.id === previous.eventId);
    let position: CurrentScorePosition | null;
    if (sameEventIndex >= 0 && previous !== null) {
      position = Object.freeze({
        ...previous,
        eventIndex: sameEventIndex,
      });
    } else {
      position =
        this.snapshot.document === null
          ? null
          : moveToMeasure(
              this.snapshot.document.score,
              visibleTimeline,
              previous?.measureIndex ?? 0,
            );
    }

    this.publishNavigation(visibleTimeline, position, preferences);
    void this.persistPreferences(preferences);
  }

  private commitXml(
    xml: string,
    sourceName: string,
    key: string,
    builtInId: BuiltInScoreDefinition["id"] | null,
    operation: number,
  ): void {
    const score = this.dependencies.parse(xml, sourceName);
    const timeline = buildExpectedTimeline(score);
    if (timeline.length === 0) {
      throw new Error("The MusicXML score contains no playable note attacks");
    }
    if (!this.isCurrent(operation)) {
      return;
    }

    const document = Object.freeze({ key, sourceName, xml, score, timeline });
    const visibleTimeline = this.filteredTimeline(
      document,
      this.snapshot.preferences.handFocus,
    );
    const position = createInitialScorePosition(visibleTimeline);
    this.snapshot = Object.freeze({
      ...this.snapshot,
      status: "ready",
      document,
      selectedBuiltInId: builtInId,
      visibleTimeline,
      position,
      expectedEvent: getExpectedEventAtPosition(visibleTimeline, position),
      importError: null,
      isPlaying: false,
    });
    this.emit();
  }

  private fail(error: unknown, kind: ScoreSessionError["kind"]): void {
    this.publish({
      status: this.snapshot.document === null ? "error" : "ready",
      importError: toSessionError(error, kind),
      isPlaying: false,
    });
  }

  private move(
    mover: (
      document: ScoreDocument,
      timeline: readonly ExpectedEvent[],
      position: CurrentScorePosition | null,
    ) => CurrentScorePosition | null,
  ): void {
    const document = this.snapshot.document;
    if (document === null) {
      return;
    }
    const position = mover(
      document,
      this.snapshot.visibleTimeline,
      this.snapshot.position,
    );
    this.publishNavigation(this.snapshot.visibleTimeline, position);
  }

  private publishNavigation(
    visibleTimeline: readonly ExpectedEvent[],
    position: CurrentScorePosition | null,
    preferences: ScorePreferences = this.snapshot.preferences,
  ): void {
    this.snapshot = snapshotWith(this.snapshot, {
      visibleTimeline,
      position,
      expectedEvent: getExpectedEventAtPosition(visibleTimeline, position),
      preferences,
    });
    this.emit();
  }

  private filteredTimeline(
    document: ScoreDocument | null,
    handFocus: ScoreHandFocus,
  ): readonly ExpectedEvent[] {
    return document === null
      ? EMPTY_EVENTS
      : filterExpectedTimelineByHand(document.timeline, handFocus);
  }

  private updatePreferences(preferences: ScorePreferences): void {
    if (
      preferences.zoom === this.snapshot.preferences.zoom &&
      preferences.viewMode === this.snapshot.preferences.viewMode &&
      preferences.handFocus === this.snapshot.preferences.handFocus
    ) {
      return;
    }
    this.publish({ preferences });
    void this.persistPreferences(preferences);
  }

  private async persistPreferences(preferences: ScorePreferences): Promise<void> {
    try {
      await this.dependencies.preferences.save(preferences);
    } catch {
      if (!this.disposed) {
        this.publish({
          storageWarning:
            "Los cambios de vista funcionan, pero no se pudieron guardar localmente.",
        });
      }
    }
  }

  private scheduleNextPlaybackStep(): void {
    const { document, expectedEvent, position, visibleTimeline } = this.snapshot;
    if (
      !this.snapshot.isPlaying ||
      document === null ||
      expectedEvent === null ||
      position === null
    ) {
      return;
    }
    if (position.eventIndex >= visibleTimeline.length - 1) {
      this.stopPlayback();
      return;
    }

    const schedule = this.dependencies.schedule ?? defaultSchedule;
    this.cancelPlayback = schedule(() => {
      this.cancelPlayback = null;
      if (!this.snapshot.isPlaying || this.disposed) {
        return;
      }
      this.next();
      this.scheduleNextPlaybackStep();
    }, playbackDelay(document, expectedEvent));
  }

  private stopPlayback(): void {
    this.cancelPlayback?.();
    this.cancelPlayback = null;
    if (this.snapshot.isPlaying) {
      this.publish({ isPlaying: false });
    }
  }

  private isCurrent(operation: number): boolean {
    return !this.disposed && operation === this.operation;
  }

  private publish(patch: Partial<ScoreSessionSnapshot>): void {
    this.snapshot = snapshotWith(this.snapshot, patch);
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
