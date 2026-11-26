import {
  DEFAULT_SCORE_PREFERENCES,
  type ScoreHandFocus,
  type ScorePreferences,
  type ScorePreferencesRepository,
  type ScoreViewMode,
  type ScoreZoom,
} from "@/features/score/application/score-preferences";
import {
  fetchBuiltInScore,
  getBuiltInScore,
  type BuiltInScoreDefinition,
} from "@/features/score/application/built-in-scores";
import {
  runScoreOperation,
  SCORE_PREFERENCES_TIMEOUT_MS,
  SCORE_SOURCE_TIMEOUT_MS,
  scoreLifecycleError,
  scoreLifecycleTrace,
  type ScoreLifecycleStage,
} from "@/features/score/application/score-load-lifecycle";
import {
  buildExpectedTimeline,
  createInitialScorePosition,
  filterExpectedTimelineByHand,
  getExpectedEventAtPosition,
  moveToMeasure,
  moveToExpectedEventIndex,
  moveToNextExpectedEvent,
  moveToNextMeasure,
  moveToPreviousExpectedEvent,
  moveToPreviousMeasure,
  type CurrentScorePosition,
  type ExpectedEvent,
  type Score,
} from "@/features/score/domain";
import type { ScoreFileReadOptions } from "@/features/score/infrastructure/score-file-reader";
import { SCORE_CONVERSION_TIMEOUT_MS } from "@/features/score/infrastructure/score-file-format";

export type ScoreSessionStatus = Extract<
  ScoreLifecycleStage,
  | "idle"
  | "fetching"
  | "validating"
  | "converting"
  | "parsing"
  | "preparing"
  | "ready"
  | "error"
>;

export type ScorePreparationStatus = Extract<
  ScoreSessionStatus,
  "fetching" | "validating" | "converting" | "parsing" | "preparing"
>;

export function isScorePreparing(
  status: ScoreSessionStatus,
): status is ScorePreparationStatus {
  return (
    status === "fetching" ||
    status === "validating" ||
    status === "converting" ||
    status === "parsing" ||
    status === "preparing"
  );
}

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

/** Inclusive zero-based measure indices. Display numbers may include pickups. */
export interface ScorePracticeRange {
  readonly startMeasure: number;
  readonly endMeasure: number;
}

export interface ScoreSessionSnapshot {
  readonly status: ScoreSessionStatus;
  readonly document: ScoreDocument | null;
  readonly selectedBuiltInId: BuiltInScoreDefinition["id"] | null;
  readonly requestedBuiltInId: BuiltInScoreDefinition["id"] | null;
  readonly visibleTimeline: readonly ExpectedEvent[];
  readonly range: ScorePracticeRange | null;
  readonly position: CurrentScorePosition | null;
  readonly expectedEvent: ExpectedEvent | null;
  /** Monotonic command revision, including navigation that keeps the same target. */
  readonly navigationRevision: number;
  readonly preferences: ScorePreferences;
  readonly importError: ScoreSessionError | null;
  readonly storageWarning: string | null;
  readonly isPlaying: boolean;
  readonly retryAvailable: boolean;
}

export interface ScoreSessionDependencies {
  readonly preferences: ScorePreferencesRepository;
  readonly parse: (xml: string, sourceName: string) => Score;
  readonly readFile: (file: File, options?: ScoreFileReadOptions) => Promise<string>;
  readonly loadBuiltIn?: (
    definition: BuiltInScoreDefinition,
    signal?: AbortSignal,
  ) => Promise<string>;
  readonly schedule?: (callback: () => void, delayMs: number) => () => void;
  readonly preferencesTimeoutMs?: number;
  readonly sourceTimeoutMs?: number;
  readonly importTimeoutMs?: number;
}

type StoreListener = () => void;

const EMPTY_EVENTS: readonly ExpectedEvent[] = Object.freeze([]);

const SERVER_SNAPSHOT: ScoreSessionSnapshot = Object.freeze({
  status: "idle",
  document: null,
  selectedBuiltInId: null,
  requestedBuiltInId: null,
  visibleTimeline: EMPTY_EVENTS,
  range: null,
  position: null,
  expectedEvent: null,
  navigationRevision: 0,
  preferences: DEFAULT_SCORE_PREFERENCES,
  importError: null,
  storageWarning: null,
  isPlaying: false,
  retryAvailable: false,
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
        : kind === "catalog"
          ? "No pudimos preparar esta partitura."
          : "No pudimos interpretar esta partitura MusicXML.",
    detail:
      typeof candidate?.message === "string"
        ? candidate.message
        : "Unknown MusicXML loading error",
  });
}

type RetryRequest =
  | Readonly<{
      kind: "built-in";
      id: BuiltInScoreDefinition["id"];
    }>
  | Readonly<{
      kind: "import";
      file: File;
    }>;

interface PendingOperation {
  readonly id: number;
  readonly controller: AbortController;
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
  private lifecycle = 0;
  private started = false;
  private preferencesLoaded = false;
  private startPromise: Promise<void> | null = null;
  private startAbortController: AbortController | null = null;
  private disposed = false;
  private pendingOperation: PendingOperation | null = null;
  private retryRequest: RetryRequest | null = null;
  private cancelPlayback: (() => void) | null = null;

  constructor(private readonly dependencies: ScoreSessionDependencies) {}

  readonly subscribe = (listener: StoreListener): (() => void) => {
    if (this.disposed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): ScoreSessionSnapshot => this.snapshot;
  readonly getServerSnapshot = (): ScoreSessionSnapshot => SERVER_SNAPSHOT;

  initialize(): Promise<void> {
    return this.start();
  }

  start(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (this.started) {
      return this.startPromise ?? Promise.resolve();
    }

    this.started = true;
    const lifecycle = ++this.lifecycle;
    scoreLifecycleTrace(this.snapshot.status, "session:start", { lifecycle });

    if (this.preferencesLoaded) {
      return Promise.resolve();
    }

    const startAbortController = new AbortController();
    this.startAbortController = startAbortController;
    const startPromise = this.restorePreferences(
      lifecycle,
      startAbortController.signal,
    );
    this.startPromise = startPromise;
    void startPromise.finally(() => {
      if (this.startPromise === startPromise) {
        this.startPromise = null;
      }
      if (this.startAbortController === startAbortController) {
        this.startAbortController = null;
      }
    });
    return startPromise;
  }

  stop(): void {
    if (this.disposed || !this.started) {
      return;
    }

    this.started = false;
    this.lifecycle += 1;
    this.startAbortController?.abort();
    this.startAbortController = null;
    this.cancelPendingOperation();
    this.stopPlayback();
    if (isScorePreparing(this.snapshot.status)) {
      this.publish({
        status: this.snapshot.document === null ? "idle" : "ready",
        requestedBuiltInId: null,
        retryAvailable: false,
      });
    }
    scoreLifecycleTrace(this.snapshot.status, "session:stop", {
      lifecycle: this.lifecycle,
    });
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.stop();
    this.cancelPendingOperation();
    this.disposed = true;
    this.lifecycle += 1;
    this.listeners.clear();
    scoreLifecycleTrace(this.snapshot.status, "session:dispose", {
      lifecycle: this.lifecycle,
    });
  }

  async loadBuiltIn(id: string): Promise<void> {
    await this.start();
    if (!this.canRunOperations()) {
      return;
    }
    const definition = getBuiltInScore(id);
    if (definition === null) {
      this.retryRequest = null;
      this.fail(new Error(`Unknown built-in score: ${id}`), "catalog");
      return;
    }

    this.retryRequest = Object.freeze({ kind: "built-in", id: definition.id });
    const pending = this.beginOperation();
    this.stopPlayback();
    this.transition("fetching", {
      requestedBuiltInId: definition.id,
      importError: null,
      retryAvailable: false,
    }, {
      operation: pending.id,
      score: definition.id,
      path: definition.path,
    });
    const startedAt = Date.now();
    try {
      const loader = this.dependencies.loadBuiltIn ?? fetchBuiltInScore;
      const xml = await runScoreOperation(
        loader(definition, pending.controller.signal),
        {
          stage: "fetching",
          timeoutMs: this.dependencies.sourceTimeoutMs ?? SCORE_SOURCE_TIMEOUT_MS,
          signal: pending.controller.signal,
          onTimeout: () => pending.controller.abort(),
        },
      );
      if (!this.isCurrent(pending.id)) {
        return;
      }
      this.transition("validating", {}, {
        operation: pending.id,
        score: definition.id,
        xmlLength: xml.length,
        elapsedMs: Date.now() - startedAt,
      });
      this.assertSource(xml);
      scoreLifecycleTrace("validating", "source:complete", {
        operation: pending.id,
        score: definition.id,
        xmlLength: xml.length,
        elapsedMs: Date.now() - startedAt,
      });
      this.parseAndCommit(
        xml,
        definition.title,
        `built-in:${definition.id}`,
        definition.id,
        pending.id,
      );
    } catch (error) {
      if (this.isCurrent(pending.id)) {
        this.fail(error, "catalog");
      }
    } finally {
      this.finishOperation(pending);
    }
  }

  async importFile(file: File): Promise<void> {
    await this.start();
    if (!this.canRunOperations()) {
      return;
    }
    this.retryRequest = Object.freeze({ kind: "import", file });
    const pending = this.beginOperation();
    this.stopPlayback();
    this.transition("validating", {
      requestedBuiltInId: null,
      importError: null,
      retryAvailable: false,
    }, {
      operation: pending.id,
      file: file.name,
      bytes: file.size,
    });
    const startedAt = Date.now();
    try {
      const xml = await runScoreOperation(this.dependencies.readFile(file, {
        signal: pending.controller.signal,
        onConverting: () => {
          if (this.isCurrent(pending.id)) this.transition("converting", {}, { operation: pending.id });
        },
      }), {
        stage: "validating",
        timeoutMs: this.dependencies.importTimeoutMs ?? SCORE_CONVERSION_TIMEOUT_MS + 10_000,
        signal: pending.controller.signal,
        onTimeout: () => pending.controller.abort(),
      });
      if (!this.isCurrent(pending.id)) {
        return;
      }
      this.assertSource(xml);
      scoreLifecycleTrace("validating", "source:complete", {
        operation: pending.id,
        file: file.name,
        xmlLength: xml.length,
        elapsedMs: Date.now() - startedAt,
      });
      this.parseAndCommit(xml, file.name, `file:${file.name}`, null, pending.id);
    } catch (error) {
      if (this.isCurrent(pending.id)) {
        this.fail(error, "import");
      }
    } finally {
      this.finishOperation(pending);
    }
  }

  async retry(): Promise<void> {
    if (this.retryRequest?.kind === "built-in") {
      await this.loadBuiltIn(this.retryRequest.id);
    } else if (this.retryRequest?.kind === "import") {
      await this.importFile(this.retryRequest.file);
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

  restart(): void {
    if (this.disposed || !this.started) {
      return;
    }
    this.stopPlayback();
    this.publishNavigation(
      this.snapshot.visibleTimeline,
      createInitialScorePosition(this.snapshot.visibleTimeline),
    );
  }

  /** Select a musical fragment without editing the source or its note IDs. */
  setPracticeRange(range: ScorePracticeRange | null): void {
    const document = this.snapshot.document;
    if (this.disposed || !this.started || document === null) return;
    let normalized: ScorePracticeRange | null = null;
    if (range !== null) {
      const last = Math.max(0, document.score.measures.length - 1);
      const clamp = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(last, Math.trunc(value))) : 0;
      const start = clamp(range.startMeasure);
      const end = clamp(range.endMeasure);
      normalized = Object.freeze({ startMeasure: Math.min(start, end), endMeasure: Math.max(start, end) });
    }
    if (normalized?.startMeasure === this.snapshot.range?.startMeasure &&
        normalized?.endMeasure === this.snapshot.range?.endMeasure) return;
    this.stopPlayback();
    const timeline = this.filteredTimeline(document, this.snapshot.preferences.handFocus, normalized);
    const position = createInitialScorePosition(timeline) ??
      moveToMeasure(document.score, timeline, normalized?.startMeasure ?? 0);
    this.publishNavigation(timeline, position, this.snapshot.preferences, normalized);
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

  /**
   * Moves the imperative playhead to one timeline event. Unlike manual
   * navigation commands this is idempotent so a clock wake-up cannot publish
   * the same cursor position repeatedly.
   */
  goToExpectedEventIndex(eventIndex: number): void {
    if (this.disposed || !this.started) {
      return;
    }
    const timeline = this.snapshot.visibleTimeline;
    const position = moveToExpectedEventIndex(timeline, eventIndex);
    if (
      position?.eventId === this.snapshot.position?.eventId &&
      position?.eventIndex === this.snapshot.position?.eventIndex
    ) {
      return;
    }
    this.publishNavigation(timeline, position);
  }

  togglePlayback(): void {
    if (this.disposed || !this.started) {
      return;
    }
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
    if (this.disposed) {
      return;
    }
    this.updatePreferences({ ...this.snapshot.preferences, zoom });
  }

  setViewMode(viewMode: ScoreViewMode): void {
    if (this.disposed) {
      return;
    }
    this.updatePreferences({ ...this.snapshot.preferences, viewMode });
  }

  setHandFocus(handFocus: ScoreHandFocus): void {
    if (this.disposed) {
      return;
    }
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
      // A hand can rest for this entire measure (for example the first reply
      // in Paseo de cinco notas). Select its next real attack, within the
      // already filtered fragment, instead of leaving an unevaluable cursor.
      if (position?.eventId === null && visibleTimeline.length > 0) {
        const nextIndex = visibleTimeline.findIndex(event => event.measureIndex >= (previous?.measureIndex ?? 0));
        position = moveToExpectedEventIndex(visibleTimeline, nextIndex >= 0 ? nextIndex : visibleTimeline.length - 1);
      }
    }

    this.publishNavigation(visibleTimeline, position, preferences);
    void this.persistPreferences(preferences);
  }

  private parseAndCommit(
    xml: string,
    sourceName: string,
    key: string,
    builtInId: BuiltInScoreDefinition["id"] | null,
    operation: number,
  ): void {
    if (!this.isCurrent(operation)) {
      return;
    }
    this.transition("parsing", {}, {
      operation,
      sourceName,
      xmlLength: xml.length,
    });
    const score = this.dependencies.parse(xml, sourceName);
    if (!this.isCurrent(operation)) {
      return;
    }
    this.transition("preparing", {}, {
      operation,
      scoreId: score.id,
      measures: score.measures.length,
    });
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
      null,
    );
    const position = createInitialScorePosition(visibleTimeline);
    this.retryRequest = null;
    this.snapshot = Object.freeze({
      ...this.snapshot,
      status: "ready",
      document,
      selectedBuiltInId: builtInId,
      requestedBuiltInId: null,
      visibleTimeline,
      range: null,
      position,
      expectedEvent: getExpectedEventAtPosition(visibleTimeline, position),
      navigationRevision: this.snapshot.navigationRevision + 1,
      importError: null,
      isPlaying: false,
      retryAvailable: false,
    });
    this.emit();
    scoreLifecycleTrace("ready", "domain:committed", {
      operation,
      scoreId: score.id,
      measures: score.measures.length,
      events: timeline.length,
      firstExpectedMidi: timeline[0]?.midiNumbers.join(",") ?? null,
    });
  }

  private fail(error: unknown, kind: ScoreSessionError["kind"]): void {
    scoreLifecycleError("error", "operation:failed", error, {
      kind,
      previousScore: this.snapshot.document?.score.id ?? null,
    });
    this.publish({
      status: this.snapshot.document === null ? "error" : "ready",
      importError: toSessionError(error, kind),
      requestedBuiltInId:
        this.snapshot.document === null
          ? this.snapshot.requestedBuiltInId
          : null,
      isPlaying: false,
      retryAvailable: this.retryRequest !== null,
    });
  }

  private move(
    mover: (
      document: ScoreDocument,
      timeline: readonly ExpectedEvent[],
      position: CurrentScorePosition | null,
    ) => CurrentScorePosition | null,
  ): void {
    if (this.disposed || !this.started) {
      return;
    }
    const document = this.snapshot.document;
    if (document === null) {
      return;
    }
    let position = mover(
      document,
      this.snapshot.visibleTimeline,
      this.snapshot.position,
    );
    const range = this.snapshot.range;
    if (range !== null && position !== null) {
      const boundedMeasure = Math.max(range.startMeasure, Math.min(range.endMeasure, position.measureIndex));
      if (boundedMeasure !== position.measureIndex) {
        position = moveToMeasure(document.score, this.snapshot.visibleTimeline, boundedMeasure);
      }
    }
    this.publishNavigation(this.snapshot.visibleTimeline, position);
  }

  private publishNavigation(
    visibleTimeline: readonly ExpectedEvent[],
    position: CurrentScorePosition | null,
    preferences: ScorePreferences = this.snapshot.preferences,
    range: ScorePracticeRange | null = this.snapshot.range,
  ): void {
    this.snapshot = snapshotWith(this.snapshot, {
      visibleTimeline,
      range,
      position,
      expectedEvent: getExpectedEventAtPosition(visibleTimeline, position),
      navigationRevision: this.snapshot.navigationRevision + 1,
      preferences,
    });
    this.emit();
  }

  private filteredTimeline(
    document: ScoreDocument | null,
    handFocus: ScoreHandFocus,
    range: ScorePracticeRange | null = this.snapshot.range,
  ): readonly ExpectedEvent[] {
    const timeline = document === null
      ? EMPTY_EVENTS
      : filterExpectedTimelineByHand(document.timeline, handFocus);
    return range === null ? timeline : Object.freeze(timeline.filter(event =>
      event.measureIndex >= range.startMeasure && event.measureIndex <= range.endMeasure));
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
      !this.started ||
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
      if (!this.snapshot.isPlaying || !this.started || this.disposed) {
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

  private async restorePreferences(
    lifecycle: number,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const preferences = await runScoreOperation(
        this.dependencies.preferences.get(),
        {
          stage: "idle",
          timeoutMs:
            this.dependencies.preferencesTimeoutMs ??
            SCORE_PREFERENCES_TIMEOUT_MS,
          signal,
        },
      );
      if (this.isLifecycleCurrent(lifecycle)) {
        this.preferencesLoaded = true;
        this.publish({ preferences });
        scoreLifecycleTrace(this.snapshot.status, "preferences:restored", {
          lifecycle,
        });
      }
    } catch (error) {
      if (this.isLifecycleCurrent(lifecycle)) {
        this.preferencesLoaded = true;
        this.publish({
          storageWarning:
            "Las preferencias de partitura no se pudieron restaurar; esta sesión seguirá funcionando.",
        });
        scoreLifecycleError(
          this.snapshot.status,
          "preferences:restore-failed",
          error,
          { lifecycle },
        );
      }
    }
  }

  private isLifecycleCurrent(lifecycle: number): boolean {
    return this.started && !this.disposed && lifecycle === this.lifecycle;
  }

  private canRunOperations(): boolean {
    return this.started && !this.disposed;
  }

  private beginOperation(): PendingOperation {
    this.cancelPendingOperation();
    const pending = Object.freeze({
      id: ++this.operation,
      controller: new AbortController(),
    });
    this.pendingOperation = pending;
    return pending;
  }

  private cancelPendingOperation(): void {
    const pending = this.pendingOperation;
    this.pendingOperation = null;
    if (pending !== null) {
      pending.controller.abort();
    }
    this.operation += 1;
  }

  private finishOperation(pending: PendingOperation): void {
    if (this.pendingOperation === pending) {
      this.pendingOperation = null;
    }
  }

  private assertSource(xml: string): void {
    if (xml.trim().length === 0) {
      throw Object.assign(new Error("MusicXML source is empty"), {
        code: "EMPTY_MUSICXML",
      });
    }
  }

  private transition(
    status: ScorePreparationStatus,
    patch: Partial<ScoreSessionSnapshot>,
    context: Readonly<Record<string, unknown>>,
  ): void {
    this.publish({ ...patch, status });
    scoreLifecycleTrace(status, "stage", context);
  }

  private isCurrent(operation: number): boolean {
    return (
      this.started &&
      !this.disposed &&
      operation === this.operation &&
      this.pendingOperation?.id === operation
    );
  }

  private publish(patch: Partial<ScoreSessionSnapshot>): void {
    if (this.disposed) {
      return;
    }
    this.snapshot = snapshotWith(this.snapshot, patch);
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
