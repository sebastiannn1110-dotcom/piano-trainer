import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildExpectedTimeline, type ScoreNote } from "@/features/score/domain";
import { MAX_MUSICXML_FILE_SIZE_BYTES } from "./musicxml-file-validator";
import {
  MusicXmlParseError,
  hashMusicXmlSource,
  parseMusicXml,
} from "./musicxml-parser";

function fixture(name: string): string {
  return readFileSync(join(process.cwd(), "public", "scores", name), "utf8");
}

function notes(name: string): readonly ScoreNote[] {
  return parseMusicXml(fixture(name)).measures.flatMap((measure) =>
    measure.events.filter((event): event is ScoreNote => event.kind === "note"),
  );
}

describe("MusicXML parser", () => {
  it("imports metadata, measures, tempo and the C4-D4-E4-F4-G4 scale", () => {
    const score = parseMusicXml(fixture("do-re-mi.musicxml"), {
      sourceName: "do-re-mi.musicxml",
    });

    expect(score.title).toBe("Ejercicio de prueba — Do Re Mi");
    expect(score.composer).toBe("Piano Trainer");
    expect(score.tempo).toEqual({ bpm: 80, source: "sound" });
    expect(score.timeSignature).toEqual({ beats: 4, beatType: 4 });
    expect(score.keySignature).toEqual({ fifths: 0, mode: "major" });
    expect(score.measures.map((measure) => [measure.index, measure.displayNumber])).toEqual([
      [0, "1"],
      [1, "2"],
    ]);
    expect(
      score.measures.flatMap((measure) =>
        measure.events.flatMap((event) =>
          event.kind === "note" ? [event.midiNumber] : [],
        ),
      ),
    ).toEqual([60, 62, 64, 65, 67]);
    expect(score.warnings).toEqual([]);
  });

  it("creates deterministic score, measure and note IDs", () => {
    const xml = fixture("do-re-mi.musicxml");
    const first = parseMusicXml(xml);
    const second = parseMusicXml(xml.replaceAll("\r\n", "\n"));

    expect(first.id).toBe(second.id);
    expect(first.source.contentHash).toBe(hashMusicXmlSource(xml));
    expect(first.measures.map((measure) => measure.id)).toEqual(
      second.measures.map((measure) => measure.id),
    );
    expect(
      first.measures.flatMap((measure) => measure.events.map((event) => event.id)),
    ).toEqual(
      second.measures.flatMap((measure) => measure.events.map((event) => event.id)),
    );
  });

  it("strips the standard external MusicXML DOCTYPE without resolving it", () => {
    const xml = fixture("do-re-mi.musicxml");
    const withDoctype = xml.replace(
      /<\?xml[^>]*>/,
      `$&\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">`,
    );

    const exported = parseMusicXml(withDoctype);

    expect(parseMusicXml(withDoctype).id).toBe(exported.id);
    expect(exported.measures).toHaveLength(2);
    expect(buildExpectedTimeline(exported).map((event) => event.midiNumbers)).toEqual([
      [60],
      [62],
      [64],
      [65],
      [67],
    ]);
  });

  it("imports an explicit chord with one stable membership ID", () => {
    const chordNotes = notes("do-mi-sol.musicxml");

    expect(chordNotes.map((note) => note.midiNumber)).toEqual([60, 64, 67]);
    expect(chordNotes.map((note) => note.onsetBeats)).toEqual([0, 0, 0]);
    expect(new Set(chordNotes.map((note) => note.chordId)).size).toBe(1);
    expect(chordNotes.map((note) => note.chordIndex)).toEqual([0, 1, 2]);
  });

  it("imports a grand staff with G/F clefs and correctable inferred hands", () => {
    const score = parseMusicXml(fixture("grand-staff.musicxml"));

    expect(score.staves).toHaveLength(2);
    expect(score.staves.map((staff) => staff.initialClef?.sign)).toEqual(["G", "F"]);
    expect(score.staves.map((staff) => staff.hand)).toEqual([
      { value: "right", source: "inferred-order" },
      { value: "left", source: "inferred-order" },
    ]);
    expect(score.measures[0]?.events.map((event) => [event.staff, event.voice])).toEqual([
      [1, "1"],
      [2, "2"],
      [1, "1"],
      [2, "2"],
    ]);
  });

  it("imports rests and keeps their duration in the measure", () => {
    const score = parseMusicXml(fixture("rests.musicxml"));
    const firstMeasure = score.measures[0];

    expect(firstMeasure?.events.map((event) => event.kind)).toEqual([
      "rest",
      "note",
      "rest",
    ]);
    expect(firstMeasure?.events.map((event) => event.onsetBeats)).toEqual([0, 1, 2]);
    expect(firstMeasure?.durationBeats).toBe(4);
  });

  it("preserves C sharp and D flat spelling while mapping both to MIDI 61", () => {
    const accidentalNotes = notes("accidentals.musicxml");

    expect(accidentalNotes.map((note) => note.midiNumber)).toEqual([61, 61]);
    expect(accidentalNotes.map((note) => note.displayName)).toEqual(["C#4", "Db4"]);
    expect(accidentalNotes.map((note) => note.accidental)).toEqual(["sharp", "flat"]);
  });

  it("uses backup to import simultaneous voices in temporal order", () => {
    const score = parseMusicXml(fixture("voices.musicxml"));
    const timeline = buildExpectedTimeline(score);

    expect(timeline.map((event) => event.onsetBeats)).toEqual([0, 1, 2, 3]);
    expect(timeline.map((event) => event.midiNumbers)).toEqual([
      [67, 72],
      [69],
      [71, 76],
      [72],
    ]);
  });

  it("uses forward, 6/8 metric beats and dotted metronome tempo", () => {
    const score = parseMusicXml(`
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1"><measure number="1">
          <attributes><divisions>2</divisions><time><beats>6</beats><beat-type>8</beat-type></time></attributes>
          <direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>60</per-minute></metronome></direction-type></direction>
          <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice></note>
          <forward><duration>1</duration></forward>
          <note><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice></note>
        </measure></part>
      </score-partwise>
    `);
    const parsedNotes = score.measures[0]?.events.filter(
      (event): event is ScoreNote => event.kind === "note",
    );

    expect(score.timeSignature).toEqual({ beats: 6, beatType: 8 });
    expect(score.tempo).toEqual({ bpm: 90, source: "metronome" });
    expect(parsedNotes?.map((note) => note.onsetBeats)).toEqual([0, 1]);
    expect(parsedNotes?.map((note) => note.beat)).toEqual([1, 3]);
  });

  it("merges simultaneous notes from multiple parts without losing part identity", () => {
    const score = parseMusicXml(`
      <score-partwise version="4.0">
        <part-list>
          <score-part id="RH"><part-name>Right Hand</part-name></score-part>
          <score-part id="LH"><part-name>Left Hand</part-name></score-part>
        </part-list>
        <part id="RH"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note></measure></part>
        <part id="LH"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>F</sign><line>4</line></clef></attributes><note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration></note></measure></part>
      </score-partwise>
    `);
    const timeline = buildExpectedTimeline(score);

    expect(score.parts).toHaveLength(2);
    expect(score.staves.map((staff) => staff.hand.value)).toEqual(["right", "left"]);
    expect(new Set(score.measures[0]?.events.map((event) => event.partId)).size).toBe(2);
    expect(timeline).toHaveLength(1);
    expect(timeline[0]?.midiNumbers).toEqual([48, 60]);
  });

  it("imports whole, half, quarter and eighth durations exactly", () => {
    const durationByName = new Map(
      notes("durations.musicxml").map((note) => [note.displayName, note.durationBeats]),
    );

    expect(durationByName.get("C4")).toBe(4);
    expect(durationByName.get("D4")).toBe(2);
    expect(durationByName.get("E4")).toBe(1);
    expect(durationByName.get("G4")).toBe(0.5);
  });

  it("parses the long fixture without changing measure or event order", () => {
    const score = parseMusicXml(fixture("long-practice.musicxml"));
    const timeline = buildExpectedTimeline(score);

    expect(score.measures).toHaveLength(16);
    expect(timeline).toHaveLength(34);
    expect(timeline[0]?.midiNumbers).toEqual([60]);
    expect(timeline.at(-1)?.midiNumbers).toEqual([60]);
    expect(timeline.at(-1)?.onsetBeats).toBe(60);
  });

  it("supports implicit pickup duration and inherited attributes", () => {
    const score = parseMusicXml(`
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1">
          <measure number="0" implicit="yes"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration></note></measure>
          <measure number="1"><note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration></note></measure>
        </part>
      </score-partwise>
    `);
    const timeline = buildExpectedTimeline(score);

    expect(score.measures[0]?.durationBeats).toBe(1);
    expect(score.measures[1]?.timeSignature).toEqual({ beats: 4, beatType: 4 });
    expect(timeline.map((event) => event.onsetBeats)).toEqual([0, 1]);
  });

  it("reports unsupported constructs and skips pitches it cannot represent", () => {
    const score = parseMusicXml(`
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1"><measure number="1">
          <attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time><transpose><chromatic>2</chromatic></transpose></attributes>
          <harmony><root><root-step>C</root-step></root></harmony>
          <note><pitch><step>C</step><alter>0.5</alter><octave>4</octave></pitch><duration>2</duration></note>
          <note><unpitched/><duration>2</duration></note>
          <note><grace/><pitch><step>D</step><octave>4</octave></pitch></note>
          <note><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration><notations><slur type="start"/></notations></note>
          <forward><duration>2</duration></forward>
        </measure></part>
      </score-partwise>
    `);

    expect(score.measures[0]?.events.flatMap((event) => event.kind === "note" ? [event.midiNumber] : [])).toEqual([64]);
    expect(new Set(score.warnings.map((warning) => warning.code))).toEqual(
      new Set([
        "UNSUPPORTED_TRANSPOSITION",
        "UNSUPPORTED_ELEMENT",
        "UNSUPPORTED_MICROTONAL_PITCH",
        "UNSUPPORTED_UNPITCHED_NOTE",
        "UNSUPPORTED_GRACE_NOTE",
      ]),
    );
  });

  it("warns and falls back when MusicXML source IDs are duplicated", () => {
    const score = parseMusicXml(`
      <score-partwise version="4.0">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes><note id="same"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note><note id="same"><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration></note></measure></part>
      </score-partwise>
    `);
    const eventIds = score.measures[0]?.events.map((event) => event.id) ?? [];

    expect(new Set(eventIds).size).toBe(2);
    expect(score.warnings).toContainEqual(
      expect.objectContaining({ code: "DUPLICATE_SOURCE_ID" }),
    );
  });

  it.each([
    ["", "EMPTY_MUSICXML"],
    ["<score-partwise>", "MALFORMED_XML"],
    ["<score-timewise/>", "UNSUPPORTED_MUSICXML_ROOT"],
    ["<!DOCTYPE score-partwise><score-partwise/>", "UNSAFE_XML"],
    ["<!DOCTYPE score-partwise SYSTEM 'https://example.test/evil.dtd'><score-partwise/>", "UNSAFE_XML"],
    ["<!DOCTYPE score-partwise [<!ELEMENT score-partwise ANY>]><score-partwise/>", "UNSAFE_XML"],
    ["<!ENTITY x 'bad'><score-partwise/>", "UNSAFE_XML"],
    ["<score-partwise><part-list/></score-partwise>", "INVALID_MUSICXML"],
    ["<score-partwise><part-list><score-part id='P1'><part-name>Piano</part-name></score-part></part-list><part id='P1'/></score-partwise>", "INVALID_MUSICXML"],
  ] as const)("rejects invalid input with %s", (xml, code) => {
    try {
      parseMusicXml(xml);
      throw new Error("Expected MusicXML parsing to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(MusicXmlParseError);
      expect((error as MusicXmlParseError).code).toBe(code);
    }
  });

  it("enforces the parser size limit even without a File object", () => {
    expect(() => parseMusicXml("x".repeat(MAX_MUSICXML_FILE_SIZE_BYTES + 1))).toThrowError(
      expect.objectContaining({ code: "MUSICXML_TOO_LARGE" }),
    );
  });
});
