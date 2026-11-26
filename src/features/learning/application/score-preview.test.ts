import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { buildExpectedTimeline } from "@/features/score/domain/expected-event";
import { scoreToPreview } from "./score-preview";

function fixture(name: string) {
  return parseMusicXml(readFileSync(`public/scores/${name}`, "utf8"));
}

describe("output-only score preview adapter", () => {
  it("matches the written first attacks and explicitly assigned hands in the grand staff", () => {
    const score = fixture("grand-staff.musicxml");
    const preview = scoreToPreview(score);
    const expected = buildExpectedTimeline(score);
    expect(preview.notes.filter(note => note.onset === 0).map(note => note.midi).sort((a,b) => a-b)).toEqual(expected[0]?.midiNumbers);
    expect(preview.notes.find(note => note.midi === 48)?.hand).toBe("left");
    expect(preview.notes.find(note => note.midi === 72)?.hand).toBe("right");
    expect(preview.lengthBeats).toBe(8);
  });

  it("keeps anacrusis time rather than padding the melody to a full first measure", () => {
    const score = fixture("learning/learning-08-grace.musicxml");
    const preview = scoreToPreview(score);
    expect(preview.pickupBeats).toBe(1);
    const firstFullMeasure = score.measures[1]!;
    const first = firstFullMeasure.events.find(note => note.kind === "note")!;
    expect(preview.notes.find(note => note.id === first.id)?.onset).toBe(1 + first.onsetBeats);
    expect(preview.lengthBeats).toBe(score.measures.reduce((sum, measure) => sum + measure.durationBeats, 0));
  });

  it("does not synthesize rests or change source data", () => {
    const score = fixture("rests.musicxml");
    const original = JSON.stringify(score);
    const preview = scoreToPreview(score);
    expect(preview.notes).toHaveLength(2);
    expect(preview.notes.map(note => note.onset)).toEqual([1,4]);
    expect(JSON.stringify(score)).toBe(original);
  });

  it("joins a tie to its own voice instead of an adjacent untied unison in another voice", () => {
    const score = parseMusicXml(`<?xml version="1.0"?>
      <score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">
        <measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
          <note id="tie-start"><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><tie type="start"/><voice>1</voice><type>whole</type></note>
          <backup><duration>4</duration></backup>
          <note><rest/><duration>3</duration><voice>2</voice><type>half</type><dot/></note>
          <note id="untied-unison"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>2</voice><type>quarter</type></note>
        </measure>
        <measure number="2"><note id="tie-end"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><tie type="stop"/><voice>1</voice><type>quarter</type></note>
          <note><rest/><duration>3</duration><voice>1</voice><type>half</type><dot/></note>
        </measure>
      </part></score-partwise>`);
    const preview = scoreToPreview(score);
    expect(preview.notes).toHaveLength(2);
    expect(preview.notes.find(note => note.voice === "1")?.duration).toBe(5);
    expect(preview.notes.find(note => note.voice === "2")?.duration).toBe(1);
  });
});
