"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTheme } from "@/components/theme-store";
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
} from "@/features/score/infrastructure/score-renderer";
import styles from "./osmd-score-view.module.css";

const RESIZE_DEBOUNCE_MS = 120;

interface ActiveRenderer {
  readonly renderer: ScoreRenderer;
  readonly scoreId: string;
  readonly surface: HTMLDivElement;
}

interface ViewState {
  readonly status: "loading" | "ready" | "error";
  readonly errorDetail: string | null;
  readonly renderedScore: Score | null;
  readonly unmappedNoteCount: number;
}

export interface OsmdScoreViewProps {
  readonly score: Score;
  readonly musicXml: string;
  readonly expectedEvent: ExpectedEvent | null;
  readonly zoomPercent: number;
  readonly hand: ScoreHandSelection;
  /** Test/alternate-renderer seam. Production uses the dynamic OSMD factory. */
  readonly rendererFactory?: ScoreRendererFactory;
}

const defaultRendererFactory: ScoreRendererFactory = async (input) => {
  // Keep the 1.3 MB UMD bundle outside the server graph and initial client
  // chunk. This function is invoked exclusively from the client effect below.
  const runtime = await import("opensheetmusicdisplay");
  return createOsmdScoreRenderer(runtime, input);
};

function errorDetail(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : "OpenSheetMusicDisplay no pudo completar el renderizado.";
}

function disposeRenderer(renderer: ScoreRenderer): void {
  try {
    renderer.dispose();
  } catch {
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
}: OsmdScoreViewProps) {
  const theme = useTheme();
  const titleId = useId();
  const descriptionId = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const activeRendererRef = useRef<ActiveRenderer | null>(null);
  const generationRef = useRef(0);
  const expectedRef = useRef(expectedEvent);
  const layoutRef = useRef<ScoreRendererLayout>({
    zoomPercent,
    hand,
    theme,
  });
  expectedRef.current = expectedEvent;
  layoutRef.current = { zoomPercent, hand, theme };

  const [viewState, setViewState] = useState<ViewState>({
    status: "loading",
    errorDetail: null,
    renderedScore: null,
    unmappedNoteCount: 0,
  });
  const factory = rendererFactory ?? defaultRendererFactory;

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      const active = activeRendererRef.current;
      activeRendererRef.current = null;
      if (active !== null) {
        disposeRenderer(active.renderer);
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
    let cancelled = false;
    let committed = false;
    let pendingRenderer: ScoreRenderer | null = null;
    let pendingRendererDisposed = false;
    const disposePendingRenderer = (): void => {
      if (pendingRenderer === null || pendingRendererDisposed) {
        return;
      }
      pendingRendererDisposed = true;
      disposeRenderer(pendingRenderer);
    };
    const stagingSurface = document.createElement("div");
    stagingSurface.className = `${styles.surface} ${styles.staging}`;
    stagingSurface.dataset.scoreRenderSurface = "staging";
    stagingSurface.setAttribute("aria-hidden", "true");
    host.append(stagingSurface);
    setViewState((current) => ({
      ...current,
      status: "loading",
      errorDetail: null,
      unmappedNoteCount: 0,
    }));

    void (async () => {
      try {
        const renderer = await factory({
          container: stagingSurface,
          score,
          layout: layoutRef.current,
        });
        pendingRenderer = renderer;
        if (cancelled || generationRef.current !== generation) {
          disposePendingRenderer();
          stagingSurface.remove();
          return;
        }
        const result = await renderer.load(musicXml);
        if (cancelled || generationRef.current !== generation) {
          disposePendingRenderer();
          stagingSurface.remove();
          return;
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
          disposeRenderer(oldActive.renderer);
        }
        oldActive?.surface.remove();

        const latestExpected = expectedRef.current;
        renderer.setExpected(
          latestExpected?.scoreId === score.id ? latestExpected : null,
        );
        setViewState({
          status: "ready",
          errorDetail: null,
          renderedScore: score,
          unmappedNoteCount: result.unmappedNoteIds.length,
        });
      } catch (error) {
        if (cancelled || generationRef.current !== generation) {
          return;
        }
        disposePendingRenderer();
        stagingSurface.remove();
        setViewState((current) => ({
          ...current,
          status: "error",
          errorDetail: errorDetail(error),
          unmappedNoteCount: 0,
        }));
      }
    })();

    return () => {
      cancelled = true;
      if (!committed) {
        disposePendingRenderer();
        stagingSurface.remove();
      }
    };
  }, [factory, musicXml, score]);

  useEffect(() => {
    activeRendererRef.current?.renderer.updateLayout({
      zoomPercent,
      hand,
      theme,
    });
  }, [hand, theme, zoomPercent]);

  useEffect(() => {
    const active = activeRendererRef.current;
    if (active === null) {
      return;
    }
    active.renderer.setExpected(
      expectedEvent?.scoreId === active.scoreId ? expectedEvent : null,
    );
  }, [expectedEvent]);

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
        activeRendererRef.current?.renderer.resize();
      }, RESIZE_DEBOUNCE_MS);
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      if (resizeTimeout !== null) {
        clearTimeout(resizeTimeout);
      }
    };
  }, []);

  const renderedScore = viewState.renderedScore ?? score;
  const renderedExpected =
    expectedEvent?.scoreId === renderedScore.id ? expectedEvent : null;
  const expectedNames = useMemo(
    () => scoreNoteNames(renderedScore, renderedExpected),
    [renderedExpected, renderedScore],
  );
  const description = scoreDescription(renderedScore, renderedExpected);

  return (
    <section
      className={styles.root}
      data-testid="score-renderer"
      data-render-state={viewState.status}
      data-current-event-id={renderedExpected?.id}
    >
      <div
        className={styles.figure}
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={viewState.status === "loading"}
        tabIndex={0}
      >
        <span className={styles.srOnly} id={titleId}>
          Partitura: {renderedScore.title}
        </span>
        <span className={styles.srOnly} id={descriptionId}>
          {description}
        </span>
        <div className={styles.canvasHost} ref={hostRef} aria-hidden="true" />

        {viewState.status === "loading" ? (
          <div className={styles.status} role="status" aria-live="polite">
            <span className={styles.spinner} aria-hidden="true" />
            Preparando la partitura…
          </div>
        ) : null}

        {viewState.status === "error" ? (
          <div className={`${styles.status} ${styles.error}`} role="alert">
            <span aria-hidden="true">!</span>
            <span>
              <strong>No pudimos mostrar esta partitura.</strong>
              <span>{viewState.errorDetail}</span>
            </span>
          </div>
        ) : null}

        {viewState.status === "ready" ? (
          <span className={styles.srOnly} role="status" aria-live="polite">
            Partitura lista.
          </span>
        ) : null}
      </div>

      {viewState.unmappedNoteCount > 0 ? (
        <p className={styles.warning} role="status">
          La partitura se mostró, pero {String(viewState.unmappedNoteCount)} notas no pudieron vincularse de forma segura con el renderer.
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
