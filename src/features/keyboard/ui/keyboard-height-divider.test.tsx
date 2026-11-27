import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KeyboardHeightDivider } from "./keyboard-height-divider";

describe("keyboard height accessibility", () => {
  it("offers keyboard resizing and bounded minimum/maximum without dragging", () => {
    const change = vi.fn();
    render(<KeyboardHeightDivider value={140} onChange={change} min={80} max={220}/>);
    const separator = screen.getByRole("separator", { name: "Altura del teclado" });
    expect(separator).toHaveAttribute("aria-valuenow", "140");
    fireEvent.keyDown(separator, { key: "ArrowUp" });
    fireEvent.keyDown(separator, { key: "ArrowDown" });
    fireEvent.keyDown(separator, { key: "Home" });
    fireEvent.keyDown(separator, { key: "End" });
    expect(change.mock.calls.map(call => call[0])).toEqual([150, 130, 80, 220]);
    fireEvent.keyDown(separator, { key: "a" });
    expect(change).toHaveBeenCalledTimes(4);
  });
});
