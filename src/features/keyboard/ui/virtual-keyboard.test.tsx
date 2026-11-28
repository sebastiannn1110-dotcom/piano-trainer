import {noteColorPreferencesStore} from "@/features/note-colors/application/note-color-preferences";
import {DEFAULT_NOTE_COLOR_PREFERENCES} from "@/features/note-colors/domain/note-colors";
import {VirtualKeyboardStore} from "@/features/keyboard/application/virtual-keyboard-store";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  it("keeps the 88 keys mounted when focusing the song and receives notes outside its range", async () => {
    const { access, controller, piano } = await createConnectedHarness();
    render(<VirtualKeyboard controller={controller} songRange={[60, 67]} expectedMidiNumbers={[61]} expectedNoteLabels={{ 61: "Db4" }} />);
    await waitFor(() => expect(pianoKey(61)).toHaveAttribute("data-expected", "true"));
    const firstKey = pianoKey(21);
    const upperKey = pianoKey(108);
    fireEvent.change(screen.getByRole("combobox", { name: "Registro del teclado" }), { target: { value: "song" } });
    expect(document.querySelectorAll("[data-midi-note]")).toHaveLength(88);
    expect(pianoKey(21)).toBe(firstKey);
    expect(pianoKey(108)).toBe(upperKey);
    expect(screen.getByTestId("expected-note-summary")).toHaveTextContent("Re♭4");
    expect(pianoKey(61)).toHaveTextContent("Re♭4");
    act(() => { access.emit(piano.id, [0x90, 108, 90], performance.now()); });
    await waitFor(() => expect(upperKey).toHaveAttribute("data-physical", "pressed"));
  });

  it("preserves incorrect feedback after Note Off and displays sustain independently on a black key", async () => {
    const { access, controller, piano } = await createConnectedHarness();
    render(<VirtualKeyboard controller={controller} incorrectMidiNumbers={[61]} />);
    act(() => {
      access.emit(piano.id, [0xb0, 64, 127], performance.now());
      access.emit(piano.id, [0x90, 61, 90], performance.now());
      access.emit(piano.id, [0x80, 61, 0], performance.now());
    });
    await waitFor(() => {
      expect(pianoKey(61)).toHaveAttribute("data-feedback", "incorrect");
      expect(pianoKey(61)).toHaveAttribute("data-physical", "sustained");
    });
    expect(pianoKey(61)).toHaveTextContent("×S");
    act(() => { access.emit(piano.id, [0xb0, 64, 0], performance.now()); });
    await waitFor(() => expect(pianoKey(61)).toHaveAttribute("data-physical", "idle"));
    expect(pianoKey(61)).toHaveAttribute("data-feedback", "incorrect");
    expect(pianoKey(61)).toHaveAccessibleName(/Do sostenido.*incorrecta/);
  });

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
      "Esperadas: Do4.",
    );
    expect(screen.getByText("Esperada")).toBeInTheDocument();
    expect(screen.getByText("Correcta")).toBeInTheDocument();
    expect(screen.getByText("Incorrecta")).toBeInTheDocument();
    expect(screen.getByText(/Conecta tu piano en Ajustes/)).toBeInTheDocument();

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
      "Esperadas: Do4, Mi4, Sol4.",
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
      "Esperadas: Re4.",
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
        name: "Teclado virtual de 88 teclas, desde La0 hasta Do8",
      }),
    ).toBeInTheDocument();
    expect(pianoKey(62)).toHaveAttribute("role", "img");
    expect(pianoKey(62)).toHaveAccessibleName(/Re \(D4\).*incorrecta/i);
    expect(
      screen.getByRole("img", { name: /Re \(D4\).*incorrecta/i }),
    ).toBe(pianoKey(62));
    expect(screen.getByTestId("incorrect-note-summary")).toHaveTextContent(
      "Incorrectas: Re4.",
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
      "Correctas: Do4.",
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


describe("Keyboard note color layers",()=>{
 it("shows detected acoustic activity without claiming physical press or sustain and keeps an incorrect green Re explicit",async()=>{
  const controller=createDisconnectedController(),store=new VirtualKeyboardStore(controller);
  act(()=>noteColorPreferencesStore.setPreferences({...DEFAULT_NOTE_COLOR_PREFERENCES,enabled:true,mode:"activity"}));
  render(<VirtualKeyboard controller={controller} store={store}/>);
  act(()=>{store.setInputSource("microphone");store.setDetectedNotes([62]);store.setEvaluationFeedback([],[62]);});
  await waitFor(()=>expect(pianoKey(62)).toHaveAttribute("data-detected","true"));
  expect(pianoKey(62)).toHaveAttribute("data-note-color","#22C55E");expect(pianoKey(62)).toHaveAttribute("data-note-fill","true");
  expect(pianoKey(62)).toHaveAttribute("data-pressed","false");expect(pianoKey(62)).toHaveAttribute("data-sustained","false");expect(pianoKey(62)).toHaveTextContent("×");
  act(()=>store.setDetectedNotes([]));await waitFor(()=>expect(pianoKey(62)).toHaveAttribute("data-note-fill","false"));
  expect(pianoKey(62)).toHaveAttribute("data-feedback","incorrect");expect(pianoKey(62)).toHaveTextContent("×");
  act(()=>noteColorPreferencesStore.setPreferences(DEFAULT_NOTE_COLOR_PREFERENCES));
 });
});
