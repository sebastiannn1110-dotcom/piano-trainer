import { describe, it, expect } from "vitest";
import { deriveNotation, toMusicXml, toMidi, suggestHands } from "./notation";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { buildExpectedTimeline, filterExpectedTimelineByHand } from "@/features/score/domain/expected-event";
import { buildRhythmTimeline } from "@/features/practice/domain/rhythm-timeline";
import type { DetectedNote } from "./types";

const note = (id: string, midi: number, start: number, end: number): DetectedNote => ({ id, midi, start, end, velocity: 90, sourceTrack: "mono" });
const convert = (notes: DetectedNote[], duration = 6) => {
  const n = deriveNotation(notes, duration, { bpm: 120 });
  const xml = toMusicXml("Piano & <prueba>", n);
  const score = parseMusicXml(xml, { sourceName: "audio.musicxml" });
  return { n, xml, score, timeline: buildExpectedTimeline(score) };
};
describe("audio notation through the existing MusicXML importer", () => {
  it("retains seconds, leading/internal rests, Spanish-compatible pitches and musical mapping", () => {
    const input = [note("a", 60, .5, 1), note("b", 62, 1.5, 2), note("c", 64, 2.5, 3)];
    const before = JSON.stringify(input);
    const { timeline, score } = convert(input, 4);
    expect(score.warnings).toEqual([]);
    expect(score.title).toBe("Piano & <prueba>");
    expect(timeline.map(e => e.onsetBeats)).toEqual([1, 3, 5]);
    expect(timeline.map(e => e.midiNumbers)).toEqual([[60], [62], [64]]);
    expect(score.measures.some(m => m.events.some(e => e.kind === "rest"))).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
  });
  it("groups a polyphonic attack without collapsing unequal chord durations", () => {
    const { timeline, score, n } = convert([note("a", 60, .5, 1), note("b", 64, .5, 1.5), note("c", 67, .5, 2)]);
    expect(score.warnings).toEqual([]);
    expect(timeline).toHaveLength(1);
    expect(timeline[0]?.notes.map(n => n.durationBeats)).toEqual([1, 2, 3]);
    expect(new Set(n.notes.map(note => note.voice)).size).toBe(3);
  });
  it("ties across bars without manufacturing another physical attack", () => {
    const { xml, timeline, score } = convert([note("a", 60, 1.5, 5.5)]);
    expect(xml).toContain('<tie type="start"/>');
    expect(score.warnings).toEqual([]);
    expect(timeline).toHaveLength(1);
    expect(timeline[0]?.durationBeats).toBe(8);
  });
  it("keeps repeated legitimate attacks and deduplicates simultaneous unison keys", () => {
    const { timeline } = convert([note("a", 60, 0, .5), note("b", 60, .5, 1), note("c", 60, .5, 1)]);
    expect(timeline).toHaveLength(2);
    expect(timeline[1]?.midiNumbers).toEqual([60]);
  });
  it("supports crossed hands independently of staff and changes expected notes after correction", () => {
    const { n } = convert([note("bass", 48, .5, 2), note("melody", 72, .5, 1)]);
    n.notes[0]!.hand = "right"; n.notes[0]!.handSource = "user";
    n.notes[1]!.hand = "left"; n.notes[1]!.handSource = "user";
    const score = parseMusicXml(toMusicXml("Cruce", n));
    const timeline = buildExpectedTimeline(score);
    expect(filterExpectedTimelineByHand(timeline, "right")[0]?.midiNumbers).toEqual([48]);
    expect(filterExpectedTimelineByHand(timeline, "left")[0]?.midiNumbers).toEqual([72]);
    expect(n.notes[0]?.staff).toBe(2);
    expect(n.notes[1]?.staff).toBe(1);
  });
  it("retains the full silent time of a hand in rhythm mode", () => {
    const { score, timeline } = convert([note("bass", 48, .5, 1), note("treble", 72, 4.5, 5)], 6);
    const right = filterExpectedTimelineByHand(timeline, "right");
    const rhythm = buildRhythmTimeline(score, right, { countIn: false });
    expect(right[0]?.onsetBeats).toBe(9);
    expect(rhythm.scoreDurationMs).toBe(6000);
  });
  it("uses editable hand suggestions for bass and simultaneous melody", () => {
    const hands = suggestHands([note("bass", 48, .5, 1), note("melody", 72, .5, 1), note("mid", 62, 1.5, 2)]);
    expect(hands.get("bass")).toBe("left"); expect(hands.get("melody")).toBe("right");
    expect(["right", "left"]).toContain(hands.get("mid"));
  });
  it("supports 3/4, pickup, accidentals and exclusion without destroying original notes", () => {
    const { n } = convert([note("a", 61, 0, .5), note("b", 63, .5, 1)]);
    n.beats = 3; n.pickupBeats = 1; n.notes[1]!.excluded = true;
    const score = parseMusicXml(toMusicXml("Anacrusa", n));
    expect(score.warnings).toEqual([]);
    expect(score.measures[0]?.durationBeats).toBe(1);
    expect(score.timeSignature?.beats).toBe(3);
    expect(buildExpectedTimeline(score).map(e => e.midiNumbers)).toEqual([[61]]);
    expect(n.notes).toHaveLength(2);
  });
  it("exports real SMF bytes and rejects empty or invalid notation", () => {
    const { n } = convert([note("a", 60, 0, 1)]);
    const midi = toMidi(n);
    expect(String.fromCharCode(...midi.slice(0, 4))).toBe("MThd");
    expect(midi.slice(-3)).toEqual([255, 47, 0]);
    expect(() => toMusicXml("empty", { ...n, notes: [] })).toThrow("notas activas");
    expect(() => toMusicXml("bad", { ...n, bpm: NaN })).toThrow();
  });
});
