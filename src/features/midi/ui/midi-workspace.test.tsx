import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MemorySettingsRepository } from "@/core/storage/settings-repository";
import { MidiController } from "@/features/midi/application/midi-controller";
import {
  FakeMidiAccessHandle,
  FakeMidiGateway,
  FakeMidiInputHandle,
} from "@/features/midi/infrastructure";
import { MidiWorkspace } from "@/features/midi/ui/midi-workspace";

function createUiHarness(inputs: readonly FakeMidiInputHandle[] = []) {
  const access = new FakeMidiAccessHandle(inputs);
  const gateway = new FakeMidiGateway({ access });
  const controller = new MidiController(gateway, new MemorySettingsRepository());
  return { access, gateway, controller };
}

function createNux(id = "nux-ui"): FakeMidiInputHandle {
  return new FakeMidiInputHandle({
    id,
    name: "NUX NPK-10",
    manufacturer: "Cherub Technology",
  });
}

describe("MidiWorkspace", () => {
  it("connects the NUX and renders live note and sustain diagnostics", async () => {
    const user = userEvent.setup();
    const nux = createNux();
    const { access, controller } = createUiHarness([nux]);
    render(<MidiWorkspace controller={controller} />);

    expect(await screen.findByText("Conecta tu piano")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Permitir acceso MIDI" }));

    expect(await screen.findByText("Piano conectado")).toBeInTheDocument();
    expect(screen.getByText("NUX NPK-10 identificado")).toBeInTheDocument();

    act(() => {
      access.emit(nux.id, [0x90, 60, 87], performance.now());
    });

    await waitFor(() => {
      expect(screen.getByTestId("note-name")).toHaveTextContent("C4");
      expect(screen.getByTestId("midi-number")).toHaveTextContent("60");
      expect(screen.getByTestId("midi-velocity")).toHaveTextContent("87");
    });

    act(() => {
      access.emit(nux.id, [0xb0, 64, 127], performance.now());
    });
    await waitFor(() => {
      expect(screen.getByTestId("sustain-state")).toHaveTextContent("Presionado");
    });

    act(() => {
      access.emit(nux.id, [0xb0, 64, 0], performance.now());
    });
    await waitFor(() => {
      expect(screen.getByTestId("sustain-state")).toHaveTextContent("Liberado");
    });
  });

  it("lets the user choose when multiple non-NUX inputs are present", async () => {
    const user = userEvent.setup();
    const first = new FakeMidiInputHandle({ id: "first", name: "Keyboard A" });
    const second = new FakeMidiInputHandle({ id: "second", name: "Keyboard B" });
    const { controller } = createUiHarness([first, second]);
    render(<MidiWorkspace controller={controller} />);

    await user.click(await screen.findByRole("button", { name: "Permitir acceso MIDI" }));
    expect(await screen.findByText("Elige una entrada MIDI")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Entrada MIDI"), "second");

    expect(await screen.findByText("Piano conectado")).toBeInTheDocument();
    expect(controller.getSnapshot().activeInput?.id).toBe("second");
  });

  it("explains unsupported browsers and does not show a fake connect action", async () => {
    const gateway = new FakeMidiGateway({
      capability: {
        status: "unsupported",
        supported: false,
        secureContext: true,
      },
    });
    const controller = new MidiController(gateway, new MemorySettingsRepository());
    render(<MidiWorkspace controller={controller} />);

    expect(await screen.findByText("Web MIDI no está disponible")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Monitor de notas" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Permitir acceso MIDI" })).not.toBeInTheDocument();
  });

  it("offers a functional light and dark mode toggle", async () => {
    const user = userEvent.setup();
    const { controller } = createUiHarness();
    render(<MidiWorkspace controller={controller} />);
    const toggle = screen.getByRole("button", {
      name: "Activar modo oscuro",
    });

    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));
    await user.click(toggle);

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem("piano-trainer.theme")).toBe("dark");
    expect(toggle).toHaveAccessibleName("Activar modo claro");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps theme switching usable when browser storage is blocked", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    const user = userEvent.setup();
    const { controller } = createUiHarness();

    try {
      render(<MidiWorkspace controller={controller} />);
      const toggle = await screen.findByRole("button", { name: "Activar modo oscuro" });
      await user.click(toggle);

      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(toggle).toHaveAccessibleName("Activar modo claro");
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });
});
