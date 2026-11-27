import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { buildExpectedTimeline } from "@/features/score/domain/expected-event";
import { belongsToCascadeHand, cascadeHandRange, cascadePanelHands } from "./cascade-hand-layout";

const score = parseMusicXml(readFileSync(join(process.cwd(), "public/scores/grand-staff.musicxml"), "utf8"));
const timeline = buildExpectedTimeline(score);

describe("separate hand presentation", () => {
  it("uses assigned hands even when hands cross the entire keyboard", () => {
    const crossed = timeline.map(event => ({ ...event, notes: event.notes.map(note => ({ ...note, midiNumber: note.hand === "left" ? 108 : 21 })) }));
    expect(cascadeHandRange(crossed, "left")).toEqual([108, 108]);
    expect(cascadeHandRange(crossed, "right")).toEqual([21, 21]);
    expect(cascadePanelHands(crossed, "hands", "both")).toEqual(["left", "right"]);
  });
  it("does not leave an empty panel when a single hand is selected or written", () => {
    expect(cascadePanelHands(timeline, "hands", "left")).toEqual(["left"]);
    const rightOnly = timeline.map(event => ({ ...event, notes: event.notes.filter(note => note.hand === "right") }));
    expect(cascadePanelHands(rightOnly, "hands", "both")).toEqual(["right"]);
    expect(cascadePanelHands(timeline, "perspective", "both")).toEqual(["both"]);
  });
  it("never drops an unknown hand or duplicates the underlying timeline", () => {
    const original = JSON.stringify(timeline);
    expect(belongsToCascadeHand("unknown", "left")).toBe(true);
    expect(belongsToCascadeHand("unknown", "right")).toBe(true);
    cascadeHandRange(timeline, "left"); cascadeHandRange(timeline, "right");
    expect(JSON.stringify(timeline)).toBe(original);
  });
});
