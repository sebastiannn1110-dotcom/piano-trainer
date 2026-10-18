import type {
  GraphicalNote,
  IOSMDOptions,
  MusicPartManagerIterator,
  Note as OsmdNote,
  OpenSheetMusicDisplay,
} from "opensheetmusicdisplay";
import {
  isScoreAbortError,
  scoreLifecycleError,
  scoreLifecycleTrace,
} from "@/features/score/application/score-load-lifecycle";
import {
  createMusicalTime,
  musicalTimeKey,
  type ExpectedEvent,
  type Score,
  type ScoreNote,
} from "@/features/score/domain";
import type {
  ScoreExpectedRenderResult,
  ScoreRenderer,
  ScoreRendererFactoryInput,
  ScoreRendererLayout,
  ScoreRendererLoadResult,
  ScorePracticeRenderFeedback,
  ScoreRendererTheme,
} from "./score-renderer";

const EXPECTED_ACCENT = "#6256D9";
const CORRECT_ACCENT = "#11855F";
const MAX_CURSOR_STEPS = 100_000;
const LIGHT_MUSIC_COLOR = "#1D1D1F";
const DARK_MUSIC_COLOR = "#F5F5F7";
const CURSOR_VIEWPORT_MARGIN_PX = 24;

type OsmdConstructor = typeof OpenSheetMusicDisplay;

interface OsmdRuntimeApi {
  readonly OpenSheetMusicDisplay: OsmdConstructor;
}

interface RuntimeRecord {
  readonly OpenSheetMusicDisplay?: unknown;
  readonly default?: unknown;
  readonly opensheetmusicdisplay?: unknown;
}

interface SvgGraphicalNote extends GraphicalNote {
  readonly vfnoteIndex?: number;
  getSVGGElement?(): SVGGElement;
}

interface NoteCandidate {
  readonly note: OsmdNote;
  readonly strictKey: string;
  readonly relaxedKey: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Handles both Turbopack's CJS interop and native ESM's default-wrapped UMD. */
export function resolveOsmdRuntime(moduleValue: unknown): OsmdRuntimeApi {
  const candidates: unknown[] = [moduleValue];
  if (isRecord(moduleValue)) {
    candidates.push(moduleValue.default, moduleValue.opensheetmusicdisplay);
  }

  for (const candidate of candidates) {
    if (!isRecord(candidate)) {
      continue;
    }
    const constructor = (candidate as RuntimeRecord).OpenSheetMusicDisplay;
    if (typeof constructor === "function") {
      return { OpenSheetMusicDisplay: constructor as OsmdConstructor };
    }
  }

  throw new Error("The OpenSheetMusicDisplay runtime export is unavailable");
}

function themeMusicColor(theme: ScoreRendererTheme): string {
  return theme === "dark" ? DARK_MUSIC_COLOR : LIGHT_MUSIC_COLOR;
}

function osmdOptions(theme: ScoreRendererTheme): IOSMDOptions {
  const musicColor = themeMusicColor(theme);
  return {
    autoResize: false,
    backend: "svg",
    cursorsOptions: [
      {
        type: 0,
        color: EXPECTED_ACCENT,
        alpha: 0.24,
        follow: true,
      },
    ],
    defaultColorLabel: musicColor,
    defaultColorMusic: musicColor,
    defaultColorRest: musicColor,
    defaultColorStem: musicColor,
    disableCursor: false,
    drawCredits: false,
    drawMeasureNumbers: true,
    drawPartNames: false,
    drawTitle: false,
    followCursor: true,
  };
}

function fractionKey(fraction: {
  readonly Denominator: number;
  GetExpandedNumerator(): number;
}): string {
  return musicalTimeKey(
    createMusicalTime(
      fraction.GetExpandedNumerator() * 4,
      fraction.Denominator,
    ),
  );
}

function joinKey(parts: readonly (number | string)[]): string {
  return parts.map((part) => encodeURIComponent(String(part))).join("|");
}

function domainNoteKeys(note: ScoreNote): {
  readonly strictKey: string;
  readonly relaxedKey: string;
} {
  const shared = [
    note.sourceRef.partSourceId,
    note.measureIndex,
    musicalTimeKey(note.onset),
    note.midiNumber,
    musicalTimeKey(note.duration),
  ] as const;
  return {
    strictKey: joinKey([
      ...shared,
      note.sourceRef.staffNumber,
      note.sourceRef.voice,
    ]),
    relaxedKey: joinKey(shared),
  };
}

function osmdNoteCandidate(note: OsmdNote): NoteCandidate | null {
  if (note.isRest() || !Number.isFinite(note.halfTone)) {
    return null;
  }

  const staff = note.ParentStaff;
  const staffIndex = staff.ParentInstrument.Staves.indexOf(staff);
  const voiceEntry = note.ParentVoiceEntry;
  const partSourceId = staff.ParentInstrument.IdString;
  const shared = [
    partSourceId,
    note.SourceMeasure.measureListIndex,
    fractionKey(voiceEntry.Timestamp),
    note.halfTone + 12,
    fractionKey(note.Length),
  ] as const;
  return {
    note,
    strictKey: joinKey([
      ...shared,
      staffIndex + 1,
      voiceEntry.ParentVoice.VoiceId,
    ]),
    relaxedKey: joinKey(shared),
  };
}

function collectOsmdNotes(osmd: OpenSheetMusicDisplay): readonly NoteCandidate[] {
  const notes: NoteCandidate[] = [];
  for (const measure of osmd.Sheet.SourceMeasures) {
    for (const verticalContainer of measure.VerticalSourceStaffEntryContainers) {
      for (const staffEntry of verticalContainer.StaffEntries) {
        if (staffEntry === undefined) {
          continue;
        }
        for (const voiceEntry of staffEntry.VoiceEntries) {
          for (const note of voiceEntry.Notes) {
            const candidate = osmdNoteCandidate(note);
            if (candidate !== null) {
              notes.push(candidate);
            }
          }
        }
      }
    }
  }
  return notes;
}

function pushCandidate(
  index: Map<string, NoteCandidate[]>,
  key: string,
  candidate: NoteCandidate,
): void {
  const candidates = index.get(key) ?? [];
  candidates.push(candidate);
  index.set(key, candidates);
}

function takeUnusedCandidate(
  candidates: readonly NoteCandidate[] | undefined,
  usedNotes: ReadonlySet<OsmdNote>,
): NoteCandidate | null {
  return candidates?.find((candidate) => !usedNotes.has(candidate.note)) ?? null;
}

function cursorPositionKey(measureIndex: number, onsetKey: string): string {
  return `${String(measureIndex)}|${onsetKey}`;
}

function iteratorPositionKey(iterator: MusicPartManagerIterator): string | null {
  // OSMD 2.1.2's declaration promises an array, but a freshly reset iterator
  // returns undefined until its first move. Treat that transient position as
  // an unmappable cursor step instead of leaking the runtime mismatch.
  const currentVoiceEntries = iterator.CurrentVoiceEntries as
    | readonly unknown[]
    | undefined;
  if (
    iterator.CurrentMeasureIndex < 0 ||
    currentVoiceEntries === undefined ||
    currentVoiceEntries.length === 0
  ) {
    return null;
  }
  return cursorPositionKey(
    iterator.CurrentMeasureIndex,
    fractionKey(iterator.CurrentRelativeInMeasureTimestamp),
  );
}

function eventPositionKey(event: ExpectedEvent): string {
  return cursorPositionKey(event.measureIndex, musicalTimeKey(event.onsetInMeasure));
}

function emptyExpectedResult(): ScoreExpectedRenderResult {
  return {
    highlightedNoteIds: Object.freeze([]),
    unmappedNoteIds: Object.freeze([]),
    cursorPositioned: false,
  };
}

function graphicalNoteheadFor(
  graphicalNote: SvgGraphicalNote,
): SVGGElement | null {
  const group = graphicalNote.getSVGGElement?.();
  if (group === undefined) {
    return null;
  }
  const noteheads = group.querySelectorAll<SVGGElement>(".vf-notehead");
  const index = graphicalNote.vfnoteIndex ?? 0;
  return noteheads.item(index);
}

function setNoteheadColor(notehead: SVGGElement, color: string): void {
  for (const element of notehead.querySelectorAll<SVGElement>("[fill], [stroke]")) {
    const fill = element.getAttribute("fill");
    if (fill !== null && fill !== "none") {
      element.setAttribute("fill", color);
    }
    const stroke = element.getAttribute("stroke");
    if (stroke !== null && stroke !== "none") {
      element.setAttribute("stroke", color);
    }
  }
}

/**
 * Keeps clock-driven navigation visible without asking OSMD to render again.
 * The browser performs a nearest-edge smooth scroll only after the cursor has
 * actually left the viewport; reduced-motion preferences are respected.
 */
export function keepScoreCursorVisible(cursorElement: HTMLElement): boolean {
  if (!cursorElement.isConnected || typeof window === "undefined") {
    return false;
  }
  const rect = cursorElement.getBoundingClientRect();
  let outsideVisibleArea =
    rect.bottom < CURSOR_VIEWPORT_MARGIN_PX ||
    rect.top > window.innerHeight - CURSOR_VIEWPORT_MARGIN_PX ||
    rect.right < CURSOR_VIEWPORT_MARGIN_PX ||
    rect.left > window.innerWidth - CURSOR_VIEWPORT_MARGIN_PX;
  let ancestor = cursorElement.parentElement;
  while (!outsideVisibleArea && ancestor !== null) {
    const style = window.getComputedStyle(ancestor);
    const clipsX = /(auto|scroll|hidden|clip)/.test(style.overflowX);
    const clipsY = /(auto|scroll|hidden|clip)/.test(style.overflowY);
    if (clipsX || clipsY) {
      const ancestorRect = ancestor.getBoundingClientRect();
      outsideVisibleArea =
        (clipsX &&
          (rect.right < ancestorRect.left + CURSOR_VIEWPORT_MARGIN_PX ||
            rect.left > ancestorRect.right - CURSOR_VIEWPORT_MARGIN_PX)) ||
        (clipsY &&
          (rect.bottom < ancestorRect.top + CURSOR_VIEWPORT_MARGIN_PX ||
            rect.top > ancestorRect.bottom - CURSOR_VIEWPORT_MARGIN_PX));
    }
    ancestor = ancestor.parentElement;
  }
  if (!outsideVisibleArea) {
    return false;
  }
  const reducedMotion = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches ?? false;
  cursorElement.scrollIntoView({
    behavior: reducedMotion ? "auto" : "smooth",
    block: "nearest",
    inline: "nearest",
  });
  return true;
}

export class OsmdScoreRenderer implements ScoreRenderer {
  private readonly osmd: OpenSheetMusicDisplay;
  private layout: ScoreRendererLayout;
  private loaded = false;
  private disposed = false;
  private currentExpected: ExpectedEvent | null = null;
  private currentPracticeFeedback: ScorePracticeRenderFeedback | null = null;
  private readonly sourceNoteByDomainId = new Map<string, OsmdNote>();
  private highlightedSourceNotes: OsmdNote[] = [];
  private highlightedNoteheads: SVGGElement[] = [];
  private readonly cursorStepByPosition = new Map<string, number>();
  private currentCursorStep = 0;
  private loadSignal: AbortSignal | undefined;

  constructor(
    runtime: OsmdRuntimeApi,
    private readonly container: HTMLElement,
    private readonly score: Score,
    layout: ScoreRendererLayout,
    signal?: AbortSignal,
  ) {
    this.layout = layout;
    this.loadSignal = signal;
    this.osmd = new runtime.OpenSheetMusicDisplay(
      container,
      osmdOptions(layout.theme),
    );
    this.osmd.Zoom = layout.zoomPercent / 100;
    scoreLifecycleTrace("renderer-loading", "osmd-instance-created", {
      scoreId: score.id,
      containerConnected: container.isConnected,
      containerWidth: container.getBoundingClientRect().width,
    });
  }

  async load(musicXml: string): Promise<ScoreRendererLoadResult> {
    const context = {
      scoreId: this.score.id,
      xmlLength: musicXml.length,
      containerConnected: this.container.isConnected,
    };
    try {
      this.assertUsable();
      scoreLifecycleTrace("rendering", "osmd-load-start", context);
      const loadStartedAt = performance.now();
      await this.osmd.load(musicXml, this.score.title);
      this.assertUsable();
      scoreLifecycleTrace("rendering", "osmd-load-complete", {
        ...context,
        elapsedMs: Math.round(performance.now() - loadStartedAt),
      });

      this.applyHandVisibility();
      this.assertUsable();
      scoreLifecycleTrace("rendering", "osmd-render-start", context);
      const renderStartedAt = performance.now();
      // OSMD's SVG render is synchronous. A timer cannot pre-empt it, so the
      // elapsed measurement is diagnostic while input limits remain the hard
      // protection against pathological documents.
      this.osmd.render();
      this.assertUsable();
      scoreLifecycleTrace("rendering", "osmd-render-complete", {
        ...context,
        elapsedMs: Math.round(performance.now() - renderStartedAt),
      });
      this.assertRenderedSurface();

      this.loaded = true;
      this.enableCursor();
      this.decorateSvg();
      scoreLifecycleTrace("rendering", "note-mapping-start", context);
      const result = this.rebuildNoteMapping();
      scoreLifecycleTrace("rendering", "note-mapping-complete", {
        ...context,
        mappedNoteCount: result.mappedNoteCount,
        unmappedNoteCount: result.unmappedNoteIds.length,
      });
      this.assertUsable();
      scoreLifecycleTrace("rendering", "cursor-index-start", context);
      this.rebuildCursorIndex();
      scoreLifecycleTrace("rendering", "cursor-index-complete", {
        ...context,
        cursorPositionCount: this.cursorStepByPosition.size,
      });
      // The generation signal protects creation and initial load only. Once
      // committed, this renderer may remain visible while a replacement loads.
      this.loadSignal = undefined;
      return result;
    } catch (error) {
      if (isScoreAbortError(error)) {
        scoreLifecycleTrace("rendering", "osmd-pipeline-cancelled", context);
      } else {
        scoreLifecycleError("rendering", "osmd-pipeline-failed", error, context);
      }
      throw error;
    }
  }

  updateLayout(layout: ScoreRendererLayout): void {
    this.assertUsable();
    const themeChanged = layout.theme !== this.layout.theme;
    const handChanged = layout.hand !== this.layout.hand;
    const zoomChanged = layout.zoomPercent !== this.layout.zoomPercent;
    this.layout = layout;

    if (!this.loaded || (!themeChanged && !handChanged && !zoomChanged)) {
      return;
    }

    if (themeChanged) {
      this.osmd.setOptions(osmdOptions(layout.theme));
    }
    if (handChanged) {
      this.applyHandVisibility();
    }
    if (zoomChanged) {
      this.osmd.Zoom = layout.zoomPercent / 100;
    }
    this.rerender(true);
  }

  setExpected(event: ExpectedEvent | null): ScoreExpectedRenderResult {
    if (this.disposed || !this.loaded) {
      this.currentExpected = event;
      return emptyExpectedResult();
    }

    this.clearExpectedHighlight();
    this.currentExpected = event;
    if (this.currentPracticeFeedback?.expectedEventId !== event?.id) {
      this.currentPracticeFeedback = null;
    }
    if (event === null) {
      this.osmd.cursor?.hide();
      return emptyExpectedResult();
    }

    return this.applyExpectedAndFeedback(event);
  }

  setPracticeFeedback(
    feedback: ScorePracticeRenderFeedback | null,
  ): ScoreExpectedRenderResult {
    if (this.disposed || !this.loaded) {
      this.currentPracticeFeedback = feedback;
      return emptyExpectedResult();
    }

    this.clearExpectedHighlight();
    this.currentPracticeFeedback =
      feedback?.expectedEventId === this.currentExpected?.id ? feedback : null;
    if (this.currentExpected === null) {
      return emptyExpectedResult();
    }
    return this.applyExpectedAndFeedback(this.currentExpected);
  }

  private applyExpectedAndFeedback(
    event: ExpectedEvent,
  ): ScoreExpectedRenderResult {
    const correctNoteIds = new Set(
      this.currentPracticeFeedback?.expectedEventId === event.id
        ? this.currentPracticeFeedback.correctNoteIds
        : [],
    );

    const highlightedNoteIds: string[] = [];
    const unmappedNoteIds: string[] = [];
    const mappedNotes: Array<{
      readonly noteId: string;
      readonly sourceNote: OsmdNote;
      readonly graphicalNote: SvgGraphicalNote;
    }> = [];
    for (const noteId of event.noteIds) {
      const sourceNote = this.sourceNoteByDomainId.get(noteId);
      if (sourceNote === undefined) {
        unmappedNoteIds.push(noteId);
        continue;
      }

      const graphicalNote = this.graphicalNoteFor(sourceNote);
      if (graphicalNote === null) {
        unmappedNoteIds.push(noteId);
        continue;
      }

      graphicalNote.setColor(EXPECTED_ACCENT, {
        applyToFlag: true,
        applyToLedgerLines: true,
        applyToModifiers: true,
        applyToNoteheads: true,
        applyToStem: true,
      });
      this.highlightedSourceNotes.push(sourceNote);
      mappedNotes.push({
        noteId,
        sourceNote,
        graphicalNote: graphicalNote as SvgGraphicalNote,
      });
      highlightedNoteIds.push(noteId);
    }

    const entireEventCorrect =
      event.noteIds.length > 0 &&
      event.noteIds.every((noteId) => correctNoteIds.has(noteId));
    if (entireEventCorrect) {
      for (const { graphicalNote } of mappedNotes) {
        graphicalNote.setColor(CORRECT_ACCENT, {
          applyToFlag: true,
          applyToLedgerLines: true,
          applyToModifiers: true,
          applyToNoteheads: true,
          applyToStem: true,
        });
      }
    }

    for (const { noteId, graphicalNote } of mappedNotes) {
      const notehead = graphicalNoteheadFor(graphicalNote);
      if (notehead === null) {
        continue;
      }
      const correct = correctNoteIds.has(noteId);
      notehead.classList.add("osmd-expected-note");
      notehead.setAttribute("data-score-expected", "true");
      notehead.setAttribute("data-score-note-id", noteId);
      if (correct) {
        notehead.classList.add("osmd-correct-note");
        notehead.setAttribute("data-score-correct", "true");
      }
      setNoteheadColor(
        notehead,
        correct ? CORRECT_ACCENT : EXPECTED_ACCENT,
      );
      this.highlightedNoteheads.push(notehead);
    }

    return {
      highlightedNoteIds: Object.freeze(highlightedNoteIds),
      unmappedNoteIds: Object.freeze(unmappedNoteIds),
      cursorPositioned: this.moveCursorTo(event),
    };
  }

  resize(): void {
    if (!this.disposed && this.loaded) {
      this.rerender(true);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.sourceNoteByDomainId.clear();
    this.cursorStepByPosition.clear();
    this.highlightedSourceNotes = [];
    try {
      this.osmd.cursor?.Dispose();
    } catch {
      // A failed or interrupted load may not have attached a cursor node.
    }
    try {
      this.osmd.clear();
    } catch {
      // Cleanup must remain idempotent after partial OSMD initialization.
    }
    this.container.replaceChildren();
  }

  private assertUsable(): void {
    if (this.disposed || this.loadSignal?.aborted === true) {
      throw new DOMException("Score rendering was cancelled", "AbortError");
    }
  }

  private assertRenderedSurface(): void {
    if (!this.container.isConnected) {
      throw new Error("OSMD rendered into a detached score container");
    }
    if (this.container.querySelector("svg") === null) {
      throw new Error("OSMD completed without producing an SVG score surface");
    }
  }

  private decorateSvg(): void {
    for (const svg of this.container.querySelectorAll("svg")) {
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      svg.setAttribute("role", "presentation");
    }
  }

  private applyHandVisibility(): void {
    const sourcePartIdByDomainPartId = new Map(
      this.score.parts.map((part) => [part.id, part.sourcePartId] as const),
    );
    const domainStaffBySource = new Map(
      this.score.staves.map((staff) => [
        joinKey([
          sourcePartIdByDomainPartId.get(staff.partId) ?? staff.partId,
          staff.number,
        ]),
        staff,
      ] as const),
    );

    for (const instrument of this.osmd.Sheet.Instruments) {
      for (const [staffIndex, staff] of instrument.Staves.entries()) {
        const domainStaff = domainStaffBySource.get(
          joinKey([instrument.IdString, staffIndex + 1]),
        );
        const hand = domainStaff?.hand.value ?? "unknown";
        staff.Visible =
          this.layout.hand === "both" ||
          hand === "unknown" ||
          hand === this.layout.hand;
      }
    }
  }

  private rebuildNoteMapping(): ScoreRendererLoadResult {
    this.sourceNoteByDomainId.clear();
    const candidates = collectOsmdNotes(this.osmd);
    const strictIndex = new Map<string, NoteCandidate[]>();
    const relaxedIndex = new Map<string, NoteCandidate[]>();
    for (const candidate of candidates) {
      pushCandidate(strictIndex, candidate.strictKey, candidate);
      pushCandidate(relaxedIndex, candidate.relaxedKey, candidate);
    }

    const usedNotes = new Set<OsmdNote>();
    const unmappedNoteIds: string[] = [];
    for (const measure of this.score.measures) {
      for (const event of measure.events) {
        if (event.kind !== "note") {
          continue;
        }
        const keys = domainNoteKeys(event);
        const candidate =
          takeUnusedCandidate(strictIndex.get(keys.strictKey), usedNotes) ??
          takeUnusedCandidate(relaxedIndex.get(keys.relaxedKey), usedNotes);
        if (candidate === null) {
          unmappedNoteIds.push(event.id);
          continue;
        }
        usedNotes.add(candidate.note);
        this.sourceNoteByDomainId.set(event.id, candidate.note);
      }
    }

    return {
      mappedNoteCount: this.sourceNoteByDomainId.size,
      unmappedNoteIds: Object.freeze(unmappedNoteIds),
    };
  }

  private enableCursor(): void {
    this.osmd.enableOrDisableCursors(true);
    this.osmd.FollowCursor = true;
    this.osmd.cursor?.hide();
  }

  private rebuildCursorIndex(): void {
    this.cursorStepByPosition.clear();
    const cursor = this.osmd.cursor;
    if (cursor === undefined) {
      return;
    }

    cursor.reset();
    cursor.hide();
    this.currentCursorStep = 0;
    const iterator = cursor.Iterator.clone();
    let step = 0;
    while (step < MAX_CURSOR_STEPS) {
      const key = iteratorPositionKey(iterator);
      if (key !== null && !this.cursorStepByPosition.has(key)) {
        this.cursorStepByPosition.set(key, step);
      }
      if (iterator.EndReached) {
        break;
      }
      const previousMeasure = iterator.CurrentMeasureIndex;
      const previousTimestamp = iterator.CurrentSourceTimestamp.RealValue;
      iterator.moveToNextVisibleVoiceEntry(false);
      if (
        iterator.CurrentMeasureIndex === previousMeasure &&
        iterator.CurrentSourceTimestamp.RealValue === previousTimestamp
      ) {
        break;
      }
      step += 1;
    }
  }

  private graphicalNoteFor(sourceNote: OsmdNote): GraphicalNote | null {
    try {
      return this.osmd.EngravingRules.GNote(sourceNote) ?? null;
    } catch {
      return null;
    }
  }

  private clearExpectedHighlight(): void {
    const musicColor = themeMusicColor(this.layout.theme);
    for (const sourceNote of this.highlightedSourceNotes) {
      const graphicalNote = this.graphicalNoteFor(sourceNote);
      if (graphicalNote === null) {
        continue;
      }
      graphicalNote.setColor(musicColor, {
        applyToFlag: true,
        applyToLedgerLines: true,
        applyToModifiers: true,
        applyToNoteheads: true,
        applyToStem: true,
      });
    }
    for (const notehead of this.highlightedNoteheads) {
      notehead.classList.remove("osmd-expected-note");
      notehead.classList.remove("osmd-correct-note");
      notehead.removeAttribute("data-score-expected");
      notehead.removeAttribute("data-score-correct");
      notehead.removeAttribute("data-score-note-id");
    }
    this.highlightedSourceNotes = [];
    this.highlightedNoteheads = [];
  }

  private moveCursorTo(event: ExpectedEvent): boolean {
    const cursor = this.osmd.cursor;
    const targetStep = this.cursorStepByPosition.get(eventPositionKey(event));
    if (cursor === undefined || targetStep === undefined) {
      cursor?.hide();
      return false;
    }

    this.osmd.FollowCursor = false;
    while (this.currentCursorStep < targetStep) {
      cursor.next();
      this.currentCursorStep += 1;
    }
    while (this.currentCursorStep > targetStep) {
      cursor.previous();
      this.currentCursorStep -= 1;
    }
    this.osmd.FollowCursor = true;
    cursor.show();
    keepScoreCursorVisible(cursor.cursorElement);
    return true;
  }

  private rerender(preserveScroll: boolean): void {
    const expected = this.currentExpected;
    const practiceFeedback = this.currentPracticeFeedback;
    this.highlightedSourceNotes = [];
    this.highlightedNoteheads = [];
    this.currentExpected = null;
    if (preserveScroll) {
      this.osmd.renderAndScrollBack();
    } else {
      this.osmd.render();
    }
    this.assertRenderedSurface();
    this.decorateSvg();
    this.rebuildCursorIndex();
    this.setExpected(expected);
    this.setPracticeFeedback(practiceFeedback);
  }
}

export function createOsmdScoreRenderer(
  runtimeModule: unknown,
  input: ScoreRendererFactoryInput,
): ScoreRenderer {
  return new OsmdScoreRenderer(
    resolveOsmdRuntime(runtimeModule),
    input.container,
    input.score,
    input.layout,
    input.signal,
  );
}
