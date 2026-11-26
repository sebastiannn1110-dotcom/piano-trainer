import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildExpectedTimeline,
  type ExpectedEvent,
  type Score,
} from "@/features/score/domain";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import type {
  ScoreRenderer,
  ScoreRendererFactory,
  ScoreRendererLoadResult,
} from "@/features/score/infrastructure/score-renderer";
import {
  OsmdScoreView,
  type ScorePracticeFeedbackSnapshot,
} from "./osmd-score-view";

const SCORE_XML = `<?xml version="1.0" encoding="UTF-8"?>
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
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <forward><duration>2</duration></forward>
    </measure>
  </part>
</score-partwise>`;

interface FakeRendererHarness {
  readonly renderer: ScoreRenderer;
  readonly load: ReturnType<typeof vi.fn>;
  readonly updateLayout: ReturnType<typeof vi.fn>;
  readonly setExpected: ReturnType<typeof vi.fn>;
  readonly setPracticeFeedback: ReturnType<typeof vi.fn>;
  readonly resize: ReturnType<typeof vi.fn>;
  readonly dispose: ReturnType<typeof vi.fn>;
  readonly surface: HTMLElement;
}

function expectedEvent(score: Score, index = 0): ExpectedEvent {
  const event = buildExpectedTimeline(score)[index];
  if (event === undefined) {
    throw new Error(`Fixture has no expected event at index ${String(index)}`);
  }
  return event;
}

function createFakeRenderer(
  surface: HTMLElement,
  label: string,
  loadImplementation: (xml: string) => Promise<ScoreRendererLoadResult> =
    async () => ({ mappedNoteCount: 2, unmappedNoteIds: [] }),
): FakeRendererHarness {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("data-fake-renderer", label);
  svg.setAttribute("aria-hidden", "true");
  surface.append(svg);

  const load = vi.fn(loadImplementation);
  const updateLayout = vi.fn();
  const setExpected = vi.fn(() => ({
    highlightedNoteIds: [],
    unmappedNoteIds: [],
    cursorPositioned: true,
  }));
  const setPracticeFeedback = vi.fn(() => ({
    highlightedNoteIds: [],
    unmappedNoteIds: [],
    cursorPositioned: true,
  }));
  const resize = vi.fn();
  const dispose = vi.fn(() => surface.replaceChildren());
  return {
    renderer: {
      load,
      updateLayout,
      setExpected,
      setPracticeFeedback,
      resize,
      dispose,
    },
    load,
    updateLayout,
    setExpected,
    setPracticeFeedback,
    resize,
    dispose,
    surface,
  };
}

function deferred<T>() {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve(value: T) {
      resolvePromise?.(value);
    },
  };
}

class ControlledResizeObserver implements ResizeObserver {
  static latest: ControlledResizeObserver | null = null;
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();

  constructor(
    private readonly callback: ResizeObserverCallback,
  ) {
    ControlledResizeObserver.latest = this;
  }

  emit(width: number): void {
    this.callback(
      [{ contentRect: { width } } as ResizeObserverEntry],
      this,
    );
  }
}

class FakePracticeFeedbackSource {
  private readonly listeners = new Set<() => void>();
  private snapshot: ScorePracticeFeedbackSnapshot = {
    currentExpectedEventId: null,
    correctNoteIds: [],
    hasIncorrectScoreFeedback: false,
    lastResult: null,
  };

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): ScorePracticeFeedbackSnapshot => this.snapshot;
  readonly getServerSnapshot = (): ScorePracticeFeedbackSnapshot => this.snapshot;

  set(snapshot: ScorePracticeFeedbackSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  ControlledResizeObserver.latest = null;
});

describe("OsmdScoreView", () => {
  it("suspends following while exploring without changing musical position, then resumes and rebuilds systems at that position", async () => {
    const score = parseMusicXml(SCORE_XML);
    const expected = expectedEvent(score, 1);
    const instances: FakeRendererHarness[] = [];
    const factory: ScoreRendererFactory = async ({ container }) => {
      const instance = createFakeRenderer(container, `view-${instances.length}`);
      instances.push(instance);
      return instance.renderer;
    };
    render(<OsmdScoreView score={score} musicXml={SCORE_XML} expectedEvent={expected} zoomPercent={100} hand="both" rendererFactory={factory} />);
    await waitFor(() => expect(screen.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready"));
    const viewport = screen.getByRole("img");
    fireEvent.wheel(viewport, { deltaY: 100 });
    expect(viewport).toHaveAttribute("data-score-following", "false");
    expect(screen.getByTestId("score-renderer")).toHaveAttribute("data-current-event-id", expected.id);
    fireEvent.click(screen.getByRole("button", { name: "Seguir práctica" }));
    expect(viewport).toHaveAttribute("data-score-following", "true");
    fireEvent.change(screen.getByRole("combobox", { name: "Distribución de la partitura" }), { target: { value: "systems" } });
    await waitFor(() => expect(instances).toHaveLength(2));
    await waitFor(() => expect(screen.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready"));
    expect(instances[1]?.setExpected).toHaveBeenLastCalledWith(expected);
    expect(instances[0]?.dispose).toHaveBeenCalledTimes(1);
  });

  it("keeps written flats distinct from their enharmonic keyboard pitches", async () => {
    const xml = SCORE_XML.replace('<step>D</step><octave>4</octave>', '<step>D</step><alter>-1</alter><octave>4</octave>');
    const score = parseMusicXml(xml);
    const factory: ScoreRendererFactory = async ({ container }) => createFakeRenderer(container, "flat").renderer;
    render(<OsmdScoreView score={score} musicXml={xml} expectedEvent={expectedEvent(score, 1)} zoomPercent={100} hand="both" rendererFactory={factory} />);
    await waitFor(() => expect(screen.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready"));
    expect(screen.getByTestId("score-expected-summary")).toHaveTextContent("Re♭4");
  });

  it("exposes an accessible score, updates expected/layout state without reload, and debounces resize", async () => {
    vi.stubGlobal("ResizeObserver", ControlledResizeObserver);
    const score = parseMusicXml(SCORE_XML, { sourceName: "dos-notas.musicxml" });
    const firstExpected = expectedEvent(score);
    const secondExpected = expectedEvent(score, 1);
    const instances: FakeRendererHarness[] = [];
    const factory: ScoreRendererFactory = async ({ container }) => {
      const instance = createFakeRenderer(container, "primary");
      instances.push(instance);
      return instance.renderer;
    };

    const { rerender } = render(
      <OsmdScoreView
        score={score}
        musicXml={SCORE_XML}
        expectedEvent={firstExpected}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
      />,
    );

    const root = screen.getByTestId("score-renderer");
    expect(root).toHaveAttribute("data-render-state", "renderer-loading");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Cargando el motor de partitura",
    );
    await waitFor(() => {
      expect(root).toHaveAttribute("data-render-state", "ready");
    });

    const image = screen.getByRole("img");
    expect(image).toHaveAccessibleName("Partitura: Dos notas");
    expect(image).toHaveAttribute("tabindex", "0");
    expect(image).toHaveAccessibleDescription(
      /Partitura Dos notas, de Prueba\. 1 compases y 1 pentagramas\./,
    );
    expect(root).toHaveAttribute("data-current-event-id", firstExpected.id);
    const expectedSummary = screen.getByTestId("score-expected-summary");
    expect(expectedSummary).toHaveTextContent("Esperado · compás 1, pulso 1");
    expect(expectedSummary.firstElementChild).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(instances).toHaveLength(1);
    expect(instances[0]?.load).toHaveBeenCalledWith(SCORE_XML);
    expect(instances[0]?.setExpected).toHaveBeenLastCalledWith(firstExpected);

    const activeSvg = document.querySelector('[data-fake-renderer="primary"]');
    rerender(
      <OsmdScoreView
        score={score}
        musicXml={SCORE_XML}
        expectedEvent={secondExpected}
        zoomPercent={120}
        hand="right"
        rendererFactory={factory}
      />,
    );

    await waitFor(() => {
      expect(instances[0]?.setExpected).toHaveBeenLastCalledWith(secondExpected);
      expect(instances[0]?.updateLayout).toHaveBeenLastCalledWith({
        zoomPercent: 120,
        hand: "right",
        theme: "light",
        notationView: "horizontal",
      });
    });
    expect(instances).toHaveLength(1);
    expect(document.querySelector('[data-fake-renderer="primary"]')).toBe(
      activeSvg,
    );
    expect(root).toHaveAttribute("data-current-event-id", secondExpected.id);

    act(() => {
      ControlledResizeObserver.latest?.emit(700);
      ControlledResizeObserver.latest?.emit(720);
    });
    expect(instances[0]?.resize).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(instances[0]?.resize).toHaveBeenCalledTimes(1);
    });
  });

  it("applies practice feedback imperatively and reports mapping gaps without reloading", async () => {
    const score = parseMusicXml(SCORE_XML);
    const expected = expectedEvent(score);
    const source = new FakePracticeFeedbackSource();
    const instances: FakeRendererHarness[] = [];
    const factory: ScoreRendererFactory = async ({ container }) => {
      const instance = createFakeRenderer(container, "feedback");
      instances.push(instance);
      return instance.renderer;
    };
    render(
      <OsmdScoreView
        score={score}
        musicXml={SCORE_XML}
        expectedEvent={expected}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
        feedbackSource={source}
      />,
    );
    const root = screen.getByTestId("score-renderer");
    await waitFor(() => expect(root).toHaveAttribute("data-render-state", "ready"));
    expect(instances[0]?.load).toHaveBeenCalledTimes(1);

    const correctNoteId = expected.noteIds[0];
    if (correctNoteId === undefined) {
      throw new Error("Expected fixture note id");
    }
    instances[0]?.setPracticeFeedback.mockReturnValue({
      highlightedNoteIds: expected.noteIds,
      unmappedNoteIds: [correctNoteId],
      cursorPositioned: true,
    });
    act(() => {
      source.set({
        currentExpectedEventId: expected.id,
        correctNoteIds: [correctNoteId],
        hasIncorrectScoreFeedback: true,
        lastResult: { type: "partial" },
      });
    });

    await waitFor(() => {
      expect(instances[0]?.setPracticeFeedback).toHaveBeenLastCalledWith({
        expectedEventId: expected.id,
        correctNoteIds: [correctNoteId],
      });
      expect(root).toHaveAttribute("data-evaluation-state", "incorrect");
    });
    expect(screen.getByTestId("score-incorrect-indicator")).toHaveTextContent(
      "la nota esperada no cambia",
    );
    expect(screen.getByText(/mapping visual no disponible/i)).toBeVisible();
    expect(instances[0]?.load).toHaveBeenCalledTimes(1);

    act(() => {
      source.set({
        currentExpectedEventId: expected.id,
        correctNoteIds: [correctNoteId],
        hasIncorrectScoreFeedback: false,
        lastResult: { type: "correct" },
      });
    });
    await waitFor(() => {
      expect(root).toHaveAttribute("data-evaluation-state", "correct");
      expect(screen.queryByTestId("score-incorrect-indicator")).not.toBeInTheDocument();
    });
    expect(instances[0]?.load).toHaveBeenCalledTimes(1);
  });

  it("keeps the last valid SVG visible when a replacement document fails", async () => {
    const firstScore = parseMusicXml(SCORE_XML);
    const secondXml = SCORE_XML.replace("Dos notas", "Partitura rota");
    const secondScore = parseMusicXml(secondXml);
    const instances: FakeRendererHarness[] = [];
    const factory: ScoreRendererFactory = async ({ container, score }) => {
      const instance = createFakeRenderer(
        container,
        score.id,
        score.id === secondScore.id
          ? async () => {
              throw new Error("SVG backend rejected the document");
            }
          : undefined,
      );
      instances.push(instance);
      return instance.renderer;
    };

    const { rerender } = render(
      <OsmdScoreView
        score={firstScore}
        musicXml={SCORE_XML}
        expectedEvent={expectedEvent(firstScore)}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("score-renderer")).toHaveAttribute(
        "data-render-state",
        "ready",
      );
    });

    const validSvg = document.querySelector(
      `[data-fake-renderer="${firstScore.id}"]`,
    );
    rerender(
      <OsmdScoreView
        score={secondScore}
        musicXml={secondXml}
        expectedEvent={expectedEvent(secondScore)}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
      />,
    );

    const replacementAlert = await screen.findByRole("alert");
    expect(replacementAlert).toHaveTextContent(
      "SVG backend rejected the document",
    );
    expect(replacementAlert).toHaveTextContent(
      "La partitura anterior sigue visible. Reintenta antes de navegar.",
    );
    expect(document.querySelector(`[data-fake-renderer="${firstScore.id}"]`)).toBe(
      validSvg,
    );
    expect(document.querySelector(`[data-fake-renderer="${secondScore.id}"]`)).toBeNull();
    expect(instances[0]?.dispose).not.toHaveBeenCalled();
    expect(instances[1]?.dispose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("img")).toHaveAccessibleName("Partitura: Dos notas");
  });

  it("disposes the stale Strict Mode renderer and commits only the newest generation", async () => {
    const score = parseMusicXml(SCORE_XML);
    const gates: ReturnType<typeof deferred<ScoreRendererLoadResult>>[] = [];
    const instances: FakeRendererHarness[] = [];
    const factory: ScoreRendererFactory = async ({ container }) => {
      const gate = deferred<ScoreRendererLoadResult>();
      const instance = createFakeRenderer(
        container,
        `generation-${String(instances.length + 1)}`,
        async () => gate.promise,
      );
      gates.push(gate);
      instances.push(instance);
      return instance.renderer;
    };

    render(
      <StrictMode>
        <OsmdScoreView
          score={score}
          musicXml={SCORE_XML}
          expectedEvent={expectedEvent(score)}
          zoomPercent={100}
          hand="both"
          rendererFactory={factory}
        />
      </StrictMode>,
    );
    await waitFor(() => expect(instances).toHaveLength(2));

    await act(async () => {
      gates[1]?.resolve({ mappedNoteCount: 2, unmappedNoteIds: [] });
      await gates[1]?.promise;
    });
    await waitFor(() => {
      expect(screen.getByTestId("score-renderer")).toHaveAttribute(
        "data-render-state",
        "ready",
      );
    });
    expect(
      document.querySelector('[data-fake-renderer="generation-2"]'),
    ).toBeInTheDocument();

    await act(async () => {
      gates[0]?.resolve({ mappedNoteCount: 2, unmappedNoteIds: [] });
      await gates[0]?.promise;
    });
    await waitFor(() => {
      expect(instances[0]?.dispose).toHaveBeenCalledTimes(1);
    });
    expect(
      document.querySelector('[data-fake-renderer="generation-1"]'),
    ).not.toBeInTheDocument();
    expect(instances[1]?.dispose).not.toHaveBeenCalled();
  });

  it("times out a stuck factory and disposes its late renderer", async () => {
    const score = parseMusicXml(SCORE_XML);
    const gate = deferred<ScoreRenderer>();
    const statuses: string[] = [];
    let lateInstance: FakeRendererHarness | null = null;
    const factory: ScoreRendererFactory = ({ container }) => {
      lateInstance = createFakeRenderer(container, "late-factory");
      return gate.promise;
    };

    render(
      <OsmdScoreView
        score={score}
        musicXml={SCORE_XML}
        expectedEvent={expectedEvent(score)}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
        watchdogTimeouts={{ factoryMs: 15, loadMs: 100 }}
        onStatusChange={(status) => statuses.push(status)}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "El motor de partitura tardó demasiado",
    );
    expect(screen.getByTestId("score-renderer")).toHaveAttribute(
      "data-render-state",
      "error",
    );
    expect(
      document.querySelector('[data-score-render-surface="staging"]'),
    ).toBeNull();
    expect(statuses).toEqual(["renderer-loading", "error"]);

    await act(async () => {
      if (lateInstance === null) {
        throw new Error("The late renderer factory was never invoked");
      }
      gate.resolve(lateInstance.renderer);
      await gate.promise;
    });
    await waitFor(() => {
      expect(lateInstance?.dispose).toHaveBeenCalledTimes(1);
    });
  });

  it("times out a stuck renderer load and stays terminal after a late resolve", async () => {
    const score = parseMusicXml(SCORE_XML);
    const gate = deferred<ScoreRendererLoadResult>();
    const instances: FakeRendererHarness[] = [];
    const factory: ScoreRendererFactory = async ({ container }) => {
      const instance = createFakeRenderer(
        container,
        "stuck-load",
        async () => gate.promise,
      );
      instances.push(instance);
      return instance.renderer;
    };

    render(
      <OsmdScoreView
        score={score}
        musicXml={SCORE_XML}
        expectedEvent={expectedEvent(score)}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
        watchdogTimeouts={{ factoryMs: 100, loadMs: 15 }}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "El renderizado tardó demasiado",
    );
    expect(instances[0]?.dispose).toHaveBeenCalledTimes(1);
    expect(
      document.querySelector('[data-score-render-surface="staging"]'),
    ).toBeNull();

    await act(async () => {
      gate.resolve({ mappedNoteCount: 2, unmappedNoteIds: [] });
      await gate.promise;
    });
    expect(screen.getByTestId("score-renderer")).toHaveAttribute(
      "data-render-state",
      "error",
    );
    expect(instances[0]?.dispose).toHaveBeenCalledTimes(1);
  });

  it("rejects a renderer without SVG and recovers through retry", async () => {
    const score = parseMusicXml(SCORE_XML);
    const instances: FakeRendererHarness[] = [];
    const factory: ScoreRendererFactory = async ({ container }) => {
      const instance = createFakeRenderer(
        container,
        `svg-attempt-${String(instances.length + 1)}`,
      );
      instances.push(instance);
      if (instances.length === 1) {
        container.replaceChildren();
      }
      return instance.renderer;
    };

    render(
      <OsmdScoreView
        score={score}
        musicXml={SCORE_XML}
        expectedEvent={expectedEvent(score)}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "without an SVG surface",
    );
    expect(instances[0]?.dispose).toHaveBeenCalledTimes(1);

    screen.getByRole("button", { name: "Reintentar" }).click();
    await waitFor(() => {
      expect(screen.getByTestId("score-renderer")).toHaveAttribute(
        "data-render-state",
        "ready",
      );
    });
    expect(instances).toHaveLength(2);
    expect(
      document.querySelector('[data-fake-renderer="svg-attempt-2"]'),
    ).toBeInTheDocument();
  });

  it("keeps the last valid SVG when expected-marker setup fails before swap", async () => {
    const firstScore = parseMusicXml(SCORE_XML);
    const secondXml = SCORE_XML.replace("Dos notas", "Marcador roto");
    const secondScore = parseMusicXml(secondXml);
    const instances: FakeRendererHarness[] = [];
    const factory: ScoreRendererFactory = async ({ container, score }) => {
      const instance = createFakeRenderer(container, score.id);
      if (score.id === secondScore.id) {
        instance.setExpected.mockImplementation(() => {
          throw new Error("Expected marker failed");
        });
      }
      instances.push(instance);
      return instance.renderer;
    };

    const { rerender } = render(
      <OsmdScoreView
        score={firstScore}
        musicXml={SCORE_XML}
        expectedEvent={expectedEvent(firstScore)}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("score-renderer")).toHaveAttribute(
        "data-render-state",
        "ready",
      );
    });
    const validSvg = document.querySelector(
      `[data-fake-renderer="${firstScore.id}"]`,
    );

    rerender(
      <OsmdScoreView
        score={secondScore}
        musicXml={secondXml}
        expectedEvent={expectedEvent(secondScore)}
        zoomPercent={100}
        hand="both"
        rendererFactory={factory}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Expected marker failed",
    );
    expect(document.querySelector(`[data-fake-renderer="${firstScore.id}"]`)).toBe(
      validSvg,
    );
    expect(instances[0]?.dispose).not.toHaveBeenCalled();
    expect(instances[1]?.dispose).toHaveBeenCalledTimes(1);
  });
});
