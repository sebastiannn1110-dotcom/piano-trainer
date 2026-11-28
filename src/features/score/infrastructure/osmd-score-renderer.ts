import { DEFAULT_NOTE_COLOR_PREFERENCES, EMPTY_NOTE_COLOR_ACTIVITY, hasNoteFill, hasActivityColor, resolveNoteColor, noteColorInk, type NoteColorPreferences, type NoteColorActivity } from "@/features/note-colors/domain/note-colors";
import { logicalClientRect } from "@/core/orientation/orientation";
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
  ScorePlaybackPosition,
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
  getNoteheadSVGs?(): HTMLElement[];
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

function osmdOptions(layout: ScoreRendererLayout): IOSMDOptions {
  const musicColor = themeMusicColor(layout.theme);
  return {
    autoResize: false,
    backend: "svg",
    cursorsOptions: [
      {
        type: 0,
        color: EXPECTED_ACCENT,
        alpha: 0.24,
        follow: false,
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
    followCursor: false,
    renderSingleHorizontalStaffline: layout.notationView !== "systems",
    newSystemFromXML: false,
    newSystemFromNewPageInXML: false,
    newPageFromXML: false,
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
  // Public adapter API in installed OSMD 2.1.2. Its VexFlow chord index is
  // the identity mapping; no SVG class/position selector guesses note heads.
  const heads = graphicalNote.getNoteheadSVGs?.();
  return heads?.[graphicalNote.vfnoteIndex ?? 0] as unknown as SVGGElement ?? null;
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
 * Move only the notation viewport. Neither OSMD nor scrollIntoView may scroll
 * an ancestor/page and displace the piano. User gestures suspend this helper.
 */
const scoreScrollDestinations = new WeakMap<HTMLElement, { cursor: HTMLElement; left: number; top: number; until: number }>();

/** Cancel an unfinished native scroll before handing control back to the reader. */
export function stopScoreViewportFollow(viewport: HTMLElement): void {
  scoreScrollDestinations.delete(viewport);
  viewport.scrollTo?.({ left: viewport.scrollLeft, top: viewport.scrollTop, behavior: "instant" });
}

export function keepScoreCursorVisible(cursorElement: HTMLElement, force = false, behavior?: ScrollBehavior): boolean {
  if (!cursorElement.isConnected || typeof window === "undefined") {
    return false;
  }
  // A hidden transactional surface has temporary geometry. Its cursor must
  // never start a native scroll while the previous surface is still mounted.
  if (cursorElement.closest('[data-score-render-surface="staging"]') !== null) return false;
  const viewport = cursorElement.closest<HTMLElement>("[data-score-scroll]");
  if (viewport === null || viewport.dataset.scoreFollowing === "false") {
    return false;
  }
  const rect = logicalClientRect(cursorElement);
  const frame = logicalClientRect(viewport);
  if (frame.width <= 0 || frame.height <= 0) return false;
  const x = rect.left - frame.left;
  const y = rect.top - frame.top;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const pending = scoreScrollDestinations.get(viewport);
  // Judge against the destination while a native animation is running. This
  // prevents each MIDI attack / rhythm tick from restarting the same movement.
  const destination = !force && !reducedMotion && pending?.cursor === cursorElement && pending.until > performance.now() ? pending : null;
  const projectedX = destination ? x + viewport.scrollLeft - destination.left : x;
  const projectedY = destination ? y + viewport.scrollTop - destination.top : y;
  // A broad reading zone prevents small scrolls on every attack. Once the
  // cursor reaches its far edge, leave roughly two thirds for the next notes.
  const moveX = force || projectedX < CURSOR_VIEWPORT_MARGIN_PX || projectedX > frame.width * 0.58;
  const moveY = force || projectedY < 0 || projectedY + rect.height > frame.height;
  if (!moveX && !moveY) return false;
  const maxLeft = viewport.clientWidth > 0 ? Math.max(0, viewport.scrollWidth - viewport.clientWidth) : Infinity;
  const maxTop = viewport.clientHeight > 0 ? Math.max(0, viewport.scrollHeight - viewport.clientHeight) : Infinity;
  const left = moveX ? Math.min(maxLeft, Math.max(0, viewport.scrollLeft + x - frame.width / 3)) : destination?.left ?? viewport.scrollLeft;
  const top = moveY ? Math.min(maxTop, Math.max(0, viewport.scrollTop + y - CURSOR_VIEWPORT_MARGIN_PX)) : destination?.top ?? viewport.scrollTop;
  if (Math.abs(left - viewport.scrollLeft) < 1 && Math.abs(top - viewport.scrollTop) < 1) return false;
  scoreScrollDestinations.set(viewport, { cursor: cursorElement, left, top, until: performance.now() + 600 });
  viewport.scrollTo({
    behavior: behavior ?? (reducedMotion ? "auto" : "smooth"),
    left,
    top,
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
  private noteColors: NoteColorPreferences = DEFAULT_NOTE_COLOR_PREFERENCES;
  private noteActivity: NoteColorActivity = EMPTY_NOTE_COLOR_ACTIVITY;
  private readonly domainNotes = new Map<string, ScoreNote>();
  private readonly noteheads = new Map<string, SVGGElement>();
  private readonly activeBindings = new Map<number, readonly string[]>();
  private readonly presentationBadges = new Map<string, SVGTextElement>();
  private highlightedNoteheads: SVGGElement[] = [];
  private readonly cursorStepByPosition = new Map<string, number>();
  private readonly timedCursorSteps: Array<{ measureIndex: number; onsetBeats: number; step: number }> = [];
  private playbackPosition: ScorePlaybackPosition | null = null;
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
    for (const measure of score.measures) for (const note of measure.events) if (note.kind === "note") this.domainNotes.set(note.id,note);
    this.loadSignal = signal;
    this.osmd = new runtime.OpenSheetMusicDisplay(
      container,
      osmdOptions(layout),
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
      this.rebuildNoteheads();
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
    const zoomChanged = layout.zoomPercent !== this.layout.zoomPercent;
    this.layout = layout;

    if (!this.loaded || (!themeChanged && !zoomChanged)) {
      return;
    }

    if (themeChanged) {
      this.osmd.setOptions(osmdOptions(layout));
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

      if (!this.noteColors.enabled) graphicalNote.setColor(EXPECTED_ACCENT, {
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
    if (entireEventCorrect && !this.noteColors.enabled) {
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
      if (this.noteColors.enabled) this.paintNote(noteId);
      else setNoteheadColor(notehead, correct ? CORRECT_ACCENT : EXPECTED_ACCENT);
      this.highlightedNoteheads.push(notehead);
    }

    return {
      highlightedNoteIds: Object.freeze(highlightedNoteIds),
      unmappedNoteIds: Object.freeze(unmappedNoteIds),
      cursorPositioned: this.moveCursorTo(event),
    };
  }

  setNoteColors(preferences: NoteColorPreferences): void {
    this.noteColors=preferences;
    if(!this.loaded || this.disposed)return;
    // Remove the legacy full-note accent before applying head-only identity.
    this.clearExpectedHighlight();
    for(const id of this.noteheads.keys())this.paintNote(id);
    if(this.currentExpected)this.applyExpectedAndFeedback(this.currentExpected);
  }

  recordNoteAttack(midiNumber:number,noteIds:readonly string[]):void {
    const affected=this.activeBindings.get(midiNumber) ?? [];
    const ids=noteIds.filter(id=>this.domainNotes.get(id)?.midiNumber===midiNumber);
    this.activeBindings.set(midiNumber,ids);
    if(this.loaded && !this.disposed && this.noteColors.enabled)for(const id of new Set([...affected,...ids]))this.paintNote(id);
  }

  setNoteActivity(activity: NoteColorActivity): void {
    const affected=new Set([...this.activeBindings.values()].flat());
    const active=new Set([...activity.pressedNotes,...activity.detectedNotes,...activity.sustainedNotes]);
    for(const midi of this.activeBindings.keys())if(!active.has(midi))this.activeBindings.delete(midi);
    for(const midi of active)if(!this.activeBindings.has(midi))this.activeBindings.set(midi,this.currentExpected?.notes.filter(note=>note.midiNumber===midi).map(note=>note.noteId)??[]);
    for(const ids of this.activeBindings.values())for(const id of ids)affected.add(id);
    this.noteActivity=activity;
    if(this.loaded && !this.disposed && this.noteColors.enabled)for(const id of affected)this.paintNote(id);
  }

  private rebuildNoteheads(): void {
    this.noteheads.clear();this.presentationBadges.clear();
    for(const [id,source] of this.sourceNoteByDomainId){
      const graphical=this.graphicalNoteFor(source);
      const head=graphical ? graphicalNoteheadFor(graphical as SvgGraphicalNote) : null;
      if(head){this.noteheads.set(id,head);head.dataset.scoreDomainNote=id;this.paintNote(id);}
    }
  }

  private paintNote(id:string, baseOnly=false):void {
    const head=this.noteheads.get(id),note=this.domainNotes.get(id);
    if(!head || !note)return;
    const expected=!baseOnly && this.currentExpected?.noteIds.includes(id)===true;
    const correct=expected && this.currentPracticeFeedback?.correctNoteIds.includes(id)===true;
    const bound=this.activeBindings.get(note.midiNumber)?.includes(id)===true;
    const detected=bound && this.noteActivity.detectedNotes.includes(note.midiNumber);
    const pressed=bound && this.noteActivity.pressedNotes.includes(note.midiNumber);
    const sustained=bound && this.noteActivity.sustainedNotes.includes(note.midiNumber);
    const active=pressed || detected;
    const fill=hasNoteFill(this.noteColors,active);
    const color=fill ? resolveNoteColor(this.noteColors,note.step) : themeMusicColor(this.layout.theme);
    this.presentationBadges.get(id)?.remove();this.presentationBadges.delete(id);
    head.dataset.noteColorStep=note.step;
    head.dataset.noteColor=color;
    head.dataset.noteColors=String(this.noteColors.enabled);
    head.dataset.noteColorActive=String(active);
    head.dataset.noteSustained=String(sustained);
    setNoteheadColor(head,color);
    for(const child of head.querySelectorAll<SVGElement>("path")) {
      child.style.stroke=fill ? noteColorInk(color) : "";
      child.style.strokeWidth=fill ? ".45px" : "";
      child.style.paintOrder=fill ? "stroke fill" : "";
    }
    head.style.filter=this.noteColors.enabled && hasActivityColor(this.noteColors) && active ? `drop-shadow(0 0 3px ${color})` : "";
    if(!this.noteColors.enabled)return;
    const marker=[correct?"✓":expected?"◎":"",active?(detected?"≈":"●"):"",sustained?"S":""].join("");
    if(!marker)return;
    let box:DOMRect;
    try{box=head.getBBox();}catch{return;}
    const badge=document.createElementNS("http://www.w3.org/2000/svg","text");
    badge.setAttribute("x",String(box.x+box.width+2));badge.setAttribute("y",String(box.y+box.height/2+3));
    badge.setAttribute("font-size","10");badge.setAttribute("font-family","system-ui,sans-serif");badge.setAttribute("font-weight","800");
    badge.setAttribute("fill",correct?(this.layout.theme==="dark"?"#89F6C2":"#075638"):themeMusicColor(this.layout.theme));
    badge.setAttribute("stroke",this.layout.theme==="dark"?"#191B26":"#FFFFFF");badge.setAttribute("stroke-width","2.5");badge.setAttribute("paint-order","stroke fill");
    badge.setAttribute("data-note-color-marker",id);badge.textContent=marker;head.append(badge);this.presentationBadges.set(id,badge);
  }

  resize(): void {
    if (!this.disposed && this.loaded) {
      this.rerender(true);
    }
  }

  setPlaybackPosition(position: ScorePlaybackPosition | null): void {
    this.playbackPosition = position;
    if (!this.loaded || this.disposed) return;
    if (position !== null) this.movePlaybackCursor(position);
    else if (this.currentExpected !== null) this.moveCursorTo(this.currentExpected);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.sourceNoteByDomainId.clear();
    this.noteheads.clear();this.activeBindings.clear();this.presentationBadges.clear();this.domainNotes.clear();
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
    // Keep the grand staff stable when changing the evaluated hand. Hiding a
    // staff is presentation, never a substitute for selecting expected events.
    for (const instrument of this.osmd.Sheet.Instruments) {
      for (const staff of instrument.Staves) staff.Visible = true;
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
    this.osmd.FollowCursor = false;
    this.osmd.cursor?.hide();
  }

  private rebuildCursorIndex(): void {
    this.cursorStepByPosition.clear();
    this.timedCursorSteps.length = 0;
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
        this.timedCursorSteps.push({
          measureIndex: iterator.CurrentMeasureIndex,
          onsetBeats: iterator.CurrentRelativeInMeasureTimestamp.RealValue * 4,
          step,
        });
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
      const id=notehead.dataset.scoreDomainNote;if(id)this.paintNote(id,true);
    }
    this.highlightedSourceNotes = [];
    this.highlightedNoteheads = [];
  }

  private moveCursorTo(event: ExpectedEvent): boolean {
    if (this.playbackPosition !== null) return this.movePlaybackCursor(this.playbackPosition);
    const targetStep = this.cursorStepByPosition.get(eventPositionKey(event));
    return this.moveCursorToStep(targetStep);
  }

  private movePlaybackCursor(position: ScorePlaybackPosition): boolean {
    const target = this.timedCursorSteps.findLast(entry =>
      entry.measureIndex < position.measureIndex ||
      (entry.measureIndex === position.measureIndex && entry.onsetBeats <= position.onsetInMeasureBeats + 0.001));
    return this.moveCursorToStep(target?.step);
  }

  private moveCursorToStep(targetStep: number | undefined): boolean {
    const cursor = this.osmd.cursor;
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
    this.osmd.FollowCursor = false;
    cursor.show();
    cursor.cursorElement.dataset.practiceCursor = "true";
    keepScoreCursorVisible(cursor.cursorElement);
    return true;
  }

  private rerender(preserveScroll: boolean): void {
    const expected = this.currentExpected;
    const practiceFeedback = this.currentPracticeFeedback;
    this.highlightedSourceNotes = [];
    this.highlightedNoteheads = [];
    this.currentExpected = null;
    const viewport = this.container.closest<HTMLElement>("[data-score-scroll]");
    if (viewport !== null) stopScoreViewportFollow(viewport);
    const scrollLeft = viewport?.scrollLeft ?? 0;
    const scrollTop = viewport?.scrollTop ?? 0;
    // renderAndScrollBack also handles document scrolling. Preserve only our
    // own viewport, then restore note mappings/cursor from the musical state.
    this.osmd.render();
    if (preserveScroll && viewport !== null) {
      viewport.scrollLeft = scrollLeft;
      viewport.scrollTop = scrollTop;
    }
    this.assertRenderedSurface();
    this.decorateSvg();
    this.rebuildCursorIndex();
    this.rebuildNoteheads();
    this.setExpected(expected);
    this.setPracticeFeedback(practiceFeedback);
    // Reconstructing the SVG invalidates native scroll animations. Restore
    // against the final geometry immediately; ordinary musical progress still
    // uses smooth following and never rebuilds the notation.
    const cursor = this.container.querySelector<HTMLElement>("[data-practice-cursor]");
    if (cursor !== null) keepScoreCursorVisible(cursor, true, "instant");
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
