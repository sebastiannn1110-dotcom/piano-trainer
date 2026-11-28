import type { NoteColorPreferences, NoteColorActivity } from "@/features/note-colors/domain/note-colors";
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
  /** OSMD 2.1.2 requires this option before load; changing it recreates the view. */
  readonly notationView?: "horizontal" | "systems";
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

export interface ScorePlaybackPosition {
  readonly measureIndex: number;
  /** Quarter-note beats elapsed within this measure; zero-based. */
  readonly onsetInMeasureBeats: number;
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
  /** Optional clock position, including rests; never starts a renderer clock. */
  setPlaybackPosition?(position: ScorePlaybackPosition | null): void;
  setNoteColors?(preferences: NoteColorPreferences): void;
  setNoteActivity?(activity: NoteColorActivity): void;
  /** Bind activity to evaluated domain identities before the next visual frame. */
  recordNoteAttack?(midiNumber: number, noteIds: readonly string[]): void;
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
