"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTheme } from "@/components/theme-store";
import {
  isScoreAbortError,
  runScoreOperation,
  SCORE_RENDERER_FACTORY_TIMEOUT_MS,
  SCORE_RENDERER_LOAD_TIMEOUT_MS,
  ScoreOperationTimeoutError,
  scoreLifecycleError,
  scoreLifecycleTrace,
} from "@/features/score/application/score-load-lifecycle";
import type {
  ExpectedEvent,
  Score,
  ScoreHandSelection,
} from "@/features/score/domain";
import { createOsmdScoreRenderer } from "@/features/score/infrastructure/osmd-score-renderer";
import type {
  ScoreRenderer,
  ScoreRendererFactory,
  ScoreRendererLayout,
  ScorePracticeRenderFeedback,
  ScoreRendererStatus,
} from "@/features/score/infrastructure/score-renderer";
import styles from "./osmd-score-view.module.css";

const RESIZE_DEBOUNCE_MS = 120;

interface ActiveRenderer {
  readonly renderer: ScoreRenderer;
  readonly scoreId: string;
  readonly surface: HTMLDivElement;
}

interface ViewState {
  readonly status: ScoreRendererStatus;
  readonly errorDetail: string | null;
  readonly renderedScore: Score | null;
  readonly unmappedNoteCount: number;
  readonly evaluationUnmappedNoteCount: number;
}

export interface ScorePracticeFeedbackSnapshot {
  readonly currentExpectedEventId: string | null;
  readonly correctNoteIds: readonly string[];
  readonly hasIncorrectScoreFeedback: boolean;
  readonly lastResult: { readonly type: string } | null;
}

export interface ScorePracticeFeedbackSource {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ScorePracticeFeedbackSnapshot;
  readonly getServerSnapshot: () => ScorePracticeFeedbackSnapshot;
}

export interface ScoreRendererWatchdogTimeouts {
  readonly factoryMs: number;
  readonly loadMs: number;
}

export interface OsmdScoreViewProps {
  readonly score: Score;
  readonly musicXml: string;
  readonly expectedEvent: ExpectedEvent | null;
  readonly zoomPercent: number;
  readonly hand: ScoreHandSelection;
  /** Test/alternate-renderer seam. Production uses the dynamic OSMD factory. */
  readonly rendererFactory?: ScoreRendererFactory;
  /** Test seam; production uses the bounded defaults from the score lifecycle. */
  readonly watchdogTimeouts?: Partial<ScoreRendererWatchdogTimeouts>;
  readonly onStatusChange?: (status: ScoreRendererStatus) => void;
  readonly feedbackSource?: ScorePracticeFeedbackSource;
}

const EMPTY_PRACTICE_FEEDBACK: ScorePracticeFeedbackSnapshot = Object.freeze({
  currentExpectedEventId: null,
  correctNoteIds: Object.freeze([]),
  hasIncorrectScoreFeedback: false,
  lastResult: null,
});

const subscribeToNoPracticeFeedback = (): (() => void) => () => undefined;
const getEmptyPracticeFeedback = (): ScorePracticeFeedbackSnapshot =>
  EMPTY_PRACTICE_FEEDBACK;

function rendererPracticeFeedback(
  expectedEvent: ExpectedEvent | null,
  snapshot: ScorePracticeFeedbackSnapshot,
): ScorePracticeRenderFeedback | null {
  if (
    expectedEvent === null ||
    snapshot.currentExpectedEventId !== expectedEvent.id ||
    snapshot.correctNoteIds.length === 0
  ) {
    return null;
  }
  return Object.freeze({
    expectedEventId: expectedEvent.id,
    correctNoteIds: Object.freeze([...snapshot.correctNoteIds]),
  });
}

function signalWasAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

const defaultRendererFactory: ScoreRendererFactory = async (input) => {
  // Keep the 1.3 MB UMD bundle outside the server graph and initial client
  // chunk. This function is invoked exclusively from the client effect below.
  const context = {
    scoreId: input.score.id,
    containerConnected: input.container.isConnected,
    containerWidth: input.container.getBoundingClientRect().width,
  };
  if (signalWasAborted(input.signal)) {
    scoreLifecycleTrace(
      "renderer-loading",
      "dynamic-import-cancelled-before-start",
      context,
    );
    throw new DOMException("Score renderer creation was cancelled", "AbortError");
  }
  scoreLifecycleTrace("renderer-loading", "dynamic-import-start", context);
  try {
    const runtime = await import("opensheetmusicdisplay");
    if (signalWasAborted(input.signal)) {
      throw new DOMException("Score renderer creation was cancelled", "AbortError");
    }
    scoreLifecycleTrace("renderer-loading", "dynamic-import-complete", context);
    return createOsmdScoreRenderer(runtime, input);
  } catch (error) {
    if (isScoreAbortError(error)) {
      scoreLifecycleTrace(
        "renderer-loading",
        "dynamic-import-cancelled",
        context,
      );
    } else {
      scoreLifecycleError(
        "renderer-loading",
        "dynamic-import-failed",
        error,
        context,
      );
    }
    throw error;
  }
};

function errorDetail(error: unknown): string {
  if (error instanceof ScoreOperationTimeoutError) {
    return error.stage === "renderer-loading"
      ? "El motor de partitura tardó demasiado en responder. Puedes reintentarlo."
      : "El renderizado tardó demasiado en responder. Puedes reintentarlo.";
  }
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : "OpenSheetMusicDisplay no pudo completar el renderizado.";
}

function disposeRenderer(
  renderer: ScoreRenderer,
  context: Readonly<Record<string, unknown>> = {},
): void {
  try {
    renderer.dispose();
  } catch (error) {
    scoreLifecycleError("error", "renderer-dispose-failed", error, context);
    // Cleanup must not strand the prior or next transactional surface if an
    // alternate renderer violates the port's idempotent-dispose contract.
  }
}

function scoreNoteNames(
  score: Score,
  event: ExpectedEvent | null,
): readonly string[] {
  if (event === null || event.scoreId !== score.id) {
    return [];
  }
  const requested = new Set(event.noteIds);
  const names: string[] = [];
  for (const measure of score.measures) {
    for (const scoreEvent of measure.events) {
      if (scoreEvent.kind === "note" && requested.has(scoreEvent.id)) {
        names.push(scoreEvent.displayName);
      }
    }
  }
  return names;
}

function scoreDescription(score: Score, event: ExpectedEvent | null): string {
  const composer = score.composer === null ? "" : `, de ${score.composer}`;
  const base = `Partitura ${score.title}${composer}. ${String(score.measures.length)} compases y ${String(score.staves.length)} pentagramas.`;
  if (event === null || event.scoreId !== score.id) {
    return base;
  }
  const names = scoreNoteNames(score, event);
  const expected = names.length === 0 ? "notas sin nombre" : names.join(", ");
  return `${base} Posición actual: compás ${event.displayMeasureNumber}, pulso ${String(event.beat)}. Esperado: ${expected}.`;
}

export function OsmdScoreView({
  score,
  musicXml,
  expectedEvent,
  zoomPercent,
  hand,
  rendererFactory,
  watchdogTimeouts,
  onStatusChange,
  feedbackSource,
}: OsmdScoreViewProps) {
  const theme = useTheme();
  const titleId = useId();
  const descriptionId = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const activeRendererRef = useRef<ActiveRenderer | null>(null);
  const generationRef = useRef(0);
  const expectedRef = useRef(expectedEvent);
  const practiceFeedback = useSyncExternalStore(
    feedbackSource?.subscribe ?? subscribeToNoPracticeFeedback,
    feedbackSource?.getSnapshot ?? getEmptyPracticeFeedback,
    feedbackSource?.getServerSnapshot ?? getEmptyPracticeFeedback,
  );
  const practiceFeedbackRef = useRef(practiceFeedback);
  const statusCallbackRef = useRef(onStatusChange);
  const layoutRef = useRef<ScoreRendererLayout>({
    zoomPercent,
    hand,
    theme,
  });
  expectedRef.current = expectedEvent;
  practiceFeedbackRef.current = practiceFeedback;
  layoutRef.current = { zoomPercent, hand, theme };
  statusCallbackRef.current = onStatusChange;

  const [viewState, setViewState] = useState<ViewState>({
    status: "renderer-loading",
    errorDetail: null,
    renderedScore: null,
    unmappedNoteCount: 0,
    evaluationUnmappedNoteCount: 0,
  });
  const [renderAttempt, setRenderAttempt] = useState(0);
  const factory = rendererFactory ?? defaultRendererFactory;
  const factoryTimeoutMs =
    watchdogTimeouts?.factoryMs ?? SCORE_RENDERER_FACTORY_TIMEOUT_MS;
  const loadTimeoutMs =
    watchdogTimeouts?.loadMs ?? SCORE_RENDERER_LOAD_TIMEOUT_MS;
  const notifyStatus = useCallback((status: ScoreRendererStatus): void => {
    statusCallbackRef.current?.(status);
  }, []);
  const handleImperativeError = useCallback(
    (event: string, error: unknown): void => {
      const active = activeRendererRef.current;
      scoreLifecycleError("error", event, error, {
        scoreId: active?.scoreId,
      });
      setViewState((current) => ({
        ...current,
        status: "error",
        errorDetail: errorDetail(error),
      }));
      notifyStatus("error");
    },
    [notifyStatus],
  );

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      const active = activeRendererRef.current;
      activeRendererRef.current = null;
      if (active !== null) {
        disposeRenderer(active.renderer, {
          scoreId: active.scoreId,
          reason: "view-unmount",
        });
      }
      active?.surface.remove();
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) {
      return;
    }

    const generation = generationRef.current + 1;
    generationRef.current = generation;
    const abortController = new AbortController();
    let cancelled = false;
    let committed = false;
    let pendingRenderer: ScoreRenderer | null = null;
    let pendingRendererDisposed = false;
    const context = {
      generation,
      scoreId: score.id,
      xmlLength: musicXml.length,
    };
    const isCurrent = (): boolean =>
      !cancelled && generationRef.current === generation;
    const disposePendingRenderer = (): void => {
      if (pendingRenderer === null || pendingRendererDisposed) {
        return;
      }
      pendingRendererDisposed = true;
      disposeRenderer(pendingRenderer, {
        ...context,
        reason: "pending-renderer-cleanup",
      });
    };
    const stagingSurface = document.createElement("div");
    stagingSurface.className = `${styles.surface} ${styles.staging}`;
    stagingSurface.dataset.scoreRenderSurface = "staging";
    stagingSurface.setAttribute("aria-hidden", "true");
    host.append(stagingSurface);
    setViewState((current) => ({
      ...current,
      status: "renderer-loading",
      errorDetail: null,
      unmappedNoteCount: 0,
      evaluationUnmappedNoteCount: 0,
    }));
    notifyStatus("renderer-loading");
    scoreLifecycleTrace("renderer-loading", "view-attempt-start", {
      ...context,
      hostConnected: host.isConnected,
      containerConnected: stagingSurface.isConnected,
      containerWidth: stagingSurface.getBoundingClientRect().width,
    });

    void (async () => {
      try {
        const factoryOperation = Promise.resolve().then(() =>
          factory({
            container: stagingSurface,
            score,
            layout: layoutRef.current,
            signal: abortController.signal,
          }),
        );
        const renderer = await runScoreOperation(factoryOperation, {
          stage: "renderer-loading",
          timeoutMs: factoryTimeoutMs,
          signal: abortController.signal,
          onTimeout: () => abortController.abort(),
          onLateResolve: (lateRenderer) =>
            disposeRenderer(lateRenderer, {
              ...context,
              reason: "late-factory-resolution",
            }),
        });
        pendingRenderer = renderer;
        if (!isCurrent()) {
          disposePendingRenderer();
          stagingSurface.remove();
          return;
        }
        setViewState((current) => ({
          ...current,
          status: "rendering",
          errorDetail: null,
        }));
        notifyStatus("rendering");
        scoreLifecycleTrace("rendering", "view-render-start", context);

        const result = await runScoreOperation(renderer.load(musicXml), {
          stage: "rendering",
          timeoutMs: loadTimeoutMs,
          signal: abortController.signal,
          onTimeout: () => {
            abortController.abort();
            disposePendingRenderer();
          },
        });
        if (!isCurrent()) {
          disposePendingRenderer();
          stagingSurface.remove();
          return;
        }

        // Apply any layout changes made while OSMD was loading, then prepare
        // the expected marker before replacing the last known-good surface.
        renderer.updateLayout(layoutRef.current);
        const latestExpected = expectedRef.current;
        renderer.setExpected(
          latestExpected?.scoreId === score.id ? latestExpected : null,
        );
        const initialFeedback = rendererPracticeFeedback(
          latestExpected?.scoreId === score.id ? latestExpected : null,
          practiceFeedbackRef.current,
        );
        const initialFeedbackResult = renderer.setPracticeFeedback(initialFeedback);
        if (
          !host.isConnected ||
          !stagingSurface.isConnected ||
          !host.contains(stagingSurface)
        ) {
          throw new Error("The score renderer container was detached before commit");
        }
        if (stagingSurface.querySelector("svg") === null) {
          throw new Error("The score renderer completed without an SVG surface");
        }

        const oldActive = activeRendererRef.current;
        if (styles.staging !== undefined) {
          stagingSurface.classList.remove(styles.staging);
        }
        stagingSurface.dataset.scoreRenderSurface = "active";
        activeRendererRef.current = {
          renderer,
          scoreId: score.id,
          surface: stagingSurface,
        };
        committed = true;
        if (oldActive !== null) {
          disposeRenderer(oldActive.renderer, {
            ...context,
            replacedScoreId: oldActive.scoreId,
            reason: "successful-transactional-replacement",
          });
        }
        oldActive?.surface.remove();

        setViewState({
          status: "ready",
          errorDetail: null,
          renderedScore: score,
          unmappedNoteCount: result.unmappedNoteIds.length,
          evaluationUnmappedNoteCount: initialFeedbackResult.unmappedNoteIds.filter(
            (noteId) => initialFeedback?.correctNoteIds.includes(noteId) === true,
          ).length,
        });
        notifyStatus("ready");
        scoreLifecycleTrace("ready", "view-render-committed", {
          ...context,
          mappedNoteCount: result.mappedNoteCount,
          unmappedNoteCount: result.unmappedNoteIds.length,
        });
      } catch (error) {
        if (!isCurrent()) {
          return;
        }
        disposePendingRenderer();
        stagingSurface.remove();
        scoreLifecycleError("error", "view-render-failed", error, context);
        setViewState((current) => ({
          ...current,
          status: "error",
          errorDetail: errorDetail(error),
          unmappedNoteCount: 0,
          evaluationUnmappedNoteCount: 0,
        }));
        notifyStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
      if (!committed) {
        disposePendingRenderer();
        stagingSurface.remove();
      }
    };
  }, [
    factory,
    factoryTimeoutMs,
    loadTimeoutMs,
    musicXml,
    notifyStatus,
    renderAttempt,
    score,
  ]);

  useEffect(() => {
    const active = activeRendererRef.current;
    if (active === null) {
      return;
    }
    try {
      active.renderer.updateLayout({
        zoomPercent,
        hand,
        theme,
      });
    } catch (error) {
      handleImperativeError("layout-update-failed", error);
    }
  }, [hand, handleImperativeError, theme, zoomPercent]);

  useEffect(() => {
    const active = activeRendererRef.current;
    if (active === null) {
      return;
    }
    try {
      active.renderer.setExpected(
        expectedEvent?.scoreId === active.scoreId ? expectedEvent : null,
      );
      active.renderer.setPracticeFeedback(
        rendererPracticeFeedback(
          expectedEvent?.scoreId === active.scoreId ? expectedEvent : null,
          practiceFeedbackRef.current,
        ),
      );
    } catch (error) {
      handleImperativeError("expected-marker-update-failed", error);
    }
  }, [expectedEvent, handleImperativeError]);

  useEffect(() => {
    const active = activeRendererRef.current;
    if (active === null) {
      return;
    }
    try {
      const renderedExpected =
        expectedEvent?.scoreId === active.scoreId ? expectedEvent : null;
      const feedback = rendererPracticeFeedback(
        renderedExpected,
        practiceFeedback,
      );
      const result = active.renderer.setPracticeFeedback(feedback);
      const correctIds = new Set(feedback?.correctNoteIds ?? []);
      const evaluationUnmappedNoteCount = result.unmappedNoteIds.filter(
        (noteId) => correctIds.has(noteId),
      ).length;
      setViewState((current) =>
        current.evaluationUnmappedNoteCount === evaluationUnmappedNoteCount
          ? current
          : { ...current, evaluationUnmappedNoteCount },
      );
    } catch (error) {
      handleImperativeError("practice-feedback-update-failed", error);
    }
  }, [expectedEvent, handleImperativeError, practiceFeedback]);

  useEffect(() => {
    const host = hostRef.current;
    if (host === null || typeof ResizeObserver === "undefined") {
      return;
    }

    let lastWidth = host.getBoundingClientRect().width;
    let resizeTimeout: ReturnType<typeof setTimeout> | null = null;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? host.getBoundingClientRect().width;
      if (Math.abs(width - lastWidth) < 1) {
        return;
      }
      lastWidth = width;
      if (resizeTimeout !== null) {
        clearTimeout(resizeTimeout);
      }
      resizeTimeout = setTimeout(() => {
        const active = activeRendererRef.current;
        if (active === null) {
          return;
        }
        try {
          active.renderer.resize();
        } catch (error) {
          handleImperativeError("resize-failed", error);
        }
      }, RESIZE_DEBOUNCE_MS);
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      if (resizeTimeout !== null) {
        clearTimeout(resizeTimeout);
      }
    };
  }, [handleImperativeError]);

  const renderedScore = viewState.renderedScore ?? score;
  const renderedExpected =
    expectedEvent?.scoreId === renderedScore.id ? expectedEvent : null;
  const expectedNames = useMemo(
    () => scoreNoteNames(renderedScore, renderedExpected),
    [renderedExpected, renderedScore],
  );
  const description = scoreDescription(renderedScore, renderedExpected);
  const isBusy =
    viewState.status === "renderer-loading" || viewState.status === "rendering";
  const evaluationState = practiceFeedback.hasIncorrectScoreFeedback
    ? "incorrect"
    : practiceFeedback.correctNoteIds.length > 0
      ? practiceFeedback.lastResult?.type === "correct"
        ? "correct"
        : "partial"
      : "idle";

  return (
    <section
      className={styles.root}
      data-testid="score-renderer"
      data-render-state={viewState.status}
      data-current-event-id={renderedExpected?.id}
      data-evaluation-state={evaluationState}
    >
      <div
        className={styles.figure}
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={isBusy}
        tabIndex={0}
      >
        <span className={styles.srOnly} id={titleId}>
          Partitura: {renderedScore.title}
        </span>
        <span className={styles.srOnly} id={descriptionId}>
          {description}
        </span>
        <div className={styles.canvasHost} ref={hostRef} aria-hidden="true" />

        {isBusy ? (
          <div className={styles.status} role="status" aria-live="polite">
            <span className={styles.spinner} aria-hidden="true" />
            {viewState.status === "renderer-loading"
              ? "Cargando el motor de partitura…"
              : "Preparando la partitura…"}
          </div>
        ) : null}

        {viewState.status === "ready" ? (
          <span className={styles.srOnly} role="status" aria-live="polite">
            Partitura lista.
          </span>
        ) : null}
      </div>

      {viewState.status === "error" ? (
        <div className={`${styles.status} ${styles.error} ${styles.errorPanel}`} role="alert">
          <span aria-hidden="true">!</span>
          <span className={styles.errorContent}>
            <strong>No pudimos mostrar esta partitura.</strong>
            <span>{viewState.errorDetail}</span>
            {viewState.renderedScore !== null ? (
              <span>
                La partitura anterior sigue visible. Reintenta antes de navegar.
              </span>
            ) : null}
            <button
              className={styles.retryButton}
              type="button"
              onClick={() => setRenderAttempt((attempt) => attempt + 1)}
            >
              Reintentar
            </button>
          </span>
        </div>
      ) : null}

      {viewState.unmappedNoteCount > 0 ? (
        <p className={styles.warning} role="status">
          La partitura se mostró, pero {String(viewState.unmappedNoteCount)} notas no pudieron vincularse de forma segura con el renderer.
        </p>
      ) : null}

      {viewState.evaluationUnmappedNoteCount > 0 ? (
        <p className={`${styles.warning} ${styles.mappingWarning}`} role="status">
          Evaluación correcta; mapping visual no disponible para {String(viewState.evaluationUnmappedNoteCount)} nota(s).
        </p>
      ) : null}

      {practiceFeedback.hasIncorrectScoreFeedback ? (
        <p className={styles.incorrectIndicator} data-testid="score-incorrect-indicator">
          <strong aria-hidden="true">×</strong>
          Ataque incorrecto · la nota esperada no cambia.
        </p>
      ) : null}

      {renderedExpected !== null ? (
        <p className={styles.expectedSummary} data-testid="score-expected-summary">
          <span className={styles.expectedMarker} aria-hidden="true" />
          <span>
            Esperado · compás {renderedExpected.displayMeasureNumber}, pulso {String(renderedExpected.beat)}
            {expectedNames.length > 0 ? ` · ${expectedNames.join(" + ")}` : ""}
          </span>
        </p>
      ) : null}
    </section>
  );
}
