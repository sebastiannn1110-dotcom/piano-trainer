import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemorySettingsRepository } from "@/core/storage/settings-repository";
import { MidiController } from "@/features/midi/application/midi-controller";
import {
  FakeMidiAccessHandle,
  FakeMidiGateway,
  FakeMidiInputHandle,
} from "@/features/midi/infrastructure";
import { VirtualKeyboard } from "./virtual-keyboard";

function pianoKey(noteNumber: number): HTMLElement {
  const key = document.querySelector<HTMLElement>(
    `[data-midi-note="${noteNumber}"]`,
  );
  if (key === null) {
    throw new Error(`Virtual piano key ${noteNumber} was not rendered`);
  }
  return key;
}

function createDisconnectedController(): MidiController {
  return new MidiController(
    new FakeMidiGateway(),
    new MemorySettingsRepository(),
  );
}

async function createConnectedHarness() {
  const piano = new FakeMidiInputHandle({
    id: "expected-ui-piano",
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
  return { access, controller, piano };
}

describe("VirtualKeyboard expected notes", () => {
  it("shows expected C4 and chords accessibly without requiring a MIDI connection", async () => {
    const controller = createDisconnectedController();
    const { rerender } = render(
      <VirtualKeyboard controller={controller} expectedMidiNumbers={[60]} />,
    );

    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });
    expect(pianoKey(60)).toHaveAttribute("data-feedback", "none");
    expect(screen.getByTestId("expected-note-summary")).toHaveTextContent(
      "Esperadas: C4.",
    );
    expect(screen.getByText("Esperada")).toBeInTheDocument();
    expect(screen.getByText("Correcta")).toBeInTheDocument();
    expect(screen.getByText("Incorrecta")).toBeInTheDocument();
    expect(screen.getByText(/Conecta y selecciona una entrada MIDI/)).toBeInTheDocument();

    rerender(
      <VirtualKeyboard
        controller={controller}
        expectedMidiNumbers={[67, 60, 64, 60, 20, 109]}
      />,
    );

    await waitFor(() => {
      for (const note of [60, 64, 67]) {
        expect(pianoKey(note)).toHaveAttribute("data-expected", "true");
        expect(pianoKey(note)).toHaveAttribute("data-feedback", "none");
      }
    });
    expect(screen.getByTestId("expected-note-summary")).toHaveTextContent(
      "Esperadas: C4, E4, G4.",
    );

    rerender(
      <VirtualKeyboard controller={controller} expectedMidiNumbers={[62]} />,
    );
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "false");
      expect(pianoKey(64)).toHaveAttribute("data-expected", "false");
      expect(pianoKey(67)).toHaveAttribute("data-expected", "false");
      expect(pianoKey(62)).toHaveAttribute("data-expected", "true");
    });
    expect(screen.getByTestId("expected-note-summary")).toHaveTextContent(
      "Esperadas: D4.",
    );

    rerender(<VirtualKeyboard controller={controller} expectedMidiNumbers={[]} />);
    await waitFor(() => {
      expect(pianoKey(62)).toHaveAttribute("data-expected", "false");
    });
    expect(screen.queryByTestId("expected-note-summary")).not.toBeInTheDocument();
  });

  it("combines correct and incorrect feedback with the expected layer and accessible text", async () => {
    const controller = createDisconnectedController();
    const { rerender } = render(
      <VirtualKeyboard
        controller={controller}
        expectedMidiNumbers={[60]}
        correctMidiNumbers={[]}
        incorrectMidiNumbers={[62]}
      />,
    );

    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
      expect(pianoKey(62)).toHaveAttribute("data-feedback", "incorrect");
    });
    expect(
      screen.getByRole("group", {
        name: "Teclado virtual de 88 teclas, desde A0 hasta C8",
      }),
    ).toBeInTheDocument();
    expect(pianoKey(62)).toHaveAttribute("role", "img");
    expect(pianoKey(62)).toHaveAccessibleName(/Re \(D4\).*incorrecta/i);
    expect(
      screen.getByRole("img", { name: /Re \(D4\).*incorrecta/i }),
    ).toBe(pianoKey(62));
    expect(screen.getByTestId("incorrect-note-summary")).toHaveTextContent(
      "Incorrectas: D4.",
    );

    rerender(
      <VirtualKeyboard
        controller={controller}
        expectedMidiNumbers={[60]}
        correctMidiNumbers={[60]}
        incorrectMidiNumbers={[]}
      />,
    );
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
      expect(pianoKey(60)).toHaveAttribute("data-feedback", "correct");
      expect(pianoKey(62)).toHaveAttribute("data-feedback", "none");
    });
    expect(screen.getByTestId("correct-note-summary")).toHaveTextContent(
      "Correctas: C4.",
    );
  });

  it("keeps physical notes intact while the stable expected prop changes", async () => {
    const { access, controller, piano } = await createConnectedHarness();
    const { rerender } = render(
      <VirtualKeyboard controller={controller} expectedMidiNumbers={[60]} />,
    );

    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });
    act(() => {
      access.emit(piano.id, [0x90, 60, 88], performance.now());
    });
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-physical", "pressed");
      expect(pianoKey(60)).toHaveAttribute("data-expected", "true");
    });

    rerender(
      <VirtualKeyboard controller={controller} expectedMidiNumbers={[62]} />,
    );
    await waitFor(() => {
      expect(pianoKey(60)).toHaveAttribute("data-physical", "pressed");
      expect(pianoKey(60)).toHaveAttribute("data-expected", "false");
      expect(pianoKey(62)).toHaveAttribute("data-physical", "idle");
      expect(pianoKey(62)).toHaveAttribute("data-expected", "true");
    });
    expect(pianoKey(60)).toHaveAttribute("data-feedback", "none");
    expect(pianoKey(62)).toHaveAttribute("data-feedback", "none");
  });
});
