import { describe, expect, it } from "vitest";
import { placeCascadeLabel, projectCascadePoint } from "./cascade-projection";
import { NPK10_PIANO_KEYS } from "@/features/keyboard/domain/piano-layout";

describe("perspective presentation", () => {
  it("meets every physical white and black key exactly at the strike line", () => {
    for (const width of [390, 768, 1304]) for (const key of NPK10_PIANO_KEYS) {
      const center = (key.leftPercent + key.widthPercent / 2) * width / 100;
      expect(projectCascadePoint(center, 300, 300, width / 2, .65)).toEqual({ x: center, y: 300, scale: 1 });
    }
  });
  it("keeps time order, caps depth and preserves the classic projection", () => {
    for (let y = 0; y < 300; y += 10) {
      expect(projectCascadePoint(20, y, 300, 200, 0)).toEqual({ x: 20, y, scale: 1 });
      expect(projectCascadePoint(20, y + 10, 300, 200, .65).y).toBeGreaterThan(projectCascadePoint(20, y, 300, 200, .65).y);
    }
    expect(projectCascadePoint(20, 0, 300, 200, 100)).toEqual(projectCascadePoint(20, 0, 300, 200, .65));
  });
  it("separates same-attack chord labels without shrinking their text", () => {
    const first = placeCascadeLabel(100, 200, 44, 390, 300, [])!;
    const second = placeCascadeLabel(110, 200, 44, 390, 300, [first])!;
    expect(first.width).toBe(44); expect(second.width).toBe(44);
    expect(Math.abs(first.y - second.y)).toBeGreaterThanOrEqual(19);
  });
});
