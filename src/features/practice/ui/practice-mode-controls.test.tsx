import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  INITIAL_PRACTICE_RUNTIME_SNAPSHOT,
  type PracticeRuntimeController,
  type PracticeRuntimeSnapshot,
} from "@/features/practice/application/practice-runtime-controller";
import {
  INITIAL_RHYTHM_PRACTICE_SNAPSHOT,
  type RhythmPracticeController,
  type RhythmPracticeSnapshot,
} from "@/features/practice/application/rhythm-practice-controller";
import { PracticeModeControls } from "./practice-mode-controls";

function runtimeHarness(
  overrides: Partial<PracticeRuntimeSnapshot> = {},
) {
  const preferences = Object.freeze({
    ...INITIAL_PRACTICE_RUNTIME_SNAPSHOT.preferences,
    ...overrides.preferences,
  });
  const snapshot = Object.freeze({
    ...INITIAL_PRACTICE_RUNTIME_SNAPSHOT,
    restoring: false,
    ...overrides,
    preferences,
  });
  const setMode = vi.fn();
  const setSpeedPercent = vi.fn();
  const setMetronomeEnabled = vi.fn(async () => undefined);
  const setMetronomeVolume = vi.fn();
  const setCountInEnabled = vi.fn();
  const setTimingPreset = vi.fn();
  const controller = {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    getServerSnapshot: () => snapshot,
    setMode,
    setSpeedPercent,
    setMetronomeEnabled,
    setMetronomeVolume,
    setCountInEnabled,
    setTimingPreset,
  } as unknown as PracticeRuntimeController;

  return {
    controller,
    setMode,
    setSpeedPercent,
    setMetronomeEnabled,
    setMetronomeVolume,
    setCountInEnabled,
    setTimingPreset,
  };
}

function rhythmController(
  overrides: Partial<RhythmPracticeSnapshot> = {},
): RhythmPracticeController {
  const snapshot = Object.freeze({
    ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT,
    ...overrides,
  });
  return {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    getServerSnapshot: () => snapshot,
  } as unknown as RhythmPracticeController;
}

function renderControls({
  mode = "rhythm",
  status = "idle",
  metronomeEnabled = true,
  durationPending = 0,
}: {
  readonly mode?: "learning" | "rhythm";
  readonly status?: RhythmPracticeSnapshot["status"];
  readonly metronomeEnabled?: boolean;
  readonly durationPending?: number;
} = {}) {
  const runtime = runtimeHarness({
    mode,
    preferences: {
      mode,
      speedPercent: 75,
      metronomeEnabled,
      metronomeVolume: 0.42,
      countInEnabled: true,
      timingPreset: "normal",
    },
  });
  const rhythm = rhythmController({
    status,
    originalBpm: 80,
    effectiveBpm: 60,
    counters: {
      ...INITIAL_RHYTHM_PRACTICE_SNAPSHOT.counters,
      durationPending,
    },
  });
  render(
    <PracticeModeControls
      runtime={runtime.controller}
      rhythm={rhythm}
    />,
  );
  return runtime;
}

describe("PracticeModeControls", () => {
  it("keeps Learning concise and offers both modes in Spanish", async () => {
    const user = userEvent.setup();
    const runtime = renderControls({ mode: "learning" });

    expect(
      screen.getByRole("region", { name: "Modo y ajustes de práctica" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Modo de práctica" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: /Aprendizaje/ }),
    ).toBeChecked();
    expect(screen.getByText("Espera sin penalizar el tiempo")).toBeInTheDocument();
    expect(
      screen.getByText("Evalúa nota, momento y duración"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("rhythm-settings")).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /Ritmo/ }));
    expect(runtime.setMode).toHaveBeenCalledWith("rhythm");
  });

  it("shows tempo, presets, bounded sliders, toggles and tolerance only in Rhythm", async () => {
    const user = userEvent.setup();
    const runtime = renderControls();
    const settings = screen.getByTestId("rhythm-settings");

    expect(screen.getByRole("radio", { name: /Ritmo/ })).toBeChecked();
    expect(within(settings).getByLabelText("Tempo de práctica")).toHaveTextContent(
      "Tempo original 80 BPM",
    );
    expect(within(settings).getByLabelText("Tempo de práctica")).toHaveTextContent(
      "Tempo efectivo 60 BPM",
    );

    const speed = within(settings).getByRole("slider", {
      name: "Velocidad de práctica",
    });
    expect(speed).toHaveAttribute("min", "25");
    expect(speed).toHaveAttribute("max", "150");
    expect(speed).toHaveAttribute("step", "1");
    expect(speed).toHaveValue("75");
    expect(
      within(settings).getByRole("button", { name: "75%" }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(within(settings).getByRole("button", { name: "25%" }));
    await user.click(within(settings).getByRole("button", { name: "100%" }));
    fireEvent.change(speed, { target: { value: "150" } });
    expect(runtime.setSpeedPercent).toHaveBeenNthCalledWith(1, 25);
    expect(runtime.setSpeedPercent).toHaveBeenNthCalledWith(2, 100);
    expect(runtime.setSpeedPercent).toHaveBeenNthCalledWith(3, 150);

    const metronome = within(settings).getByRole("checkbox", {
      name: "Metrónomo",
    });
    const countIn = within(settings).getByRole("checkbox", {
      name: /Cuenta de entrada/,
    });
    const volume = within(settings).getByRole("slider", {
      name: "Volumen del metrónomo",
    });
    const tolerance = within(settings).getByRole("combobox", {
      name: "Tolerancia rítmica",
    });

    expect(metronome).toBeChecked();
    expect(countIn).toBeChecked();
    expect(volume).toBeEnabled();
    expect(volume).toHaveValue("42");
    expect(tolerance).toHaveValue("normal");
    expect(within(tolerance).getByRole("option", { name: "Principiante · ±250 ms" })).toBeInTheDocument();
    expect(within(tolerance).getByRole("option", { name: "Normal · ±150 ms" })).toBeInTheDocument();
    expect(within(tolerance).getByRole("option", { name: "Estricto · ±80 ms" })).toBeInTheDocument();

    await user.click(metronome);
    await user.click(countIn);
    fireEvent.change(volume, { target: { value: "64" } });
    await user.selectOptions(tolerance, "strict");
    expect(runtime.setMetronomeEnabled).toHaveBeenCalledWith(false);
    expect(runtime.setCountInEnabled).toHaveBeenCalledWith(false);
    expect(runtime.setMetronomeVolume).toHaveBeenCalledWith(0.64);
    expect(runtime.setTimingPreset).toHaveBeenCalledWith("strict");
  });

  it("disables volume when the metronome is off", () => {
    renderControls({ metronomeEnabled: false });

    expect(
      screen.getByRole("slider", { name: "Volumen del metrónomo" }),
    ).toBeDisabled();
  });

  it.each(["count-in", "running"] as const)(
    "locks timeline-changing settings while transport is %s",
    (status) => {
      renderControls({ status });

      expect(
        screen.getByRole("slider", { name: "Velocidad de práctica" }),
      ).toBeDisabled();
      for (const speed of [25, 50, 75, 100]) {
        expect(
          screen.getByRole("button", { name: `${String(speed)}%` }),
        ).toBeDisabled();
      }
      expect(
        screen.getByRole("checkbox", { name: /Cuenta de entrada/ }),
      ).toBeDisabled();
      expect(
        screen.getByRole("combobox", { name: "Tolerancia rítmica" }),
      ).toBeDisabled();
      expect(
        screen.getByText(/Pausa o reinicia para cambiar velocidad/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("checkbox", { name: "Metrónomo" }),
      ).toBeEnabled();
      expect(
        screen.getByRole("slider", { name: "Volumen del metrónomo" }),
      ).toBeEnabled();
    },
  );

  it("unlocks timeline settings when the transport is paused", () => {
    renderControls({ status: "paused" });

    expect(
      screen.getByRole("slider", { name: "Velocidad de práctica" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("checkbox", { name: /Cuenta de entrada/ }),
    ).toBeEnabled();
    expect(
      screen.getByRole("combobox", { name: "Tolerancia rítmica" }),
    ).toBeEnabled();
    expect(
      screen.queryByText(/Pausa o reinicia para cambiar velocidad/),
    ).not.toBeInTheDocument();
  });

  it("keeps paused timeline settings locked until held or sustained notes end", () => {
    renderControls({ status: "paused", durationPending: 1 });

    expect(
      screen.getByRole("slider", { name: "Velocidad de práctica" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: /Cuenta de entrada/ }),
    ).toBeDisabled();
    expect(
      screen.getByRole("combobox", { name: "Tolerancia rítmica" }),
    ).toBeDisabled();
    expect(screen.getByText(/Suelta las teclas y el pedal/)).toBeVisible();
  });
});
