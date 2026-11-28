import { DEFAULT_NOTE_COLOR_PREFERENCES, DEFAULT_NOTE_PALETTE } from "@/features/note-colors/domain/note-colors";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildExpectedTimeline, filterExpectedTimelineByHand } from "@/features/score/domain";
import { parseMusicXml } from "./musicxml-parser";
import {
  createOsmdScoreRenderer,
  keepScoreCursorVisible,
  stopScoreViewportFollow,
  resolveOsmdRuntime,
} from "./osmd-score-renderer";

const SIMPLE_SCORE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Dos notas</work-title></work>
  <identification><creator type="composer">Prueba</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <note id="source-c4">
        <pitch><step>C</step><octave>4</octave></pitch>
        <duration>1</duration><voice>1</voice><type>quarter</type><staff>1</staff>
      </note>
      <note id="source-d4">
        <pitch><step>D</step><octave>4</octave></pitch>
        <duration>1</duration><voice>1</voice><type>quarter</type><staff>1</staff>
      </note>
      <forward><duration>2</duration></forward>
    </measure>
  </part>
</score-partwise>`;

const originalOffsetWidth = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "offsetWidth",
);
const originalClientWidth = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "clientWidth",
);
const originalGetBBox = Object.getOwnPropertyDescriptor(
  SVGElement.prototype,
  "getBBox",
);
const originalGetContext = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  "getContext",
);
const originalToDataUrl = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  "toDataURL",
);
const originalScrollIntoView = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "scrollIntoView",
);
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");

function restoreDescriptor(
  target: object,
  property: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(target, property);
  } else {
    Object.defineProperty(target, property, descriptor);
  }
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get: () => 900,
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 900,
  });
  Object.defineProperty(SVGElement.prototype, "getBBox", {
    configurable: true,
    value(this: SVGElement) {
      return {
        x: 0,
        y: 0,
        width: Math.max(8, (this.textContent?.length ?? 1) * 8),
        height: 16,
      };
    },
  });

  const gradient = { addColorStop: vi.fn() };
  const canvasContext = {
    clearRect: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
    fillRect: vi.fn(),
    measureText: vi.fn((text: string) => ({
      width: text.length * 8,
      actualBoundingBoxAscent: 10,
      actualBoundingBoxDescent: 3,
    })),
    restore: vi.fn(),
    save: vi.fn(),
    scale: vi.fn(),
  };
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: vi.fn(() => canvasContext),
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "toDataURL", {
    configurable: true,
    value: vi.fn(() => "data:image/png;base64,AA=="),
  });
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({ matches: false }) as MediaQueryList),
  });
});

afterAll(() => {
  restoreDescriptor(HTMLElement.prototype, "offsetWidth", originalOffsetWidth);
  restoreDescriptor(HTMLElement.prototype, "clientWidth", originalClientWidth);
  restoreDescriptor(SVGElement.prototype, "getBBox", originalGetBBox);
  restoreDescriptor(
    HTMLCanvasElement.prototype,
    "getContext",
    originalGetContext,
  );
  restoreDescriptor(
    HTMLCanvasElement.prototype,
    "toDataURL",
    originalToDataUrl,
  );
  restoreDescriptor(
    Element.prototype,
    "scrollIntoView",
    originalScrollIntoView,
  );
  restoreDescriptor(window, "matchMedia", originalMatchMedia);
});

describe("OSMD score renderer", () => {
  it("positions the rhythm cursor on rests from supplied clock positions without inventing expected notes", async () => {
    const xml = readFileSync(resolve(process.cwd(), "public/scores/rests.musicxml"), "utf8");
    const score = parseMusicXml(xml);
    const runtime = await import("opensheetmusicdisplay");
    const container = document.createElement("div");
    document.body.append(container);
    const renderer = createOsmdScoreRenderer(runtime, { container, score, layout: { zoomPercent: 100, hand: "both", theme: "light" } });
    await renderer.load(xml);
    const event = buildExpectedTimeline(score)[0]!;
    renderer.setExpected(event);
    const cursor = container.querySelector<HTMLElement>("[data-practice-cursor]")!;
    const noteLeft = cursor.style.left;
    renderer.setPlaybackPosition?.({ measureIndex: 0, onsetInMeasureBeats: 0 });
    expect(cursor.style.left).not.toBe(noteLeft);
    const restLeft = cursor.style.left;
    renderer.setPracticeFeedback(null);
    expect(cursor.style.left).toBe(restLeft);
    renderer.setPlaybackPosition?.({ measureIndex: 0, onsetInMeasureBeats: 2 });
    expect(cursor.style.left).not.toBe(restLeft);
    expect(container.querySelectorAll('[data-score-expected="true"]')).toHaveLength(1);
    renderer.setPlaybackPosition?.(null);
    expect(cursor.style.left).toBe(noteLeft);
    renderer.dispose();
    container.remove();
  });

  it("renders a real long score horizontally despite XML breaks and restores its final event after zoom", async () => {
    const original = readFileSync(resolve(process.cwd(), "public/scores/long-practice.musicxml"), "utf8");
    const xml = original.replace('<measure number="9">', '<measure number="9"><print new-page="yes" new-system="yes"/>');
    const score = parseMusicXml(xml);
    const runtime = await import("opensheetmusicdisplay");
    const container = document.createElement("div");
    document.body.append(container);
    const renderer = createOsmdScoreRenderer(runtime, {
      container, score, layout: { zoomPercent: 100, hand: "both", theme: "light" },
    });
    const result = await renderer.load(xml);
    expect(result.unmappedNoteIds).toEqual([]);
    const svg = container.querySelector("svg")!;
    expect(Number(svg.getAttribute("width"))).toBeGreaterThan(1500);
    expect(Number(svg.getAttribute("height"))).toBeLessThan(500);
    const timeline = buildExpectedTimeline(score);
    for (const event of timeline) expect(renderer.setExpected(event).cursorPositioned).toBe(true);
    const finalEvent = timeline.at(-1)!;
    renderer.updateLayout({ zoomPercent: 120, hand: "both", theme: "dark" });
    expect(container.querySelector('[data-score-expected]')).toHaveAttribute("data-score-note-id", finalEvent.noteIds[0]);
    expect(container.querySelector('[data-practice-cursor]')).toBeInTheDocument();
    expect(xml).toContain('new-page="yes"');
    renderer.dispose();
    container.remove();
  });

  it("preserves both piano staves and their SVG when changing the evaluated hand", async () => {
    const xml = readFileSync(resolve(process.cwd(), "public/scores/grand-staff.musicxml"), "utf8");
    const score = parseMusicXml(xml);
    const runtime = await import("opensheetmusicdisplay");
    const container = document.createElement("div");
    document.body.append(container);
    const renderer = createOsmdScoreRenderer(runtime, {
      container, score, layout: { zoomPercent: 100, hand: "both", theme: "light" },
    });
    await renderer.load(xml);
    const svg = container.querySelector("svg");
    for (const hand of ["left", "right", "both"] as const) {
      renderer.updateLayout({ zoomPercent: 100, hand, theme: "light" });
      const event = filterExpectedTimelineByHand(buildExpectedTimeline(score), hand)[0];
      expect(event).toBeDefined();
      const result = renderer.setExpected(event ?? null);
      expect(result.unmappedNoteIds).toEqual([]);
      expect(result.highlightedNoteIds).toEqual(event?.noteIds);
      expect(container.querySelector("svg")).toBe(svg);
    }
    renderer.dispose();
    container.remove();
  });

  it("never moves the document for a cursor without a score viewport", () => {
    const cursor = document.createElement("div");
    document.body.append(cursor);
    const scrollIntoView = vi.mocked(cursor.scrollIntoView);
    vi.spyOn(cursor, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 900,
      top: 900,
      right: 20,
      bottom: 920,
      left: 0,
      width: 20,
      height: 20,
      toJSON: () => undefined,
    });
    const matchMedia = vi.mocked(window.matchMedia);
    matchMedia.mockReturnValue({ matches: false } as MediaQueryList);

    scrollIntoView.mockClear();
    expect(keepScoreCursorVisible(cursor)).toBe(false);
    expect(scrollIntoView).not.toHaveBeenCalled();
    matchMedia.mockReturnValue({ matches: false } as MediaQueryList);
    cursor.remove();
  });

  it("moves only its viewport to the first third, honors manual exploration and reduced motion", () => {
    const scroller = document.createElement("div");
    const cursor = document.createElement("div");
    scroller.style.overflowX = "auto";
    scroller.dataset.scoreScroll = "true";
    scroller.scrollTo = vi.fn();
    Object.defineProperties(scroller, {
      clientWidth: { value: 300 }, scrollWidth: { value: 2000 },
      clientHeight: { value: 300 }, scrollHeight: { value: 300 },
    });
    scroller.append(cursor);
    document.body.append(scroller);
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      right: 300,
      bottom: 300,
      left: 0,
      width: 300,
      height: 300,
      toJSON: () => undefined,
    });
    vi.spyOn(cursor, "getBoundingClientRect").mockReturnValue({
      x: 500,
      y: 100,
      top: 100,
      right: 520,
      bottom: 120,
      left: 500,
      width: 20,
      height: 20,
      toJSON: () => undefined,
    });

    expect(keepScoreCursorVisible(cursor)).toBe(true);
    expect(scroller.scrollTo).toHaveBeenCalledWith({
      behavior: "smooth",
      left: 400,
      top: 0,
    });
    // Subsequent evaluator ticks must not restart the same native animation.
    expect(keepScoreCursorVisible(cursor)).toBe(false);
    expect(scroller.scrollTo).toHaveBeenCalledTimes(1);
    stopScoreViewportFollow(scroller);
    expect(scroller.scrollTo).toHaveBeenLastCalledWith({ behavior: "instant", left: 0, top: 0 });
    vi.mocked(scroller.scrollTo).mockClear();
    scroller.dataset.scoreFollowing = "false";
    expect(keepScoreCursorVisible(cursor)).toBe(false);
    expect(scroller.scrollTo).not.toHaveBeenCalled();
    scroller.dataset.scoreFollowing = "true";
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    expect(keepScoreCursorVisible(cursor)).toBe(true);
    expect(scroller.scrollTo).toHaveBeenCalledWith({ behavior: "auto", left: 400, top: 0 });
    vi.mocked(window.matchMedia).mockReturnValue({ matches: false } as MediaQueryList);
    scroller.remove();
  });

  it("ignores staging geometry and restores a committed cursor without a native animation", () => {
    const viewport = document.createElement("div");
    viewport.dataset.scoreScroll = "true";
    viewport.dataset.scoreFollowing = "true";
    viewport.scrollTo = vi.fn();
    const surface = document.createElement("div");
    surface.dataset.scoreRenderSurface = "staging";
    const cursor = document.createElement("div");
    surface.append(cursor);
    viewport.append(surface);
    document.body.append(viewport);
    Object.defineProperties(viewport, {
      clientWidth: { value: 1004 }, scrollWidth: { value: 3888 },
      clientHeight: { value: 463 }, scrollHeight: { value: 463 },
    });
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 154, 1006, 465));
    vi.spyOn(cursor, "getBoundingClientRect").mockReturnValue(new DOMRect(1178, 260, 30, 120));
    expect(keepScoreCursorVisible(cursor, true)).toBe(false);
    expect(viewport.scrollTo).not.toHaveBeenCalled();

    surface.dataset.scoreRenderSurface = "active";
    expect(keepScoreCursorVisible(cursor, true, "instant")).toBe(true);
    expect(viewport.scrollTo).toHaveBeenLastCalledWith({
      behavior: "instant", left: 1168 - 1006 / 3, top: 0,
    });
    // A reconstruction may restore geometry, but must not take control back
    // from someone exploring manually.
    viewport.dataset.scoreFollowing = "false";
    vi.mocked(viewport.scrollTo).mockClear();
    expect(keepScoreCursorVisible(cursor, true, "instant")).toBe(false);
    expect(viewport.scrollTo).not.toHaveBeenCalled();
    viewport.remove();
  });

  it("resolves direct and default-wrapped OSMD runtime exports defensively", () => {
    class RuntimeConstructor {}
    const direct = resolveOsmdRuntime({
      OpenSheetMusicDisplay: RuntimeConstructor,
    });
    const wrapped = resolveOsmdRuntime({
      default: { OpenSheetMusicDisplay: RuntimeConstructor },
    });

    expect(direct.OpenSheetMusicDisplay).toBe(RuntimeConstructor);
    expect(wrapped.OpenSheetMusicDisplay).toBe(RuntimeConstructor);
    expect(() => resolveOsmdRuntime({ default: {} })).toThrow(
      "OpenSheetMusicDisplay runtime export is unavailable",
    );
  });

  it("maps domain notes semantically and updates expected notes without rerendering", async () => {
    const runtime = await import("opensheetmusicdisplay");
    const score = parseMusicXml(SIMPLE_SCORE_XML, {
      sourceName: "dos-notas.musicxml",
    });
    const timeline = buildExpectedTimeline(score);
    const firstExpected = timeline[0];
    const secondExpected = timeline[1];
    expect(firstExpected).toBeDefined();
    expect(secondExpected).toBeDefined();

    const container = document.createElement("div");
    document.body.append(container);
    const loadAbortController = new AbortController();
    const renderer = createOsmdScoreRenderer(runtime, {
      container,
      score,
      layout: { zoomPercent: 100, hand: "both", theme: "light" },
      signal: loadAbortController.signal,
    });

    const loadResult = await renderer.load(SIMPLE_SCORE_XML);
    loadAbortController.abort();
    expect(() =>
      renderer.updateLayout({
        zoomPercent: 100,
        hand: "both",
        theme: "light",
      }),
    ).not.toThrow();
    expect(loadResult).toEqual({ mappedNoteCount: 2, unmappedNoteIds: [] });
    const renderedSvg = container.querySelector("svg");
    expect(renderedSvg).not.toBeNull();
    expect(renderedSvg).toHaveAttribute("aria-hidden", "true");
    expect(renderedSvg).toHaveAttribute("focusable", "false");

    const firstResult = renderer.setExpected(firstExpected ?? null);
    expect(firstResult).toMatchObject({
      highlightedNoteIds: firstExpected?.noteIds,
      unmappedNoteIds: [],
      cursorPositioned: true,
    });
    expect(container.querySelector("svg")).toBe(renderedSvg);
    expect(
      container.querySelectorAll('[data-score-expected="true"]'),
    ).toHaveLength(1);

    const feedbackResult = renderer.setPracticeFeedback({
      expectedEventId: firstExpected?.id ?? "missing",
      correctNoteIds: firstExpected?.noteIds ?? [],
    });
    expect(feedbackResult.unmappedNoteIds).toEqual([]);
    expect(container.querySelector("svg")).toBe(renderedSvg);
    expect(
      container.querySelectorAll('[data-score-correct="true"]'),
    ).toHaveLength(1);

    const secondResult = renderer.setExpected(secondExpected ?? null);
    expect(secondResult).toMatchObject({
      highlightedNoteIds: secondExpected?.noteIds,
      unmappedNoteIds: [],
      cursorPositioned: true,
    });
    expect(container.querySelector("svg")).toBe(renderedSvg);
    expect(
      container.querySelectorAll('[data-score-expected="true"]'),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll('[data-score-correct="true"]'),
    ).toHaveLength(0);

    renderer.setExpected(null);
    expect(
      container.querySelectorAll('[data-score-expected="true"]'),
    ).toHaveLength(0);
    renderer.dispose();
    renderer.dispose();
    expect(container).toBeEmptyDOMElement();
  });

  it("colors only matched chord ScoreNote ids without rerendering or inventing notes", async () => {
    const xml = readFileSync(
      resolve(process.cwd(), "public", "scores", "do-mi-sol.musicxml"),
      "utf8",
    );
    const runtime = await import("opensheetmusicdisplay");
    const score = parseMusicXml(xml, { sourceName: "do-mi-sol.musicxml" });
    const expected = buildExpectedTimeline(score)[0];
    if (expected === undefined) {
      throw new Error("Chord fixture has no ExpectedEvent");
    }
    const container = document.createElement("div");
    document.body.append(container);
    const renderer = createOsmdScoreRenderer(runtime, {
      container,
      score,
      layout: { zoomPercent: 100, hand: "both", theme: "light" },
    });
    await renderer.load(xml);
    renderer.setExpected(expected);
    const renderedSvg = container.querySelector("svg");
    const firstNoteId = expected.noteIds[0];
    if (firstNoteId === undefined) {
      throw new Error("Chord fixture has no note ids");
    }

    const result = renderer.setPracticeFeedback({
      expectedEventId: expected.id,
      correctNoteIds: [firstNoteId],
    });

    expect(result.highlightedNoteIds).toEqual(expected.noteIds);
    expect(result.unmappedNoteIds).toEqual([]);
    expect(container.querySelector("svg")).toBe(renderedSvg);
    expect(
      container.querySelectorAll('[data-score-expected="true"]'),
    ).toHaveLength(3);
    expect(
      container.querySelectorAll('[data-score-correct="true"]'),
    ).toHaveLength(1);
    expect(
      container.querySelector(
        `[data-score-note-id="${firstNoteId}"] path`,
      ),
    ).toHaveAttribute("fill", "#11855F");
    for (const missingNoteId of expected.noteIds.slice(1)) {
      expect(
        container.querySelector(
          `[data-score-note-id="${missingNoteId}"] path`,
        ),
      ).toHaveAttribute("fill", "#6256D9");
    }

    renderer.setPracticeFeedback(null);
    expect(
      container.querySelectorAll('[data-score-correct="true"]'),
    ).toHaveLength(0);
    expect(
      container.querySelectorAll('[data-score-expected="true"]'),
    ).toHaveLength(3);
    renderer.dispose();
  });

  it("honors cooperative cancellation before OSMD starts loading", async () => {
    const runtime = await import("opensheetmusicdisplay");
    const score = parseMusicXml(SIMPLE_SCORE_XML);
    const container = document.createElement("div");
    document.body.append(container);
    const abortController = new AbortController();
    const renderer = createOsmdScoreRenderer(runtime, {
      container,
      score,
      layout: { zoomPercent: 100, hand: "both", theme: "light" },
      signal: abortController.signal,
    });

    abortController.abort();
    await expect(renderer.load(SIMPLE_SCORE_XML)).rejects.toMatchObject({
      name: "AbortError",
    });
    renderer.dispose();
  });

  it("rejects a successful OSMD pipeline that produced no SVG", async () => {
    class SvglessOsmd {
      Zoom = 1;
      readonly Sheet = { Instruments: [] };

      async load(): Promise<void> {}
      render(): void {}
      clear(): void {}
    }

    const score = parseMusicXml(SIMPLE_SCORE_XML);
    const container = document.createElement("div");
    document.body.append(container);
    const renderer = createOsmdScoreRenderer(
      { OpenSheetMusicDisplay: SvglessOsmd },
      {
        container,
        score,
        layout: { zoomPercent: 100, hand: "both", theme: "light" },
      },
    );

    await expect(renderer.load(SIMPLE_SCORE_XML)).rejects.toThrow(
      "without producing an SVG score surface",
    );
    renderer.dispose();
  });
});


describe("OSMD note colors through mapped domain identities",()=>{
 it("colors only mapped note heads, preserves the expected note and restores base styles without reloading XML",async()=>{
  const score=parseMusicXml(SIMPLE_SCORE_XML),runtime=await import("opensheetmusicdisplay");
  const container=document.createElement("div");document.body.append(container);
  const renderer=createOsmdScoreRenderer(runtime,{container,score,layout:{zoomPercent:100,hand:"both",theme:"light"}});
  await renderer.load(SIMPLE_SCORE_XML);
  const events=buildExpectedTimeline(score),first=events[0]!,second=events[1]!;
  const surface=container.querySelector("svg");
  const nonHeads=Array.from(container.querySelectorAll(".vf-stem path, .vf-clef path")).map(path=>path.getAttribute("fill"));
  renderer.setExpected(first);
  renderer.setNoteColors?.({...DEFAULT_NOTE_COLOR_PREFERENCES,enabled:true});
  expect(container.querySelector("svg")).toBe(surface);
  const c=container.querySelector<SVGGElement>(`[data-score-domain-note="${first.noteIds[0]}"]`)!;
  const d=container.querySelector<SVGGElement>(`[data-score-domain-note="${second.noteIds[0]}"]`)!;
  expect(c.dataset.noteColor).toBe(DEFAULT_NOTE_PALETTE.C);expect(d.dataset.noteColor).toBe(DEFAULT_NOTE_PALETTE.D);
  expect(Array.from(container.querySelectorAll(".vf-stem path, .vf-clef path")).map(path=>path.getAttribute("fill"))).toEqual(nonHeads);
  renderer.setPracticeFeedback({expectedEventId:first.id,correctNoteIds:first.noteIds});
  expect(c.dataset.noteColor).toBe(DEFAULT_NOTE_PALETTE.C);expect(c.textContent).toContain("✓");
  renderer.setNoteColors?.(DEFAULT_NOTE_COLOR_PREFERENCES);
  expect(container.querySelectorAll("[data-note-color-marker]")).toHaveLength(0);
  expect(container.querySelectorAll('[data-score-expected="true"]')).toHaveLength(1);
  renderer.dispose();container.remove();
 });
 it("updates press, release and sustain on the bound occurrence and reapplies colors after SVG reconstruction",async()=>{
  const score=parseMusicXml(SIMPLE_SCORE_XML),runtime=await import("opensheetmusicdisplay");
  const container=document.createElement("div");document.body.append(container);
  const renderer=createOsmdScoreRenderer(runtime,{container,score,layout:{zoomPercent:100,hand:"both",theme:"light"}});
  await renderer.load(SIMPLE_SCORE_XML);const events=buildExpectedTimeline(score),first=events[0]!,second=events[1]!;
  renderer.setExpected(first);renderer.setNoteColors?.({...DEFAULT_NOTE_COLOR_PREFERENCES,enabled:true,mode:"activity"});
  const head=()=>container.querySelector<SVGGElement>(`[data-score-domain-note="${first.noteIds[0]}"]`)!;
  renderer.setNoteActivity?.({pressedNotes:[60],sustainedNotes:[],detectedNotes:[]});expect(head().dataset.noteColorActive).toBe("true");expect(head().dataset.noteColor).toBe(DEFAULT_NOTE_PALETTE.C);
  renderer.setExpected(second);expect(head().dataset.noteColorActive).toBe("true");
  // The input batch may already have advanced to another target. Binding is
  // resolved from evaluated IDs, never every occurrence of the same pitch.
  renderer.recordNoteAttack?.(60,[...first.noteIds,...second.noteIds]);
  renderer.recordNoteAttack?.(62,second.noteIds);
  renderer.setNoteActivity?.({pressedNotes:[60,62],sustainedNotes:[],detectedNotes:[]});
  expect(head().dataset.noteColorActive).toBe("true");
  expect(container.querySelector(`[data-score-domain-note="${second.noteIds[0]}"]`)).toHaveAttribute("data-note-color-active","true");
  renderer.setNoteActivity?.({pressedNotes:[],sustainedNotes:[60],detectedNotes:[]});expect(head().dataset.noteColorActive).toBe("false");expect(head().textContent).toContain("S");
  renderer.resize();expect(head().textContent).toContain("S");
  renderer.setNoteActivity?.({pressedNotes:[],sustainedNotes:[],detectedNotes:[]});expect(head().textContent).not.toContain("S");
  renderer.dispose();container.remove();
 });
});
