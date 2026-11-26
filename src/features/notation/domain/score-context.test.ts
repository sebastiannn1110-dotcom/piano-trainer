import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { scoreContext } from "./score-context";

describe("persistent musical reading context", () => {
  it("retains both clefs and current key/time across offscreen measures", () => {
    const score = parseMusicXml(readFileSync("public/scores/grand-staff.musicxml", "utf8"));
    const context = scoreContext(score, score.measures.length - 1, { names: "solfege", showOctave: false });
    expect(context.clefs).toContain("𝄞 Sol");
    expect(context.clefs).toContain("𝄢 Fa");
    expect(context.time).toBe("4/4");
    expect(context.measure).toBe(score.measures.at(-1)?.displayNumber);
  });

  it("uses actual attribute changes and the same naming preference", () => {
    const score = parseMusicXml(readFileSync("public/scores/grand-staff.musicxml", "utf8"));
    const changed = { ...score, measures: score.measures.map((measure, index) => ({
      ...measure, timeSignature: index === 1 ? { beats: 3, beatType: 4 } : null,
      keySignature: index === 1 ? { fifths: -2, mode: "major" } : null,
    })) };
    const context = scoreContext(changed, 1, { names: "letters", showOctave: false });
    expect(context.time).toBe("3/4");
    expect(context.key).toBe("B♭ E♭");
    expect(context.clefs).toContain("𝄞 G");
  });
});
