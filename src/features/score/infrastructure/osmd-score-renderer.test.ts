import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildExpectedTimeline } from "@/features/score/domain";
import { parseMusicXml } from "./musicxml-parser";
import {
  createOsmdScoreRenderer,
  keepScoreCursorVisible,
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
  it("scrolls an offscreen cursor smoothly without rerendering and honors reduced motion", () => {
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

    expect(keepScoreCursorVisible(cursor)).toBe(true);
    expect(scrollIntoView).toHaveBeenLastCalledWith({
      behavior: "smooth",
      block: "nearest",
      inline: "nearest",
    });

    matchMedia.mockReturnValue({ matches: true } as MediaQueryList);
    expect(keepScoreCursorVisible(cursor)).toBe(true);
    expect(scrollIntoView).toHaveBeenLastCalledWith({
      behavior: "auto",
      block: "nearest",
      inline: "nearest",
    });
    matchMedia.mockReturnValue({ matches: false } as MediaQueryList);
    cursor.remove();
  });

  it("detects a cursor clipped by the score's internal scroll container", () => {
    const scroller = document.createElement("div");
    const cursor = document.createElement("div");
    scroller.style.overflowX = "auto";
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
    expect(cursor.scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "nearest",
      inline: "nearest",
    });
    scroller.remove();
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
