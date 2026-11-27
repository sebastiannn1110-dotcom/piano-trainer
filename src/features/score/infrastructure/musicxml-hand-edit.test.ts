import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildExpectedTimeline, filterExpectedTimelineByHand } from "@/features/score/domain";
import { parseMusicXml } from "./musicxml-parser";
import { editMusicXmlHands } from "./musicxml-hand-edit";

const xml = readFileSync("public/scores/grand-staff.musicxml", "utf8");
describe("explicit imported hand corrections", () => {
  it("changes hands without altering written pitch, voice, duration, ties, identifiers or the original", () => {
    const original = parseMusicXml(xml);
    const notes = original.measures.flatMap(measure => measure.events).filter(note => note.kind === "note");
    const changed = editMusicXmlHands(xml, original, {[notes[0]!.id]:"left", [notes[1]!.id]:"right"});
    const revised = parseMusicXml(changed);
    const revisedNotes = revised.measures.flatMap(measure => measure.events).filter(note => note.kind === "note");
    const stripVersion = (value: unknown, id: string) => JSON.parse(JSON.stringify(value).replaceAll(id, "score-version"));
    expect(stripVersion(revisedNotes.map(note => Object.fromEntries(Object.entries(note).filter(([key]) => key !== "assignedHand"))), revised.id)).toEqual(stripVersion(notes.map(note => Object.fromEntries(Object.entries(note).filter(([key]) => key !== "assignedHand"))), original.id));
    expect(revisedNotes[0]?.assignedHand).toBe("left");
    const timeline = buildExpectedTimeline(revised);
    expect(filterExpectedTimelineByHand(timeline, "left").flatMap(event => event.noteIds)).toContain(revisedNotes[0]!.id);
    expect(filterExpectedTimelineByHand(timeline, "right").flatMap(event => event.noteIds)).not.toContain(revisedNotes[0]!.id);
    expect(xml).not.toContain("piano-trainer:hand:");
    const restored = parseMusicXml(editMusicXmlHands(changed, revised, {[revisedNotes[0]!.id]:"auto"}));
    expect(restored.measures.flatMap(measure => measure.events).find(note => note.sourceRef.xmlId === notes[0]!.sourceRef.xmlId)).not.toHaveProperty("assignedHand");
  });
  it("rejects stale references and unsafe XML through the existing parser", () => {
    expect(() => editMusicXmlHands(xml, parseMusicXml(xml.replace("<step>C</step>", "<step>D</step>")), {})).toThrow();
    expect(() => editMusicXmlHands(xml, parseMusicXml(xml), {missing:"left"})).toThrow(/nota/);
    expect(() => editMusicXmlHands('<!DOCTYPE score-partwise [<!ENTITY secret SYSTEM "file:///etc/passwd">]><score-partwise/>', parseMusicXml(xml), {})).toThrow();
  });
});
