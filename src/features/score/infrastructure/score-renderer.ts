import type {
  ExpectedEvent,
  Score,
  ScoreHandSelection,
} from "@/features/score/domain";

export type ScoreRendererTheme = "light" | "dark";

export type ScoreRendererStatus =
  | "renderer-loading"
  | "rendering"
  | "ready"
  | "error";

export interface ScoreRendererLayout {
  readonly zoomPercent: number;
  readonly hand: ScoreHandSelection;
  readonly theme: ScoreRendererTheme;
}

export interface ScoreRendererLoadResult {
  readonly mappedNoteCount: number;
  readonly unmappedNoteIds: readonly string[];
}

export interface ScoreExpectedRenderResult {
  readonly highlightedNoteIds: readonly string[];
  readonly unmappedNoteIds: readonly string[];
  readonly cursorPositioned: boolean;
}

export interface ScorePracticeRenderFeedback {
  readonly expectedEventId: string;
  readonly correctNoteIds: readonly string[];
}

/**
 * Renderer boundary used by score UI. Domain and application code must not
 * depend on OSMD, VexFlow, SVG ids, or renderer object identities.
 */
export interface ScoreRenderer {
  load(musicXml: string): Promise<ScoreRendererLoadResult>;
  updateLayout(layout: ScoreRendererLayout): void;
  setExpected(event: ExpectedEvent | null): ScoreExpectedRenderResult;
  setPracticeFeedback(
    feedback: ScorePracticeRenderFeedback | null,
  ): ScoreExpectedRenderResult;
  resize(): void;
  dispose(): void;
}

export interface ScoreRendererFactoryInput {
  readonly container: HTMLElement;
  readonly score: Score;
  readonly layout: ScoreRendererLayout;
  /** Cooperative cancellation for factories and renderers that can honor it. */
  readonly signal?: AbortSignal;
}

export type ScoreRendererFactory = (
  input: ScoreRendererFactoryInput,
) => Promise<ScoreRenderer>;
