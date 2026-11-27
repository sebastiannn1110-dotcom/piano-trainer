import { readFileSync } from "node:fs";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTATION_PREFERENCES } from "@/features/notation/domain/notation-preferences";
import { parseMusicXml } from "../infrastructure/musicxml-parser";
import { ImportedHandEditor } from "./imported-hand-editor";

vi.mock("@/features/notation/application/notation-preferences", () => ({
  useNotationPreferences: () => DEFAULT_NOTATION_PREFERENCES,
}));

const score = parseMusicXml(readFileSync("public/scores/grand-staff.musicxml", "utf8"));

describe("saving imported hand assignments", () => {
  it("locks editing during an outstanding save so later selections cannot be discarded", async () => {
    const user = userEvent.setup();
    let resolve!: () => void;
    const pending = new Promise<void>(done => { resolve = done; });
    const onSave = vi.fn<(changes: Readonly<Record<string, "left" | "right" | "auto">>) => Promise<void>>(() => pending);
    const onEditing = vi.fn();
    render(<ImportedHandEditor score={score} onEditing={onEditing} onSave={onSave}/>);
    await user.click(screen.getByText("Corregir asignación de manos"));
    const note = screen.getAllByRole("combobox", {name:/Mano de/})[0]!;
    await user.selectOptions(note, "left");
    await user.click(screen.getByRole("button", {name:"Guardar asignación"}));
    for (const control of screen.getAllByRole("combobox")) expect(control).toBeDisabled();
    await user.selectOptions(note, "right");
    expect(note).toHaveValue("left");
    expect(onEditing).toHaveBeenCalledOnce();
    expect(onSave).toHaveBeenCalledOnce();
    expect(Object.values(onSave.mock.calls[0]![0])).toEqual(["left"]);
    await act(async () => { resolve(); await pending; });
    for (const control of screen.getAllByRole("combobox")) expect(control).toBeEnabled();
    expect(screen.getByRole("button", {name:"Guardar asignación"})).toBeDisabled();
  });

  it("retains unsaved assignments and unlocks the controls when saving fails", async () => {
    const user = userEvent.setup();
    let reject!: (reason: Error) => void;
    const pending = new Promise<void>((_, fail) => { reject = fail; });
    render(<ImportedHandEditor score={score} onEditing={vi.fn()} onSave={() => pending}/>);
    await user.click(screen.getByText("Corregir asignación de manos"));
    const note = screen.getAllByRole("combobox", {name:/Mano de/})[0]!;
    await user.selectOptions(note, "left");
    await user.click(screen.getByRole("button", {name:"Guardar asignación"}));
    await act(async () => { reject(new Error("No se pudo guardar")); await pending.catch(() => {}); });
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo guardar");
    expect(note).toHaveValue("left");
    for (const control of screen.getAllByRole("combobox")) expect(control).toBeEnabled();
    expect(screen.getByRole("button", {name:"Guardar asignación"})).toBeEnabled();
  });
});
