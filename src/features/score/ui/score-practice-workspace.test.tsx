import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StrictMode, useEffect } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemorySettingsRepository } from "@/core/storage/settings-repository";
import {
  DEFAULT_SCORE_PREFERENCES,
  MemoryScorePreferencesRepository,
  type ScorePreferences,
} from "@/features/score/application/score-preferences";
import {
  ScoreSession,
  type ScoreSessionDependencies,
} from "@/features/score/application/score-session";
import type {
  ExpectedEvent,
  Score,
  ScoreHandSelection,
} from "@/features/score/domain";
import {
  parseMusicXml,
  validateMusicXmlFile,
} from "@/features/score/infrastructure";
import { MidiController } from "@/features/midi/application/midi-controller";
import {
  FakeMidiAccessHandle,
  FakeMidiGateway,
  FakeMidiInputHandle,
} from "@/features/midi/infrastructure";
import {
  DEFAULT_PRACTICE_PREFERENCES,
  MemoryPracticePreferencesRepository,
} from "@/features/practice/application/practice-preferences";
import {
  WebAudioMetronome,
  type Metronome,
} from "@/features/practice/infrastructure/web-audio-metronome";
import { ScorePracticeWorkspace } from "./score-practice-workspace";

interface MockOsmdScoreViewProps {
  readonly score: Score;
  readonly expectedEvent: ExpectedEvent | null;
  readonly zoomPercent: number;
  readonly hand: ScoreHandSelection;
  readonly onStatusChange?: (
    status: "renderer-loading" | "rendering" | "ready" | "error",
  ) => void;
}

vi.mock("./osmd-score-view", () => ({
  OsmdScoreView({
    score,
    expectedEvent,
    zoomPercent,
    hand,
    onStatusChange,
  }: MockOsmdScoreViewProps) {
    useEffect(() => {
      onStatusChange?.(score.title === "Renderer failure" ? "error" : "ready");
    }, [onStatusChange, score.title]);
    return (
      <div
        data-testid="mock-score-view"
        data-score-title={score.title}
        data-expected-midi={expectedEvent?.midiNumbers.join(",") ?? ""}
        data-zoom={zoomPercent}
        data-hand={hand}
      >
        Partitura renderizada: {score.title}
      </div>
    );
  },
}));

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), "public", "scores", name), "utf8");
}

const DO_RE_MI_XML = fixture("do-re-mi.musicxml");
const DO_MI_SOL_XML = fixture("do-mi-sol.musicxml");
const GRAND_STAFF_XML = fixture("grand-staff.musicxml");

class RecordingScorePreferencesRepository extends MemoryScorePreferencesRepository {
  readonly saves: ScorePreferences[] = [];

  override async save(preferences: ScorePreferences): Promise<void> {
    this.saves.push(Object.freeze({ ...preferences }));
    await super.save(preferences);
  }
}

function createScoreHarness(options: {
  readonly preferences?: RecordingScorePreferencesRepository;
  readonly defaultBuiltInXml?: string;
  readonly loadBuiltIn?: ScoreSessionDependencies["loadBuiltIn"];
  readonly sourceTimeoutMs?: number;
} = {}) {
  const preferences =
    options.preferences ??
    new RecordingScorePreferencesRepository({ ...DEFAULT_SCORE_PREFERENCES });
  const session = new ScoreSession({
    preferences,
    parse: (xml, sourceName) => parseMusicXml(xml, { sourceName }),
    readFile: validateMusicXmlFile,
    loadBuiltIn:
      options.loadBuiltIn ??
      (async (definition) => {
        if (definition.id === "do-re-mi") {
          return options.defaultBuiltInXml ?? DO_RE_MI_XML;
        }
        return DO_MI_SOL_XML;
      }),
    ...(options.sourceTimeoutMs === undefined
      ? {}
      : { sourceTimeoutMs: options.sourceTimeoutMs }),
  });
  return { preferences, session };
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

const midiControllers: MidiController[] = [];

async function createMidiHarness() {
  const piano = new FakeMidiInputHandle({
    id: "score-workspace-piano",
    name: "Digital Piano",
    manufacturer: "DREAM S.A.S.",
  });
  const access = new FakeMidiAccessHandle([piano]);
  const controller = new MidiController(
    new FakeMidiGateway({
      access,
      permission: { state: "granted", querySupported: true },
    }),
    new MemorySettingsRepository(),
  );
  await controller.initialize();
  midiControllers.push(controller);
  return { access, controller, piano };
}

function pianoKey(noteNumber: number): HTMLElement {
  const key = document.querySelector<HTMLElement>(
    `[data-midi-note="${noteNumber}"]`,
  );
  if (key === null) {
    throw new Error(`Virtual piano key ${noteNumber} was not rendered`);
  }
  return key;
}

async function waitForBuiltInScore(title: string): Promise<void> {
  await screen.findByRole("heading", { level: 1, name: title });
  await waitFor(() => {
    expect(screen.getByTestId("mock-score-view")).toHaveAttribute(
      "data-score-title",
      title,
    );
  });
}

async function showSettingsTab(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  const show = screen.queryByRole("button", {name: "Mostrar ajustes"});
  if (show) await user.click(show);
  await user.click(screen.getByRole("tab", {name}));
}

async function showSourceControls(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await showSettingsTab(user, "Avanzado");
  const summary = screen.getByText("Elegir ejercicio o importar");
  if (!summary.closest("details")?.open) await user.click(summary);
}

async function chooseBuiltIn(
  user: ReturnType<typeof userEvent.setup>,
  id: "do-re-mi" | "do-mi-sol",
  title: string,
): Promise<void> {
  await showSourceControls(user);
  await user.selectOptions(screen.getByLabelText("Ejercicio MusicXML"), id);
  await waitForBuiltInScore(title);
  if(title!=="Renderer failure"){
    await showSettingsTab(user,"Práctica");
    await user.selectOptions(screen.getByLabelText("Cuenta atrás en segundos"),"0");
    const hide=screen.getByLabelText("Ocultar ajustes al empezar");if((hide as HTMLInputElement).checked)await user.click(hide);
    await user.click(screen.getByRole("button",{name:"Empezar"}));
    await waitFor(()=>expect(screen.getByTestId("attempt-state")).toHaveAttribute("data-phase","running"));
    await showSourceControls(user);
  }
}

afterEach(async () => {
  const controllers = midiControllers.splice(0);
  await Promise.all(controllers.map((controller) => controller.stop()));
});

describe("ScorePracticeWorkspace", {timeout:15000}, () => {
  it("keeps a wrong note pending and advances once after the expected Note On", async () => {
    const user = userEvent.setup();
    const { access, controller, piano } = await createMidiHarness();
    const { session } = createScoreHarness();
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );

    await showSourceControls(user);
    expect(screen.getByLabelText("Ejercicio MusicXML")).toHaveValue("");
    expect(
      screen.getByText("Selecciona una canción para comenzar."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Preparando MusicXML y modelo musical/i),
    ).not.toBeInTheDocument();
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);
    expect(screen.getByTestId("mock-score-view")).toHaveAttribute(
      "data-expected-midi",
      "60",
    );

    await user.click(
      screen.getByRole("button", { name: "Siguiente nota o acorde" }),
    );
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "false");
      expect(pianoKey(62)).toHaveAttribute("data-expected", "true");
    });
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);

    await user.click(
      screen.getByRole("button", { name: "Nota o acorde anterior" }),
    );
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });
    await user.click(screen.getByRole("button",{name:"Empezar"}));
    await waitFor(()=>expect(screen.getByTestId("attempt-state")).toHaveAttribute("data-phase","running"));
    const positionBeforeMidi = session.getSnapshot().position;
    const positionLabelBeforeMidi = screen.getByTestId("score-position").textContent;

    act(() => {
      access.emit(piano.id, [0x90, 62, 76], performance.now());
    });
    await waitFor(() => {
      expect(pianoKey(62)).toHaveAttribute("data-physical", "pressed");
      expect(pianoKey(62)).toHaveAttribute("data-feedback", "incorrect");
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });
    expect(screen.getByTestId("practice-feedback")).toHaveAttribute(
      "data-feedback",
      "incorrect",
    );
    expect(screen.getByTestId("practice-feedback")).toHaveTextContent(
      /Tocaste Re \(D4\).*se esperaba Do \(C4\)/,
    );
    expect(screen.getByTestId("practice-incorrect-attempts")).toHaveTextContent(
      "1",
    );
    expect(session.getSnapshot().position).toEqual(positionBeforeMidi);
    expect(screen.getByTestId("score-position").textContent).toBe(
      positionLabelBeforeMidi,
    );

    act(() => {
      access.emit(piano.id, [0x80, 62, 0], performance.now());
      access.emit(piano.id, [0x90, 60, 91], performance.now());
    });
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-physical", "pressed");
      expect(pianoKey(60)).toHaveAttribute("data-feedback", "correct");
      expect(screen.getByTestId("practice-feedback")).toHaveAttribute(
        "data-feedback",
        "correct",
      );
    });
    expect(screen.getByTestId("practice-correct-attempts")).toHaveTextContent(
      "1",
    );
    await waitFor(() => {
      expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
      expect(pianoKey(60)).toHaveAttribute("data-expected", "false");
      expect(pianoKey(62)).toHaveAttribute("data-expected", "true");
    });

    act(() => {
      access.emit(piano.id, [0x80, 60, 0], performance.now());
    });

    await user.click(screen.getByRole("button", { name: "Compás siguiente" }));
    await waitFor(() => {
      expect(session.getSnapshot().position).toMatchObject({ measureIndex: 1 });
      expect(pianoKey(67)).toHaveAttribute("data-expected", "true");
    });
    expect(screen.getByTestId("score-position")).toHaveTextContent("Compás 2");

    await user.click(screen.getByRole("button", { name: "Compás anterior" }));
    await waitFor(() => {
      expect(session.getSnapshot().position).toMatchObject({ measureIndex: 0 });
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });

    await user.selectOptions(
      screen.getByLabelText("Ir al compás"),
      within(screen.getByLabelText("Ir al compás")).getByRole("option", { name: "2" }),
    );
    await waitFor(() => {
      expect(session.getSnapshot().position).toMatchObject({ measureIndex: 1 });
      expect(pianoKey(67)).toHaveAttribute("data-expected", "true");
    });
  });

  it("survives the full workspace Strict Mode lifecycle and reaches ready", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const { session } = createScoreHarness();

    render(
      <StrictMode>
        <ScorePracticeWorkspace midiController={controller} session={session} />
      </StrictMode>,
    );

    await showSourceControls(user);
    expect(screen.getByLabelText("Ejercicio MusicXML")).toHaveValue("");
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");

    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: "do-re-mi",
      expectedEvent: { midiNumbers: [60] },
    });
    expect(screen.getByTestId("mock-score-view")).toHaveAttribute(
      "data-expected-midi",
      "60",
    );
  });

  it("releases its owned AudioContext on Strict Mode cleanup and final unmount", async () => {
    const { controller } = await createMidiHarness();
    const { session } = createScoreHarness();
    const release = vi.spyOn(WebAudioMetronome.prototype, "release");

    const workspace = render(
      <StrictMode>
        <ScorePracticeWorkspace midiController={controller} session={session} />
      </StrictMode>,
    );

    await waitFor(() => {
      expect(release).toHaveBeenCalledTimes(1);
    });

    workspace.unmount();
    expect(release).toHaveBeenCalledTimes(2);
    release.mockRestore();
  });

  it("leaves an injected metronome under its caller's ownership", async () => {
    const { controller } = await createMidiHarness();
    const { session } = createScoreHarness();
    const metronome: Metronome = {
      prepareFromUserGesture: vi.fn(async () => true),
      scheduleTick: vi.fn(() => false),
      silence: vi.fn(),
      dispose: vi.fn(async () => undefined),
    };

    const workspace = render(
      <ScorePracticeWorkspace
        midiController={controller}
        session={session}
        metronome={metronome}
      />,
    );

    workspace.unmount();
    expect(metronome.dispose).not.toHaveBeenCalled();
  });

  it("switches Learning and Rhythm strategies without reloading the score and persists speed", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const { session } = createScoreHarness();
    const practicePreferences = new MemoryPracticePreferencesRepository({
      ...DEFAULT_PRACTICE_PREFERENCES,
    });
    render(
      <ScorePracticeWorkspace
        midiController={controller}
        session={session}
        practicePreferencesRepository={practicePreferences}
      />,
    );
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");
    const loadedDocument = session.getSnapshot().document;

    expect(screen.getByRole("radio", { name: /Aprendizaje/ })).toBeChecked();
    expect(screen.getByTestId("practice-status")).toBeInTheDocument();
    expect(screen.queryByTestId("rhythm-practice-status")).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /Ritmo/ }));
    await waitFor(() => {
      expect(screen.getByRole("radio", { name: /Ritmo/ })).toBeChecked();
      expect(screen.getByTestId("rhythm-practice-status")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("practice-status")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", {
        name: "Navegación por la partitura",
      }),
    ).not.toBeInTheDocument();
    expect(session.getSnapshot().document).toBe(loadedDocument);
    expect(session.getSnapshot().position?.eventIndex).toBe(0);

    await user.click(screen.getByRole("button", { name: "50%" }));
    await waitFor(async () => {
      await expect(practicePreferences.get()).resolves.toMatchObject({
        mode: "rhythm",
        speedPercent: 50,
      });
    });
    expect(screen.getByRole("slider", { name: "Velocidad de práctica" })).toHaveValue("50");

    await user.click(screen.getByRole("radio", { name: /Aprendizaje/ }));
    await waitFor(() => {
      expect(screen.getByTestId("practice-status")).toBeInTheDocument();
    });
    expect(session.getSnapshot().document).toBe(loadedDocument);
    await expect(practicePreferences.get()).resolves.toMatchObject({
      mode: "learning",
      speedPercent: 50,
    });
  });

  it("moves evaluation subscriptions when injected MIDI and score sources change", async () => {
    const user = userEvent.setup();
    const firstMidi = await createMidiHarness();
    const secondMidi = await createMidiHarness();
    const firstScore = createScoreHarness();
    const secondScore = createScoreHarness();
    const { rerender } = render(
      <ScorePracticeWorkspace
        midiController={firstMidi.controller}
        session={firstScore.session}
      />,
    );
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");

    rerender(
      <ScorePracticeWorkspace
        midiController={secondMidi.controller}
        session={secondScore.session}
      />,
    );
    await waitFor(() => {
      expect(screen.getByLabelText("Ejercicio MusicXML")).toHaveValue("");
    });
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");

    act(() => {
      firstMidi.access.emit(
        firstMidi.piano.id,
        [0x90, 60, 70],
        performance.now(),
      );
    });
    await new Promise((resolve) => globalThis.setTimeout(resolve, 25));
    expect(screen.getByTestId("practice-correct-attempts")).toHaveTextContent(
      "0",
    );
    expect(secondScore.session.getSnapshot().position?.eventIndex).toBe(0);

    act(() => {
      secondMidi.access.emit(
        secondMidi.piano.id,
        [0x90, 60, 70],
        performance.now(),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId("practice-correct-attempts")).toHaveTextContent(
        "1",
      );
    });
  });

  it("pauses evaluation without hiding physical MIDI and restarts the run in place", async () => {
    const user = userEvent.setup();
    const { access, controller, piano } = await createMidiHarness();
    const { session } = createScoreHarness();
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");

    await user.click(screen.getByRole("button", { name: "Pausar" }));
    expect(screen.getByTestId("practice-status")).toHaveAttribute(
      "data-practice-state",
      "paused",
    );
    act(() => {
      access.emit(piano.id, [0x90, 60, 88], performance.now());
    });
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-physical", "pressed");
    });
    expect(pianoKey(60)).toHaveAttribute("data-feedback", "none");
    expect(screen.getByTestId("practice-correct-attempts")).toHaveTextContent(
      "0",
    );
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);

    act(() => {
      access.emit(piano.id, [0x80, 60, 0], performance.now());
    });
    await user.click(screen.getByRole("button", { name: "Reanudar" }));
    act(() => {
      access.emit(piano.id, [0x90, 60, 93], performance.now());
    });
    await waitFor(() => {
      expect(screen.getByTestId("practice-correct-attempts")).toHaveTextContent(
        "1",
      );
      expect(pianoKey(60)).toHaveAttribute("data-feedback", "correct");
    });
    await waitFor(() => {
      expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([62]);
    });

    act(() => {
      access.emit(piano.id, [0x80, 60, 0], performance.now());
    });
    await showSettingsTab(user, "Práctica");
    await user.click(screen.getByRole("button", { name: "Reiniciar ejercicio" }));
    await waitFor(() => {
      expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([60]);
      expect(screen.getByTestId("practice-correct-attempts")).toHaveTextContent(
        "0",
      );
      expect(screen.getByTestId("practice-incorrect-attempts")).toHaveTextContent(
        "0",
      );
    });
    expect(controller.getSnapshot()).toMatchObject({
      status: "connected",
      selectedInput: { id: piano.id },
    });
  });

  it("keeps the selector operable and prevents a late A load from replacing B", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const first = deferred<string>();
    const second = deferred<string>();
    const { session } = createScoreHarness({
      loadBuiltIn: (definition) =>
        definition.id === "do-re-mi" ? first.promise : second.promise,
    });
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );
    await showSourceControls(user);
    const selector = screen.getByLabelText("Ejercicio MusicXML");

    await user.selectOptions(selector, "do-re-mi");
    await waitFor(() => {
      expect(selector).toHaveValue("do-re-mi");
      expect(selector).not.toBeDisabled();
      expect(session.getSnapshot().status).toBe("fetching");
    });

    await user.selectOptions(selector, "do-mi-sol");
    second.resolve(DO_MI_SOL_XML);
    await waitForBuiltInScore("Ejercicio de prueba — Do Mi Sol");
    first.resolve(DO_RE_MI_XML);
    await first.promise;

    expect(selector).toHaveValue("do-mi-sol");
    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: "do-mi-sol",
      expectedEvent: { midiNumbers: [60, 64, 67] },
    });
  });

  it("shows a terminal catalog error and retries a timed-out source in place", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const never = new Promise<string>(() => undefined);
    let attempts = 0;
    const { session } = createScoreHarness({
      sourceTimeoutMs: 10,
      loadBuiltIn: async () => {
        attempts += 1;
        return attempts === 1 ? never : DO_RE_MI_XML;
      },
    });
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );

    await showSourceControls(user);
    await user.selectOptions(
      screen.getByLabelText("Ejercicio MusicXML"),
      "do-re-mi",
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No pudimos preparar esta partitura.");
    expect(alert).not.toHaveTextContent(
      "La partitura anterior se mantiene sin cambios.",
    );
    expect(session.getSnapshot().status).toBe("error");

    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitForBuiltInScore("Ejercicio de prueba — Do Re Mi");
    expect(attempts).toBe(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps domain evaluation available while renderer recovery hides score navigation", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const rendererFailureXml = DO_RE_MI_XML.replace(
      "Ejercicio de prueba — Do Re Mi",
      "Renderer failure",
    );
    const { session } = createScoreHarness({
      defaultBuiltInXml: rendererFailureXml,
    });
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );

    await chooseBuiltIn(user, "do-re-mi", "Renderer failure");
    await waitFor(() => {
      expect(
        screen.queryByRole("navigation", {
          name: "Navegación por la partitura",
        }),
      ).not.toBeInTheDocument();
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });
    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      expectedEvent: { midiNumbers: [60] },
    });
  });

  it("treats C-E-G as one event and restores all expected keys after view changes", async () => {
    const user = userEvent.setup();
    const { access, controller, piano } = await createMidiHarness();
    const { session } = createScoreHarness();
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");

    await chooseBuiltIn(
      user,
      "do-mi-sol",
      "Ejercicio de prueba — Do Mi Sol",
    );

    expect(session.getSnapshot().visibleTimeline).toHaveLength(1);
    expect(session.getSnapshot().expectedEvent).toMatchObject({
      midiNumbers: [60, 64, 67],
    });
    await waitFor(() => {
      for (const note of [60, 64, 67]) {
        expect(pianoKey(note)).toHaveAttribute("data-expected", "true");
        expect(pianoKey(note)).toHaveAttribute("data-feedback", "none");
      }
    });
    expect(screen.getByTestId("expected-note-summary")).toHaveTextContent(
      "Esperadas: Do4, Mi4, Sol4.",
    );

    await showSettingsTab(user, "Vista");
    await user.selectOptions(screen.getByLabelText("Zoom del pentagrama"), "120");
    expect(screen.getByTestId("virtual-keyboard")).toBeInTheDocument();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([60, 64, 67]);

    await user.selectOptions(screen.getByLabelText("Zoom del pentagrama"), "100");
    await waitFor(() => {
      expect(screen.getByTestId("virtual-keyboard")).toBeInTheDocument();
      for (const note of [60, 64, 67]) {
        expect(pianoKey(note)).toHaveAttribute("data-expected", "true");
      }
    });

    act(() => {
      access.emit(piano.id, [0x90, 60, 80], performance.now());
      access.emit(piano.id, [0x90, 64, 82], performance.now());
    });
    await waitFor(() => {
      expect(screen.getByTestId("practice-feedback")).toHaveAttribute(
        "data-feedback",
        "partial",
      );
      expect(pianoKey(60)).toHaveAttribute("data-feedback", "correct");
      expect(pianoKey(64)).toHaveAttribute("data-feedback", "correct");
      expect(pianoKey(67)).toHaveAttribute("data-feedback", "none");
    });
    expect(screen.getByTestId("practice-feedback")).toHaveTextContent(
      /Do \(C4\) ✓.*Mi \(E4\) ✓.*falta Sol \(G4\)/,
    );

    act(() => {
      access.emit(piano.id, [0x90, 65, 70], performance.now());
    });
    await waitFor(() => {
      expect(pianoKey(65)).toHaveAttribute("data-feedback", "incorrect");
      expect(screen.getByTestId("practice-incorrect-attempts")).toHaveTextContent(
        "1",
      );
    });
    expect(pianoKey(60)).toHaveAttribute("data-feedback", "correct");
    expect(pianoKey(64)).toHaveAttribute("data-feedback", "correct");

    act(() => {
      access.emit(piano.id, [0x80, 65, 0], performance.now());
      access.emit(piano.id, [0x90, 67, 84], performance.now());
    });
    await waitFor(() => {
      for (const note of [60, 64, 67]) {
        expect(pianoKey(note)).toHaveAttribute("data-feedback", "correct");
      }
      expect(screen.getByTestId("practice-feedback")).toHaveAttribute(
        "data-feedback",
        "correct",
      );
    });
    // The final written rest requires physical key release, even after the
    // chord attack is complete. The former auto-completion skipped this rest.
    act(() => {
      for (const note of [60, 64, 67]) {
        access.emit(piano.id, [0x80, note, 0], performance.now());
      }
    });
    await waitFor(() => {
      expect(screen.getByTestId("practice-status")).toHaveAttribute(
        "data-practice-state",
        "completed",
      );
      expect(screen.getByTestId("practice-feedback")).toHaveTextContent(
        "Ejercicio completado",
      );
    },{timeout:6000});
  });

  it("filters both, right and left hands using parsed grand-staff metadata", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const { session } = createScoreHarness({
      defaultBuiltInXml: GRAND_STAFF_XML,
    });
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );

    await chooseBuiltIn(user, "do-re-mi", "Gran pentagrama — Manos separadas");
    expect(screen.getByRole("radio", { name: "Ambas" })).toBeChecked();
    expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([48, 72]);
    await waitFor(() => {
      expect(pianoKey(48)).toHaveAttribute("data-expected", "true");
      expect(pianoKey(72)).toHaveAttribute("data-expected", "true");
    });

    await user.click(screen.getByRole("radio", { name: "Derecha" }));
    await waitFor(() => {
      expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([72]);
      expect(pianoKey(48)).toHaveAttribute("data-expected", "false");
      expect(pianoKey(72)).toHaveAttribute("data-expected", "true");
    });
    expect(screen.getByTestId("mock-score-view")).toHaveAttribute(
      "data-hand",
      "right",
    );

    await user.click(screen.getByRole("radio", { name: "Izquierda" }));
    await waitFor(() => {
      expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([48]);
      expect(pianoKey(48)).toHaveAttribute("data-expected", "true");
      expect(pianoKey(72)).toHaveAttribute("data-expected", "false");
    });
    expect(screen.getByTestId("mock-score-view")).toHaveAttribute(
      "data-hand",
      "left",
    );

    await user.click(screen.getByRole("radio", { name: "Ambas" }));
    await waitFor(() => {
      expect(session.getSnapshot().expectedEvent?.midiNumbers).toEqual([48, 72]);
      expect(pianoKey(48)).toHaveAttribute("data-expected", "true");
      expect(pianoKey(72)).toHaveAttribute("data-expected", "true");
    });
  });

  it("persists zoom and keeps the keyboard visible even with a legacy score-only preference", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const preferences = new RecordingScorePreferencesRepository({
      ...DEFAULT_SCORE_PREFERENCES,
    });
    const first = createScoreHarness({ preferences });
    const firstRender = render(
      <ScorePracticeWorkspace midiController={controller} session={first.session} />,
    );
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");

    await showSettingsTab(user, "Vista");
    await user.selectOptions(screen.getByLabelText("Zoom del pentagrama"), "120");
    act(() => first.session.setViewMode("score"));
    await waitFor(() => {
      expect(screen.getByTestId("mock-score-view")).toHaveAttribute(
        "data-zoom",
        "120",
      );
      expect(preferences.saves.at(-1)).toMatchObject({
        zoom: 120,
        viewMode: "score",
      });
    });
    expect(screen.getByTestId("virtual-keyboard")).toBeInTheDocument();

    firstRender.unmount();
    const restored = createScoreHarness({ preferences });
    render(
      <ScorePracticeWorkspace
        midiController={controller}
        session={restored.session}
      />,
    );
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");

    await showSettingsTab(user, "Vista");
    expect(screen.getByLabelText("Zoom del pentagrama")).toHaveValue("120");
    expect(restored.session.getSnapshot().preferences.viewMode).toBe("score");
    expect(screen.getByTestId("virtual-keyboard")).toBeInTheDocument();
  });

  it("keeps the previous score and expected note after an invalid import", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const { session } = createScoreHarness();
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });
    const documentBeforeImport = session.getSnapshot().document;
    const eventBeforeImport = session.getSnapshot().expectedEvent;

    await user.upload(
      screen.getByLabelText("Archivo de partitura"),
      new File(["<score-partwise><broken>"], "rota.musicxml", {
        type: "application/vnd.recordare.musicxml+xml",
      }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No pudimos interpretar esta partitura MusicXML.");
    expect(alert).toHaveTextContent("La partitura anterior se mantiene sin cambios.");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Ejercicio de prueba — Do Re Mi",
    );
    expect(session.getSnapshot().document).toBe(documentBeforeImport);
    expect(session.getSnapshot().expectedEvent).toBe(eventBeforeImport);
    expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    expect(pianoKey(60)).toHaveAttribute("data-feedback", "none");
  });

  it("imports a valid MusicXML fixture without restarting the workspace", async () => {
    const user = userEvent.setup();
    const { controller } = await createMidiHarness();
    const { session } = createScoreHarness();
    render(
      <ScorePracticeWorkspace midiController={controller} session={session} />,
    );
    await chooseBuiltIn(user, "do-re-mi", "Ejercicio de prueba — Do Re Mi");

    await user.upload(
      screen.getByLabelText("Archivo de partitura"),
      new File([DO_MI_SOL_XML], "acorde.musicxml", {
        type: "application/vnd.recordare.musicxml+xml",
      }),
    );
    await waitForBuiltInScore("Ejercicio de prueba — Do Mi Sol");

    expect(session.getSnapshot()).toMatchObject({
      status: "ready",
      selectedBuiltInId: null,
      document: { sourceName: "acorde.musicxml" },
      expectedEvent: { midiNumbers: [60, 64, 67] },
    });
    expect(screen.getByLabelText("Ejercicio MusicXML")).toHaveValue("imported");
    await waitFor(() => {
      for (const note of [60, 64, 67]) {
        expect(pianoKey(note)).toHaveAttribute("data-expected", "true");
      }
    });
  });
});


it("does not mount or poll audio creation in the free web profile", async () => {
  const fetch=vi.spyOn(globalThis,"fetch").mockResolvedValue(Response.json({private:true,serverFeatures:{audio:false,omr:false}}));
  try {
    const {controller}=await createMidiHarness();
    const {session}=createScoreHarness();
    const {unmount}=render(<ScorePracticeWorkspace midiController={controller} session={session} area="create"/>);
    expect(await screen.findByRole("heading",{name:"Audio y PDF en tu equipo"})).toBeInTheDocument();
    expect(screen.getByLabelText("Archivo de partitura")).toHaveAttribute("accept",".musicxml,.xml,.mxl");
    expect(screen.queryByRole("region",{name:"Crear partitura desde audio"})).not.toBeInTheDocument();
    expect(fetch.mock.calls.map(call=>call[0])).toEqual(["/api/access/status"]);
    unmount();
  } finally {fetch.mockRestore();}
});
