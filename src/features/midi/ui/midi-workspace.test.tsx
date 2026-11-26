import { act, render, screen, waitFor, within } from "@testing-library/react";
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

class DeferredOpenMidiInput extends FakeMidiInputHandle {
  private releaseOpen: (() => void) | null = null;
  private markOpenStarted: (() => void) | null = null;
  private readonly openGate = new Promise<void>((resolve) => {
    this.releaseOpen = resolve;
  });
  readonly openStarted = new Promise<void>((resolve) => {
    this.markOpenStarted = resolve;
  });

  override async open(): Promise<void> {
    this.beginOpenAttempt();
    this.markOpenStarted?.();
    await this.openGate;
    this.completeOpenAttempt();
  }

  finishOpen(): void {
    this.releaseOpen?.();
  }
}

function createUiHarness(
  inputs: readonly FakeMidiInputHandle[] = [],
  repository = new MemorySettingsRepository(),
) {
  const access = new FakeMidiAccessHandle(inputs);
  const gateway = new FakeMidiGateway({ access });
  const controller = new MidiController(gateway, repository);
  return { access, gateway, controller };
}

function createNux(id = "nux-ui"): FakeMidiInputHandle {
  return new FakeMidiInputHandle({
    id,
    name: "NUX NPK-10",
    manufacturer: "Cherub Technology",
  });
}

function createDigitalPiano(id = "dream-ui"): FakeMidiInputHandle {
  return new FakeMidiInputHandle({
    id,
    name: "Digital Piano",
    manufacturer: "DREAM S.A.S.",
  });
}

function getPianoKey(note: number): HTMLElement {
  const key = document.querySelector<HTMLElement>(`[data-midi-note="${note}"]`);
  if (key === null) {
    throw new Error(`Virtual piano key ${note} was not rendered`);
  }
  return key;
}

describe("MidiWorkspace", () => {
  it("shows opening until a connected closed Digital Piano is really open and listening", async () => {
    const user = userEvent.setup();
    const digitalPiano = new DeferredOpenMidiInput({
      id: "dream-deferred",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
      state: "connected",
      connection: "closed",
    });
    const repository = new MemorySettingsRepository(null, true);
    const { controller } = createUiHarness([digitalPiano], repository);
    render(<MidiWorkspace controller={controller} />);
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));

    await user.click(await screen.findByRole("button", { name: "Permitir acceso MIDI" }));
    expect(await screen.findByText("Digital Piano encontrado")).toBeInTheDocument();
    expect(screen.getByTestId("midi-port-connection")).toHaveTextContent("closed");
    expect(screen.getByTestId("midi-listener-state")).toHaveTextContent("inactivo");
    await user.selectOptions(screen.getByLabelText("Entrada MIDI"), digitalPiano.id);
    await digitalPiano.openStarted;

    expect(await screen.findByText("Abriendo entrada MIDI…")).toBeInTheDocument();
    expect(screen.getByLabelText("Entrada MIDI")).not.toBeDisabled();
    expect(within(screen.getByRole("region", {name:"Conexión"})).queryByText("Piano conectado")).not.toBeInTheDocument();
    expect(screen.queryByText("Escuchando")).not.toBeInTheDocument();
    expect(screen.getByText("En espera")).toBeInTheDocument();
    expect(screen.getByTestId("midi-device")).toHaveTextContent("Digital Piano");
    expect(screen.getByTestId("midi-manufacturer")).toHaveTextContent("DREAM S.A.S.");
    expect(screen.getByTestId("midi-physical-state")).toHaveTextContent("connected");
    expect(screen.getByTestId("midi-port-connection")).toHaveTextContent("closed");
    expect(screen.getByTestId("midi-listener-state")).toHaveTextContent("inactivo");

    act(() => digitalPiano.finishOpen());

    expect(await within(screen.getByRole("region", {name:"Conexión"})).findByText("Piano conectado")).toBeInTheDocument();
    expect(screen.getByText("Escuchando")).toBeInTheDocument();
    expect(screen.getByTestId("midi-physical-state")).toHaveTextContent("connected");
    expect(screen.getByTestId("midi-port-connection")).toHaveTextContent("open");
    expect(screen.getByTestId("midi-listener-state")).toHaveTextContent("activo");
    expect(screen.getByTestId("midi-event-count")).toHaveTextContent("0");
  });

  it("never presents listening when open resolves but the physical port remains closed", async () => {
    const user = userEvent.setup();
    const closedInput = new FakeMidiInputHandle({
      id: "dream-still-closed",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
      state: "connected",
      connection: "closed",
      openResultConnection: "closed",
    });
    const { controller } = createUiHarness([closedInput]);
    render(<MidiWorkspace controller={controller} />);
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));

    await user.click(await screen.findByRole("button", { name: "Permitir acceso MIDI" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(within(screen.getByRole("region", {name:"Conexión"})).queryByText("Piano conectado")).not.toBeInTheDocument();
    expect(screen.queryByText("Escuchando")).not.toBeInTheDocument();
    expect(screen.getByText("En espera")).toBeInTheDocument();
    expect(screen.getByTestId("midi-physical-state")).toHaveTextContent("connected");
    expect(screen.getByTestId("midi-port-connection")).toHaveTextContent("closed");
    expect(screen.getByTestId("midi-listener-state")).toHaveTextContent("inactivo");
  });

  it("shows a technical open error and retries the selected input explicitly", async () => {
    const user = userEvent.setup();
    const retryableInput = new FakeMidiInputHandle({
      id: "dream-retry",
      name: "Digital Piano",
      manufacturer: "DREAM S.A.S.",
      state: "connected",
      connection: "closed",
      openError: new DOMException("Port busy during the test", "InvalidAccessError"),
    });
    const { controller } = createUiHarness([retryableInput]);
    render(<MidiWorkspace controller={controller} />);
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));

    await user.click(await screen.findByRole("button", { name: "Permitir acceso MIDI" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("MIDI_INPUT_OPEN_FAILED");
    expect(alert).toHaveTextContent("Detalle técnico");
    expect(within(screen.getByRole("region", {name:"Conexión"})).queryByText("Piano conectado")).not.toBeInTheDocument();
    expect(screen.queryByText("Escuchando")).not.toBeInTheDocument();
    expect(screen.getByTestId("midi-listener-state")).toHaveTextContent("inactivo");

    retryableInput.setOpenError();
    await user.click(screen.getByRole("button", { name: "Reintentar apertura" }));

    expect(await within(screen.getByRole("region", {name:"Conexión"})).findByText("Piano conectado")).toBeInTheDocument();
    expect(screen.getByText("Escuchando")).toBeInTheDocument();
    expect(screen.getByTestId("midi-port-connection")).toHaveTextContent("open");
    expect(screen.getByTestId("midi-listener-state")).toHaveTextContent("activo");
    expect(retryableInput.openCount).toBe(2);
  });

  it("connects the NUX and renders live note and sustain diagnostics", async () => {
    const user = userEvent.setup();
    const nux = createNux();
    const { access, controller } = createUiHarness([nux]);
    render(<MidiWorkspace controller={controller} />);
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));

    expect(await screen.findByText("Conecta tu piano")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Permitir acceso MIDI" }));

    expect(await within(screen.getByRole("region", {name:"Conexión"})).findByText("Piano conectado")).toBeInTheDocument();
    expect(screen.getByText("NUX NPK-10 identificado")).toBeInTheDocument();

    act(() => {
      access.emit(nux.id, [0x90, 60, 87], performance.now());
    });

    await waitFor(() => {
      expect(screen.getByTestId("note-name")).toHaveTextContent("C4");
      expect(screen.getByTestId("midi-number")).toHaveTextContent("60");
      expect(screen.getByTestId("midi-velocity")).toHaveTextContent("87");
      expect(screen.getByTestId("midi-event-count")).toHaveTextContent("1");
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
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));

    await user.click(await screen.findByRole("button", { name: "Permitir acceso MIDI" }));
    expect(await screen.findByText("Elige una entrada MIDI")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Entrada MIDI"), "second");

    expect(await within(screen.getByRole("region", {name:"Conexión"})).findByText("Piano conectado")).toBeInTheDocument();
    expect(controller.getSnapshot().activeInput?.id).toBe("second");
  });

  it("reflects chords, velocity-zero release, sustain, the full range and reconnection", async () => {
    const user = userEvent.setup();
    const digitalPiano = createDigitalPiano();
    const { access, controller } = createUiHarness([digitalPiano]);
    render(<MidiWorkspace controller={controller} />);
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));

    await user.click(await screen.findByRole("button", { name: "Permitir acceso MIDI" }));
    expect(await within(screen.getByRole("region", {name:"Conexión"})).findByText("Piano conectado")).toBeInTheDocument();
    expect(screen.getByTestId("virtual-keyboard").querySelectorAll("[data-midi-note]")).toHaveLength(
      88,
    );
    expect(getPianoKey(60)).toHaveTextContent("Do4");
    expect(getPianoKey(61)).not.toHaveTextContent("C#4");
    expect(screen.getByText(/Digital Piano también es una entrada válida/)).toBeInTheDocument();

    act(() => {
      access.emit(digitalPiano.id, [0x90, 60, 96], performance.now());
    });
    await waitFor(() => expect(getPianoKey(60)).toHaveAttribute("data-physical", "pressed"));

    act(() => {
      access.emit(digitalPiano.id, [0x80, 60, 32], performance.now());
      access.emit(digitalPiano.id, [0x90, 60, 82], performance.now());
      access.emit(digitalPiano.id, [0x90, 64, 84], performance.now());
      access.emit(digitalPiano.id, [0x90, 67, 86], performance.now());
    });
    await waitFor(() => {
      for (const note of [60, 64, 67]) {
        expect(getPianoKey(note)).toHaveAttribute("data-physical", "pressed");
      }
    });

    act(() => {
      access.emit(digitalPiano.id, [0xb0, 64, 127], performance.now());
      access.emit(digitalPiano.id, [0x80, 60, 0], performance.now());
      access.emit(digitalPiano.id, [0x80, 64, 0], performance.now());
      access.emit(digitalPiano.id, [0x90, 67, 0], performance.now());
    });
    await waitFor(() => {
      for (const note of [60, 64, 67]) {
        expect(getPianoKey(note)).toHaveAttribute("data-physical", "sustained");
      }
    });
    expect(screen.getByText("Sostenidas:").parentElement).toHaveTextContent("Do4, Mi4, Sol4");

    act(() => {
      access.emit(digitalPiano.id, [0xb0, 64, 0], performance.now());
      access.emit(digitalPiano.id, [0x90, 21, 70], performance.now());
      access.emit(digitalPiano.id, [0x90, 108, 71], performance.now());
    });
    await waitFor(() => {
      expect(getPianoKey(60)).toHaveAttribute("data-physical", "idle");
      expect(getPianoKey(21)).toHaveAttribute("data-physical", "pressed");
      expect(getPianoKey(108)).toHaveAttribute("data-physical", "pressed");
    });

    act(() => {
      access.emit(digitalPiano.id, [0x90, 21, 0], performance.now());
      access.emit(digitalPiano.id, [0x90, 108, 0], performance.now());
      for (let index = 0; index < 24; index += 1) {
        access.emit(digitalPiano.id, [0x90, 62, 75], performance.now());
        access.emit(digitalPiano.id, [0x90, 62, 0], performance.now());
      }
      access.emit(digitalPiano.id, [0x90, 62, 91], performance.now());
    });
    await waitFor(() => expect(getPianoKey(62)).toHaveAttribute("data-physical", "pressed"));

    act(() => {
      access.disconnectInput(digitalPiano.id);
    });
    expect(await screen.findByText("Piano desconectado")).toBeInTheDocument();
    await waitFor(() => expect(getPianoKey(62)).toHaveAttribute("data-physical", "idle"));

    act(() => {
      access.connectInput(digitalPiano);
    });
    expect(await within(screen.getByRole("region", {name:"Conexión"})).findByText("Piano conectado")).toBeInTheDocument();
    act(() => {
      access.emit(digitalPiano.id, [0x90, 60, 99], performance.now());
    });
    await waitFor(() => expect(getPianoKey(60)).toHaveAttribute("data-physical", "pressed"));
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
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));

    expect(await screen.findByText("Web MIDI no está disponible")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Monitor de notas" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Permitir acceso MIDI" })).not.toBeInTheDocument();
  });

  it("offers a functional light and dark mode toggle", async () => {
    const user = userEvent.setup();
    const { controller } = createUiHarness();
    render(<MidiWorkspace controller={controller} />);
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));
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
    await userEvent.click(screen.getByRole("button", {name:"Ajustes"}));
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
