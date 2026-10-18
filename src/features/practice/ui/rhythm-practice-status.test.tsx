import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DurationMeasurement } from "@/features/practice/domain/duration-tracker";
import type {
  RhythmAttackEvaluation,
  RhythmMissedEvaluation,
} from "@/features/practice/domain/rhythm-evaluation";
import {
  INITIAL_RHYTHM_PRACTICE_SNAPSHOT,
  type RhythmLiveFeedback,
  type RhythmPracticeController,
  type RhythmPracticeSnapshot,
} from "@/features/practice/application/rhythm-practice-controller";
import { RhythmPracticeStatus } from "./rhythm-practice-status";

function controllerHarness(
  overrides: Partial<RhythmPracticeSnapshot> = {},
) {
  const preferences = Object.freeze({
    ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT.preferences,
    ...overrides.preferences,
  });
  const counters = Object.freeze({
    ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT.counters,
    ...overrides.counters,
  });
  const snapshot = Object.freeze({
    ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT,
    ...overrides,
    preferences,
    counters,
  });
  const startExercise = vi.fn(async () => true);
  const restartExercise = vi.fn(async () => true);
  const pause = vi.fn();
  const resume = vi.fn();
  const stopExercise = vi.fn();
  const controller = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    getServerSnapshot: () => snapshot,
    startExercise,
    restartExercise,
    pause,
    resume,
    stopExercise,
  } as unknown as RhythmPracticeController;

  return {
    controller,
    startExercise,
    restartExercise,
    pause,
    resume,
    stopExercise,
  };
}

function renderStatus(overrides: Partial<RhythmPracticeSnapshot> = {}) {
  const harness = controllerHarness(overrides);
  render(<RhythmPracticeStatus controller={harness.controller} />);
  return harness;
}

const ATTACK: RhythmAttackEvaluation = Object.freeze({
  type: "attack",
  id: "attack-1",
  midiNumber: 60,
  channel: 0,
  velocity: 88,
  pitchResult: "correct",
  expectedEventId: "expected-1",
  scoreNoteId: "note-1",
  scoreNoteIds: Object.freeze(["note-1"]),
  expectedOnsetMs: 1_000,
  actualOnsetMs: 900,
  timingOffsetMs: -100,
  timingResult: "early",
  expectedDurationMs: 750,
  durationResult: null,
  chord: null,
});

const MISSED: RhythmMissedEvaluation = Object.freeze({
  type: "missed",
  id: "missed-1",
  expectedEventId: "expected-1",
  scoreNoteIds: Object.freeze(["note-1", "note-2"]),
  midiNumbers: Object.freeze([60, 64]),
  pitchResult: "missed",
  expectedOnsetMs: 1_000,
  actualOnsetMs: null,
  timingOffsetMs: null,
  timingResult: "missed",
  durationResult: null,
});

const SUSTAINED_DURATION: DurationMeasurement = Object.freeze({
  attackId: "attack-1",
  expectedEventId: "expected-1",
  scoreNoteId: "note-1",
  midiNumber: 60,
  channel: 0,
  startedAtMs: 0,
  keyReleasedAtMs: 100,
  soundingEndedAtMs: 800,
  physicalKeyDurationMs: 100,
  effectiveSoundingDurationMs: 800,
  expectedDurationMs: 750,
  durationResult: "ok",
  usedSustain: true,
  endReason: "sustain-release",
});

describe("RhythmPracticeStatus", () => {
  it("explains the disconnected idle state accessibly and disables start", () => {
    renderStatus({ status: "idle", midiConnected: false, canStart: false });

    expect(
      screen.getByRole("region", { name: "Modo: Ritmo" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Altura · momento · duración")).toBeInTheDocument();
    expect(screen.getByTestId("rhythm-phase")).toHaveTextContent("Preparado");
    const feedback = screen.getByTestId("rhythm-feedback");
    expect(feedback).toHaveAttribute("role", "status");
    expect(feedback).toHaveAttribute("aria-live", "polite");
    expect(feedback).toHaveAttribute("aria-atomic", "true");
    expect(feedback).toHaveTextContent(
      "Conecta y selecciona Digital Piano antes de iniciar Ritmo.",
    );
    expect(
      screen.getByRole("button", { name: /Iniciar ritmo/ }),
    ).toBeDisabled();
    expect(
      screen.getByLabelText("Puntuación separada de esta sesión"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("rhythm-note-score")).toHaveTextContent("—");
    expect(screen.getByTestId("rhythm-timing-score")).toHaveTextContent("—");
    expect(screen.getByTestId("rhythm-duration-score")).toHaveTextContent("—");
  });

  it("starts an available exercise from the Spanish transport", async () => {
    const user = userEvent.setup();
    const harness = renderStatus({
      status: "idle",
      midiConnected: true,
      canStart: true,
    });

    expect(
      screen.getByLabelText("Transporte de Ritmo"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Iniciar ritmo/ }));
    expect(harness.startExercise).toHaveBeenCalledOnce();
  });

  it("shows count-in and exposes pause, restart and stop while active", async () => {
    const user = userEvent.setup();
    const harness = renderStatus({
      status: "count-in",
      midiConnected: true,
      countInRemaining: 3,
    });

    expect(screen.getByTestId("rhythm-phase")).toHaveTextContent(
      "Cuenta de entrada · 3",
    );
    await user.click(screen.getByRole("button", { name: /Pausar/ }));
    await user.click(screen.getByRole("button", { name: /Reiniciar/ }));
    await user.click(screen.getByRole("button", { name: /Detener/ }));
    expect(harness.pause).toHaveBeenCalledOnce();
    expect(harness.restartExercise).toHaveBeenCalledOnce();
    expect(harness.stopExercise).toHaveBeenCalledOnce();
  });

  it("reports musical position and metronome state while running", () => {
    renderStatus({
      status: "running",
      midiConnected: true,
      originalBpm: 80,
      effectiveBpm: 60,
      displayMeasureNumber: "2",
      measureIndex: 1,
      beatInMeasure: 3.4,
      scoreBeat: 7.4,
      metronomeBeat: 3,
      metronomeAccent: true,
      metronomeTickCount: 11,
    });

    expect(screen.getByTestId("rhythm-phase")).toHaveTextContent(
      "Compás 2 · pulso 3",
    );
    const panel = screen.getByTestId("rhythm-practice-status");
    expect(panel).toHaveAttribute("data-transport-state", "running");
    expect(panel).toHaveAttribute("data-musical-beat", "7.400");
    expect(panel).toHaveAttribute("data-measure", "1");
    expect(panel).toHaveAttribute("data-metronome-beat", "3");
    expect(panel).toHaveAttribute("data-metronome-accent", "true");
    expect(panel).toHaveAttribute("data-metronome-tick-count", "11");
    const position = screen.getByLabelText("Posición del reloj musical");
    expect(position).toHaveTextContent("Original 80 BPM");
    expect(position).toHaveTextContent("Efectivo 60 BPM");
    expect(position).toHaveTextContent("Compás 2");
    expect(position).toHaveTextContent("Pulso 3");
  });

  it("announces when an enabled metronome could not initialize its audio", () => {
    renderStatus({
      status: "running",
      midiConnected: true,
      metronomeReady: false,
      preferences: {
        ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT.preferences,
        metronomeEnabled: true,
      },
    });

    const warning = screen.getByTestId("rhythm-metronome-warning");
    expect(warning).toHaveAttribute("role", "status");
    expect(warning).toHaveAttribute("aria-live", "polite");
    expect(warning).toHaveAttribute("aria-atomic", "true");
    expect(warning).toHaveTextContent(
      "El metrónomo no pudo iniciar el audio. La práctica continúa sin clic.",
    );
  });

  it("does not show an audio warning while the metronome is disabled", () => {
    renderStatus({
      status: "running",
      midiConnected: true,
      metronomeReady: false,
      preferences: {
        ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT.preferences,
        metronomeEnabled: false,
      },
    });

    expect(
      screen.queryByTestId("rhythm-metronome-warning"),
    ).not.toBeInTheDocument();
  });

  it("distinguishes an automatic pause and requires MIDI to resume", () => {
    const disconnected = renderStatus({
      status: "paused",
      midiConnected: false,
      autoPausedByDisconnect: true,
    });

    expect(screen.getByTestId("rhythm-phase")).toHaveTextContent(
      "Pausa automática · piano desconectado",
    );
    expect(
      screen.getByRole("button", { name: /Reanudar/ }),
    ).toBeDisabled();
    expect(disconnected.resume).not.toHaveBeenCalled();
  });

  it("resumes a manual pause when MIDI remains connected", async () => {
    const user = userEvent.setup();
    const connected = controllerHarness({
      status: "paused",
      midiConnected: true,
      autoPausedByDisconnect: false,
    });
    render(<RhythmPracticeStatus controller={connected.controller} />);

    expect(screen.getByTestId("rhythm-phase")).toHaveTextContent(
      "Práctica pausada",
    );
    await user.click(screen.getByRole("button", { name: /Reanudar/ }));
    expect(connected.resume).toHaveBeenCalledOnce();
  });

  it("renders separate session scores and a completion summary", async () => {
    const user = userEvent.setup();
    const harness = renderStatus({
      status: "completed",
      completed: true,
      counters: {
        ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT.counters,
        correctPitch: 3,
        expectedNotes: 4,
        noteAccuracy: 0.75,
        rhythmScore: 0.625,
        durationScore: 0.5,
        onTime: 2,
        early: 1,
        late: 1,
        missedNotes: 1,
        incorrectPitch: 2,
        extraNotes: 3,
        durationOk: 2,
      },
    });

    const metrics = screen.getByLabelText(
      "Puntuación separada de esta sesión",
    );
    expect(within(metrics).getByText("Notas")).toBeInTheDocument();
    expect(within(metrics).getByText("Ritmo")).toBeInTheDocument();
    expect(within(metrics).getByText("Duración")).toBeInTheDocument();
    expect(screen.getByTestId("rhythm-note-score")).toHaveTextContent(/75\s?%/);
    expect(screen.getByTestId("rhythm-timing-score")).toHaveTextContent(
      /62[,.]5\s?%/,
    );
    expect(screen.getByTestId("rhythm-duration-score")).toHaveTextContent(
      /50\s?%/,
    );
    expect(screen.getByTestId("rhythm-missed-notes")).toHaveTextContent("1");
    const finalSummary = screen.getByTestId("rhythm-session-summary");
    expect(finalSummary).toHaveTextContent(
      "Sesión terminada · 3 notas correctas de 4 · 2 duraciones correctas.",
    );
    const finalCounters = within(finalSummary).getByLabelText(
      "Contadores finales de la sesión",
    );
    expect(within(finalCounters).getByText("Correctas")).toBeInTheDocument();
    expect(within(finalCounters).getByText("Incorrectas")).toBeInTheDocument();
    expect(within(finalCounters).getByText("Omitidas")).toBeInTheDocument();
    expect(within(finalCounters).getByText("Extras")).toBeInTheDocument();
    expect(within(finalCounters).getByText("Anticipadas")).toBeInTheDocument();
    expect(within(finalCounters).getByText("Tardías")).toBeInTheDocument();
    expect(finalCounters).toHaveTextContent("Correctas3");
    expect(finalCounters).toHaveTextContent("Incorrectas2");
    expect(finalCounters).toHaveTextContent("Omitidas1");
    expect(finalCounters).toHaveTextContent("Extras3");
    expect(finalCounters).toHaveTextContent("Anticipadas1");
    expect(finalCounters).toHaveTextContent("Tardías1");

    await user.click(
      screen.getByRole("button", { name: /Practicar de nuevo/ }),
    );
    expect(harness.restartExercise).toHaveBeenCalledOnce();
  });

  it.each<{
    readonly name: string;
    readonly feedback: RhythmLiveFeedback;
    readonly expectedKind: string;
    readonly expectedText: RegExp;
  }>([
    {
      name: "early",
      feedback: { kind: "attack", result: ATTACK },
      expectedKind: "early",
      expectedText: /Do \(C4\) correcta, pero anticipada 100 ms/,
    },
    {
      name: "late",
      feedback: {
        kind: "attack",
        result: {
          ...ATTACK,
          actualOnsetMs: 1_180,
          timingOffsetMs: 180,
          timingResult: "late",
        },
      },
      expectedKind: "late",
      expectedText: /Do \(C4\) correcta, pero tarde 180 ms/,
    },
    {
      name: "on time",
      feedback: {
        kind: "attack",
        result: {
          ...ATTACK,
          actualOnsetMs: 1_020,
          timingOffsetMs: 20,
          timingResult: "onTime",
        },
      },
      expectedKind: "onTime",
      expectedText: /Do \(C4\) correcta y a tiempo/,
    },
    {
      name: "wrong pitch",
      feedback: {
        kind: "attack",
        result: {
          ...ATTACK,
          midiNumber: 62,
          pitchResult: "incorrect",
          scoreNoteId: null,
          scoreNoteIds: Object.freeze([]),
          timingOffsetMs: null,
          timingResult: null,
          expectedDurationMs: null,
        },
      },
      expectedKind: "incorrect",
      expectedText: /Tocaste Re \(D4\).*altura incorrecta.*se esperaba Do \(C4\)/,
    },
    {
      name: "wide chord",
      feedback: {
        kind: "attack",
        result: {
          ...ATTACK,
          chord: {
            expectedEventId: "expected-1",
            expectedNoteCount: 3,
            matchedNoteCount: 3,
            firstAttackMs: 1_000,
            lastAttackMs: 1_180,
            spreadMs: 180,
            toleranceMs: 120,
            result: "tooWide",
          },
        },
      },
      expectedKind: "chord-wide",
      expectedText: /Do \(C4\) correcta; acorde demasiado separado: 180 ms \(máximo 120 ms\)/,
    },
    {
      name: "missed chord",
      feedback: { kind: "missed", result: MISSED },
      expectedKind: "missed",
      expectedText: /Nota omitida: Do \(C4\) \+ Mi \(E4\).*El reloj continúa/,
    },
    {
      name: "sustain-aware duration",
      feedback: { kind: "duration", result: SUSTAINED_DURATION },
      expectedKind: "ok",
      expectedText: /Duración de Do \(C4\): correcta · 800 ms de 750 ms con sustain/,
    },
  ])("announces $name feedback without relying only on color", ({
    feedback,
    expectedKind,
    expectedText,
  }) => {
    renderStatus({
      status: "running",
      midiConnected: true,
      expectedMidiNumbers: Object.freeze([60]),
      lastFeedback: feedback,
    });

    const liveFeedback = screen.getByTestId("rhythm-feedback");
    expect(liveFeedback).toHaveAttribute("data-feedback", expectedKind);
    expect(liveFeedback).toHaveTextContent(expectedText);
  });
});
