import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryScorePreferencesRepository } from "@/features/score/application/score-preferences";
import { ScoreSession } from "@/features/score/application/score-session";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { ScoreFileDropzone } from "./score-file-dropzone";

const sessions: ScoreSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

function setup(omrEnabled = true) {
  const readFile = vi.fn().mockResolvedValue("invalid");
  const session = new ScoreSession({ preferences: new MemoryScorePreferencesRepository(), parse: (xml) => parseMusicXml(xml), readFile });
  sessions.push(session);
  render(<ScoreFileDropzone session={session} snapshot={session.getSnapshot()} omrEnabled={omrEnabled} />);
  return { session, readFile, box: screen.getByRole("button", { name: "Arrastrar o seleccionar una partitura" }) };
}

describe("score file dropzone", () => {
  it("accepts a dropped file without an extension filter", async () => {
    const { box, readFile } = setup();
    const file = new File(["%PDF-1.7"], "partitura.pdf");
    await act(async () => {
      fireEvent.drop(box, { dataTransfer: { files: [file], types: ["Files"] } });
    });
    expect(readFile).toHaveBeenCalledWith(file, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(screen.getByLabelText("Archivo de partitura")).not.toHaveAttribute("accept");
  });

  it("keeps the highlight while dragging across children and clears it on drop", () => {
    const { box } = setup();
    const dataTransfer = { files: [], types: ["Files"] };
    fireEvent.dragEnter(box, { dataTransfer });
    fireEvent.dragEnter(box.firstChild!, { dataTransfer });
    fireEvent.dragLeave(box.firstChild!, { dataTransfer });
    expect(box).toHaveAttribute("data-dragging", "true");
    fireEvent.drop(box, { dataTransfer });
    expect(box).toHaveAttribute("data-dragging", "false");
  });

  it("rejects multiple files without silently importing only the first", () => {
    const { box, readFile } = setup();
    fireEvent.drop(box, { dataTransfer: { files: [new File(["a"], "a.xml"), new File(["b"], "b.xml")], types: ["Files"] } });
    expect(screen.getByRole("alert")).toHaveTextContent("una sola partitura");
    expect(readFile).not.toHaveBeenCalled();
  });

  it("supports keyboard selection and importing the same file again", async () => {
    const { box, readFile } = setup();
    const user = userEvent.setup();
    const input = screen.getByLabelText("Archivo de partitura");
    const click = vi.spyOn(input, "click");
    box.focus();
    await user.keyboard("{Enter}");
    expect(click).toHaveBeenCalledOnce();
    const file = new File(["%PDF-1.7"], "partitura.pdf");
    await user.upload(input, file);
    await user.upload(input, file);
    expect(readFile).toHaveBeenCalledTimes(2);
  });

  it("prevents file drops outside the box from replacing the application", () => {
    setup();
    expect(fireEvent.drop(window, { dataTransfer: { types: ["Files"] } })).toBe(false);
    expect(fireEvent.drop(window, { dataTransfer: { types: ["text/plain"] } })).toBe(true);
  });
});


describe("web-only import", () => {
  it("rejects a PDF even if renamed MusicXML, without submitting it to the session", async () => {
    const { box, readFile } = setup(false);
    fireEvent.drop(box, { dataTransfer: { files: [new File(["%PDF-1.7"], "renamed.musicxml")], types: ["Files"] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Convierte PDF e imágenes en Piano Trainer local");
    expect(readFile).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Archivo de partitura")).toHaveAttribute("accept", ".musicxml,.xml,.mxl");
  });

  it.each([
    ["XML without extension", new File(["<score-partwise/>"], "partitura")],
    ["compressed MXL", new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "partitura.mxl")],
  ])("keeps %s imports in the browser", async (_label, file) => {
    const { box, readFile } = setup(false);
    fireEvent.drop(box, { dataTransfer: { files: [file], types: ["Files"] } });
    await waitFor(() => expect(readFile).toHaveBeenCalledWith(file, expect.objectContaining({ signal: expect.any(AbortSignal) })));
  });
});
