import {
  addMusicalTime,
  compareMusicalTime,
  createMusicalTime,
  maxMusicalTime,
  multiplyMusicalTime,
  subtractMusicalTime,
  ZERO_MUSICAL_TIME,
  type KeySignature,
  type MeasureClefChange,
  type MusicXmlSourceRef,
  type MusicalTime,
  type Score,
  type ScoreClef,
  type ScoreClefSign,
  type ScoreHand,
  type ScoreHandSource,
  type ScoreMeasure,
  type ScoreMeasureEvent,
  type ScoreNote,
  type ScorePart,
  type ScoreRest,
  type ScoreStaff,
  type ScoreWarning,
  type ScoreWarningCode,
  type TempoChange,
  type TempoMark,
  type TimeSignature,
  createScorePitch,
  isScorePitchStep,
} from "@/features/score/domain";
import { MAX_MUSICXML_FILE_SIZE_BYTES } from "./musicxml-file-validator";

export type MusicXmlParseErrorCode =
  | "EMPTY_MUSICXML"
  | "INVALID_MUSICXML"
  | "MALFORMED_XML"
  | "MUSICXML_TOO_LARGE"
  | "UNSAFE_XML"
  | "UNSUPPORTED_MUSICXML_ROOT";

export class MusicXmlParseError extends Error {
  constructor(
    readonly code: MusicXmlParseErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MusicXmlParseError";
  }
}

export interface ParseMusicXmlOptions {
  readonly sourceName?: string | null;
}

interface PartParserState {
  divisions: number;
  timeSignature: TimeSignature | null;
  keySignature: KeySignature | null;
  declaredStaves: number;
  readonly activeClefs: Map<number, ScoreClef>;
}

interface RelativeTempoMark extends TempoMark {
  readonly onset: MusicalTime;
}

interface ParsedPartMeasure {
  readonly index: number;
  readonly displayNumber: string;
  readonly implicit: boolean;
  readonly duration: MusicalTime;
  readonly timeSignature: TimeSignature | null;
  readonly keySignature: KeySignature | null;
  readonly clefs: readonly MeasureClefChange[];
  readonly events: readonly ScoreMeasureEvent[];
  readonly tempoMarks: readonly RelativeTempoMark[];
}

interface ParsedPart {
  readonly id: string;
  readonly sourcePartId: string;
  readonly name: string;
  readonly measures: readonly ParsedPartMeasure[];
  readonly staffNumbers: readonly number[];
  readonly initialClefs: ReadonlyMap<number, ScoreClef>;
}

type MutableScoreNote = Omit<ScoreNote, "chordId" | "chordIndex"> & {
  chordId: string | null;
  chordIndex: number | null;
};

type MutableMeasureEvent = MutableScoreNote | ScoreRest;

const KNOWN_UNSUPPORTED_MEASURE_ELEMENTS = new Set([
  "bookmark",
  "figured-bass",
  "grouping",
  "harmony",
  "link",
]);

const METRONOME_BEAT_LENGTHS: Readonly<Record<string, MusicalTime>> = {
  whole: createMusicalTime(4),
  half: createMusicalTime(2),
  quarter: createMusicalTime(1),
  eighth: createMusicalTime(1, 2),
  "16th": createMusicalTime(1, 4),
  "32nd": createMusicalTime(1, 8),
};

function childElements(parent: ParentNode): readonly Element[] {
  return Array.from(parent.children);
}

function childrenNamed(parent: ParentNode, name: string): readonly Element[] {
  return childElements(parent).filter((element) => element.localName === name);
}

function firstChildNamed(parent: ParentNode, name: string): Element | null {
  return childrenNamed(parent, name)[0] ?? null;
}

function descendantsNamed(parent: ParentNode, name: string): readonly Element[] {
  return Array.from(parent.querySelectorAll("*")).filter(
    (element) => element.localName === name,
  );
}

function elementText(element: Element | null): string | null {
  const value = element?.textContent?.trim() ?? "";
  return value.length === 0 ? null : value;
}

function childText(parent: ParentNode, name: string): string | null {
  return elementText(firstChildNamed(parent, name));
}

function parseInteger(value: string | null): number | null {
  if (value === null || !/^[+-]?\d+$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parsePositiveInteger(value: string | null): number | null {
  const parsed = parseInteger(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function parseFinitePositiveNumber(value: string | null): number | null {
  if (value === null || value.length === 0) {
    return null;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function normalizeXmlSource(source: string): string {
  return source.replace(/\r\n?/g, "\n").trim();
}

/** Stable, synchronous FNV-1a 64-bit hash used only as an ID namespace. */
export function hashMusicXmlSource(source: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (const character of normalizeXmlSource(source)) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined) {
      hash ^= BigInt(codePoint);
      hash = BigInt.asUintN(64, hash * prime);
    }
  }
  return hash.toString(16).padStart(16, "0");
}

function encodeIdComponent(value: string): string {
  return encodeURIComponent(value.trim()).replaceAll("%", "_");
}

function utf8Size(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

const DOCTYPE_DECLARATION_PATTERN = /<!DOCTYPE[\s\S]*?>/gi;
const SAFE_MUSICXML_DOCTYPE_PATTERN =
  /^<!DOCTYPE\s+score-partwise\s+(?:PUBLIC\s+"-\/\/Recordare\/\/DTD\s+MusicXML\s+[0-9.]+\s+Partwise\/\/EN"\s+"[^"]*partwise\.dtd"|SYSTEM\s+"[^"]*partwise\.dtd")\s*>$/i;

function stripSafeMusicXmlDoctype(source: string): string {
  if (/<!\s*ENTITY\b/i.test(source) || /<!DOCTYPE[\s\S]*?\[/i.test(source)) {
    throw new MusicXmlParseError(
      "UNSAFE_XML",
      "ENTITY declarations and internal DOCTYPE subsets are not accepted",
    );
  }

  const declarations = source.match(DOCTYPE_DECLARATION_PATTERN) ?? [];
  if (declarations.length === 0) {
    return source;
  }
  if (declarations.length !== 1) {
    throw new MusicXmlParseError(
      "UNSAFE_XML",
      "Multiple DOCTYPE declarations are not accepted",
    );
  }

  const declaration = declarations[0];
  if (declaration === undefined) {
    return source;
  }
  const canonicalDeclaration = declaration.replace(
    /'([^']*)'/g,
    (_match, value: string) => `"${value}"`,
  );
  if (!SAFE_MUSICXML_DOCTYPE_PATTERN.test(canonicalDeclaration)) {
    throw new MusicXmlParseError(
      "UNSAFE_XML",
      "Only the standard external MusicXML partwise DOCTYPE is accepted",
    );
  }

  // The declaration is removed before DOMParser sees it, so the browser never
  // has an opportunity to resolve the external DTD.
  return source.replace(declaration, "").trim();
}

function assertSafeXml(source: string): string {
  const normalized = normalizeXmlSource(source);
  if (normalized.length === 0) {
    throw new MusicXmlParseError("EMPTY_MUSICXML", "MusicXML source is empty");
  }
  if (utf8Size(normalized) > MAX_MUSICXML_FILE_SIZE_BYTES) {
    throw new MusicXmlParseError(
      "MUSICXML_TOO_LARGE",
      "MusicXML source exceeds the 5 MiB limit",
    );
  }
  return stripSafeMusicXmlDoctype(normalized);
}

function parseDocument(source: string): XMLDocument {
  if (typeof DOMParser === "undefined") {
    throw new MusicXmlParseError(
      "INVALID_MUSICXML",
      "DOMParser is not available in this runtime",
    );
  }
  const documentNode = new DOMParser().parseFromString(source, "application/xml");
  if (
    documentNode.documentElement.localName === "parsererror" ||
    documentNode.getElementsByTagName("parsererror").length > 0
  ) {
    throw new MusicXmlParseError("MALFORMED_XML", "MusicXML is malformed");
  }
  if (documentNode.documentElement.localName !== "score-partwise") {
    throw new MusicXmlParseError(
      "UNSUPPORTED_MUSICXML_ROOT",
      `Unsupported MusicXML root: ${documentNode.documentElement.localName}`,
    );
  }
  return documentNode;
}

function scoreTitle(root: Element, sourceName: string | null): string {
  const work = firstChildNamed(root, "work");
  const workTitle = work === null ? null : childText(work, "work-title");
  const movementTitle = childText(root, "movement-title");
  if (movementTitle !== null || workTitle !== null) {
    return movementTitle ?? workTitle ?? "Untitled score";
  }
  if (sourceName !== null) {
    return sourceName.replace(/\.(?:musicxml|xml)$/i, "") || "Untitled score";
  }
  return "Untitled score";
}

function scoreComposer(root: Element): string | null {
  const identification = firstChildNamed(root, "identification");
  if (identification === null) {
    return null;
  }
  const composer = childrenNamed(identification, "creator").find(
    (creator) => (creator.getAttribute("type") ?? "").toLowerCase() === "composer",
  );
  return elementText(composer ?? null);
}

function collectPartNames(root: Element): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const partList = firstChildNamed(root, "part-list");
  if (partList === null) {
    return names;
  }
  for (const scorePart of childrenNamed(partList, "score-part")) {
    const id = scorePart.getAttribute("id")?.trim() ?? "";
    if (id.length > 0) {
      names.set(id, childText(scorePart, "part-name") ?? id);
    }
  }
  return names;
}

function parseTimeSignature(
  time: Element,
  warn: (code: ScoreWarningCode, message: string) => void,
): TimeSignature | null {
  const beatsText = childText(time, "beats");
  const beatTypeText = childText(time, "beat-type");
  const beats = parsePositiveInteger(beatsText);
  const beatType = parsePositiveInteger(beatTypeText);
  if (beats === null || beatType === null) {
    warn(
      "UNSUPPORTED_TIME_SIGNATURE",
      `Unsupported time signature ${beatsText ?? "?"}/${beatTypeText ?? "?"}`,
    );
    return null;
  }
  return Object.freeze({ beats, beatType });
}

function parseKeySignature(
  key: Element,
  warn: (code: ScoreWarningCode, message: string) => void,
): KeySignature | null {
  const fifths = parseInteger(childText(key, "fifths"));
  if (fifths === null || fifths < -7 || fifths > 7) {
    warn("INVALID_ATTRIBUTES", "Key signature has invalid fifths");
    return null;
  }
  return Object.freeze({
    fifths,
    mode: childText(key, "mode"),
  });
}

function parseClef(
  clefElement: Element,
  warn: (code: ScoreWarningCode, message: string) => void,
): ScoreClef | null {
  const sourceSign = childText(clefElement, "sign");
  if (sourceSign === null) {
    warn("INVALID_ATTRIBUTES", "Clef is missing its sign");
    return null;
  }
  const knownSigns = new Set(["G", "F", "C", "percussion", "TAB", "none"]);
  const sign: ScoreClefSign = knownSigns.has(sourceSign)
    ? (sourceSign as ScoreClefSign)
    : "other";
  if (sign === "other") {
    warn("UNSUPPORTED_CLEF", `Unsupported clef sign: ${sourceSign}`);
  }
  return Object.freeze({
    sign,
    sourceSign,
    line: parsePositiveInteger(childText(clefElement, "line")),
    octaveChange: parseInteger(childText(clefElement, "clef-octave-change")) ?? 0,
  });
}

function metricBeat(onset: MusicalTime, signature: TimeSignature | null): number {
  if (signature === null) {
    return onset.value + 1;
  }
  return onset.value * (signature.beatType / 4) + 1;
}

function tieInformation(note: Element): { readonly start: boolean; readonly stop: boolean } {
  const types = [
    ...childrenNamed(note, "tie").map((tie) => tie.getAttribute("type")),
    ...descendantsNamed(note, "tied").map((tie) => tie.getAttribute("type")),
  ];
  return Object.freeze({
    start: types.includes("start"),
    stop: types.includes("stop"),
  });
}

function parseTempoFromDirection(
  direction: Element,
  divisions: number,
  cursor: MusicalTime,
): readonly RelativeTempoMark[] {
  const offsetValue = parseInteger(childText(direction, "offset")) ?? 0;
  const offset = createMusicalTime(offsetValue, divisions);
  const onset = addMusicalTime(cursor, offset);
  const marks: RelativeTempoMark[] = [];

  for (const sound of descendantsNamed(direction, "sound")) {
    const bpm = parseFinitePositiveNumber(sound.getAttribute("tempo"));
    if (bpm !== null) {
      marks.push(Object.freeze({ bpm, source: "sound", onset }));
    }
  }

  for (const metronome of descendantsNamed(direction, "metronome")) {
    const perMinute = parseFinitePositiveNumber(childText(metronome, "per-minute"));
    const beatUnitName = childText(metronome, "beat-unit");
    const baseLength = beatUnitName === null ? undefined : METRONOME_BEAT_LENGTHS[beatUnitName];
    if (perMinute === null || baseLength === undefined) {
      continue;
    }
    const dotCount = childrenNamed(metronome, "beat-unit-dot").length;
    let beatLength = baseLength;
    let addition = baseLength;
    for (let dot = 0; dot < dotCount; dot += 1) {
      addition = multiplyMusicalTime(addition, 1, 2);
      beatLength = addMusicalTime(beatLength, addition);
    }
    marks.push(
      Object.freeze({
        bpm: perMinute * beatLength.value,
        source: "metronome",
        onset,
      }),
    );
  }
  return marks;
}

function inferHand(
  partName: string,
  staffNumber: number,
  staffCount: number,
): { readonly value: ScoreHand; readonly source: ScoreHandSource } {
  const normalizedName = partName.toLowerCase();
  if (/\b(?:right hand|mano derecha|r\.?h\.?)\b/.test(normalizedName)) {
    return Object.freeze({ value: "right", source: "musicxml-name" });
  }
  if (/\b(?:left hand|mano izquierda|l\.?h\.?)\b/.test(normalizedName)) {
    return Object.freeze({ value: "left", source: "musicxml-name" });
  }
  if (staffCount === 2 && staffNumber === 1) {
    return Object.freeze({ value: "right", source: "inferred-order" });
  }
  if (staffCount === 2 && staffNumber === 2) {
    return Object.freeze({ value: "left", source: "inferred-order" });
  }
  return Object.freeze({ value: "unknown", source: "unknown" });
}

function parsePart(
  partElement: Element,
  partIndex: number,
  scoreId: string,
  partNameBySourceId: ReadonlyMap<string, string>,
  usedPartSourceIds: Set<string>,
  usedEventIds: Set<string>,
  warnings: ScoreWarning[],
): ParsedPart {
  const requestedSourceId = partElement.getAttribute("id")?.trim() || `P${partIndex + 1}`;
  const duplicatedPartId = usedPartSourceIds.has(requestedSourceId);
  const sourcePartId = duplicatedPartId
    ? `${requestedSourceId}-${partIndex + 1}`
    : requestedSourceId;
  if (duplicatedPartId) {
    warnings.push({
      code: "DUPLICATE_SOURCE_ID",
      message: `Duplicate part id ${requestedSourceId}; a deterministic suffix was added`,
      sourceRef: { partIndex, partSourceId: requestedSourceId },
    });
  }
  usedPartSourceIds.add(requestedSourceId);

  const partId = `${scoreId}/part/${encodeIdComponent(sourcePartId)}`;
  const partName = partNameBySourceId.get(requestedSourceId) ?? sourcePartId;
  const state: PartParserState = {
    divisions: 1,
    timeSignature: null,
    keySignature: null,
    declaredStaves: 1,
    activeClefs: new Map(),
  };
  const initialClefs = new Map<number, ScoreClef>();
  const staffNumbers = new Set<number>([1]);
  const parsedMeasures: ParsedPartMeasure[] = [];

  for (const [measureIndex, measureElement] of childrenNamed(
    partElement,
    "measure",
  ).entries()) {
    const displayNumber = measureElement.getAttribute("number")?.trim() || String(measureIndex + 1);
    const measureId = `${scoreId}/measure/${measureIndex}`;
    const implicit = measureElement.getAttribute("implicit") === "yes";
    const events: MutableMeasureEvent[] = [];
    const measureClefs: MeasureClefChange[] = [];
    const tempoMarks: RelativeTempoMark[] = [];
    const anchorsByLane = new Map<
      string,
      { onset: MusicalTime; note: MutableScoreNote; chordSize: number }
    >();
    let cursor = ZERO_MUSICAL_TIME;
    let maxEnd = ZERO_MUSICAL_TIME;
    let noteOrdinal = 0;

    const warningRef = (
      overrides: Partial<MusicXmlSourceRef> = {},
    ): Partial<MusicXmlSourceRef> => ({
      partSourceId: sourcePartId,
      partIndex,
      measureIndex,
      measureNumber: displayNumber,
      ...overrides,
    });
    const warn = (
      code: ScoreWarningCode,
      message: string,
      overrides: Partial<MusicXmlSourceRef> = {},
    ): void => {
      warnings.push({ code, message, sourceRef: warningRef(overrides) });
    };

    for (const element of childElements(measureElement)) {
      if (element.localName === "attributes") {
        const divisionsElement = firstChildNamed(element, "divisions");
        if (divisionsElement !== null) {
          const divisions = parsePositiveInteger(elementText(divisionsElement));
          if (divisions === null) {
            warn("INVALID_ATTRIBUTES", "MusicXML divisions must be a positive integer");
          } else {
            state.divisions = divisions;
          }
        }

        const stavesElement = firstChildNamed(element, "staves");
        if (stavesElement !== null) {
          const staves = parsePositiveInteger(elementText(stavesElement));
          if (staves === null) {
            warn("INVALID_ATTRIBUTES", "MusicXML staves must be a positive integer");
          } else {
            state.declaredStaves = Math.max(state.declaredStaves, staves);
            for (let staff = 1; staff <= staves; staff += 1) {
              staffNumbers.add(staff);
            }
          }
        }

        const timeElement = firstChildNamed(element, "time");
        if (timeElement !== null) {
          const parsed = parseTimeSignature(timeElement, (code, message) =>
            warn(code, message),
          );
          if (parsed !== null) {
            state.timeSignature = parsed;
          }
        }

        const keyElement = firstChildNamed(element, "key");
        if (keyElement !== null) {
          const parsed = parseKeySignature(keyElement, (code, message) =>
            warn(code, message),
          );
          if (parsed !== null) {
            state.keySignature = parsed;
          }
        }

        for (const clefElement of childrenNamed(element, "clef")) {
          const staffNumber =
            parsePositiveInteger(clefElement.getAttribute("number")) ?? 1;
          const clef = parseClef(clefElement, (code, message) =>
            warn(code, message, { staffNumber }),
          );
          if (clef !== null) {
            staffNumbers.add(staffNumber);
            state.activeClefs.set(staffNumber, clef);
            if (!initialClefs.has(staffNumber)) {
              initialClefs.set(staffNumber, clef);
            }
            measureClefs.push({
              staffId: `${partId}/staff/${staffNumber}`,
              clef,
            });
          }
        }

        if (firstChildNamed(element, "transpose") !== null) {
          warn(
            "UNSUPPORTED_TRANSPOSITION",
            "Instrument transposition is not supported in the Phase 3 domain model",
          );
        }
        continue;
      }

      if (element.localName === "direction") {
        tempoMarks.push(...parseTempoFromDirection(element, state.divisions, cursor));
        continue;
      }

      if (element.localName === "sound") {
        const bpm = parseFinitePositiveNumber(element.getAttribute("tempo"));
        if (bpm !== null) {
          tempoMarks.push(Object.freeze({ bpm, source: "sound", onset: cursor }));
        }
        continue;
      }

      if (element.localName === "backup" || element.localName === "forward") {
        const durationValue = parsePositiveInteger(childText(element, "duration"));
        if (durationValue === null) {
          warn("INVALID_DURATION", `${element.localName} has an invalid duration`);
          continue;
        }
        const duration = createMusicalTime(durationValue, state.divisions);
        if (element.localName === "forward") {
          cursor = addMusicalTime(cursor, duration);
          maxEnd = maxMusicalTime(maxEnd, cursor);
        } else {
          const previous = subtractMusicalTime(cursor, duration);
          if (previous.value < 0) {
            warn("INVALID_DURATION", "backup moved before the beginning of the measure");
            cursor = ZERO_MUSICAL_TIME;
          } else {
            cursor = previous;
          }
        }
        continue;
      }

      if (element.localName === "note") {
        const sourceNoteOrdinal = noteOrdinal;
        noteOrdinal += 1;
        const staffNumber = parsePositiveInteger(childText(element, "staff")) ?? 1;
        const voice = childText(element, "voice") ?? "1";
        const xmlId = element.getAttribute("id")?.trim() || null;
        const laneKey = `${staffNumber}:${voice}`;
        const isChordContinuation = firstChildNamed(element, "chord") !== null;
        const isRest = firstChildNamed(element, "rest") !== null;
        const sourceRef: MusicXmlSourceRef = Object.freeze({
          partSourceId: sourcePartId,
          partIndex,
          measureIndex,
          measureNumber: displayNumber,
          noteOrdinal: sourceNoteOrdinal,
          staffNumber,
          voice,
          xmlId,
        });
        staffNumbers.add(staffNumber);

        if (firstChildNamed(element, "grace") !== null) {
          warn(
            "UNSUPPORTED_GRACE_NOTE",
            "Grace notes are rendered by OSMD but omitted from the Phase 3 expected timeline",
            sourceRef,
          );
          if (!isChordContinuation) {
            anchorsByLane.delete(laneKey);
          }
          continue;
        }

        const durationValue = parsePositiveInteger(childText(element, "duration"));
        if (durationValue === null) {
          warn("INVALID_DURATION", "Note has no valid duration", sourceRef);
          if (!isChordContinuation) {
            anchorsByLane.delete(laneKey);
          }
          continue;
        }
        const duration = createMusicalTime(durationValue, state.divisions);
        const anchor = anchorsByLane.get(laneKey);
        if (isChordContinuation && anchor === undefined) {
          warn("INVALID_CHORD", "Chord continuation has no preceding anchor note", sourceRef);
          continue;
        }
        const onset = isChordContinuation && anchor !== undefined ? anchor.onset : cursor;
        const end = addMusicalTime(onset, duration);
        maxEnd = maxMusicalTime(maxEnd, end);

        const structuralKind = isRest ? "rest" : "note";
        const structuralId = `${partId}/measure/${measureIndex}/${structuralKind}/${sourceNoteOrdinal}`;
        let eventId =
          xmlId === null
            ? structuralId
            : `${partId}/xml-${structuralKind}/${encodeIdComponent(xmlId)}`;
        if (usedEventIds.has(eventId)) {
          warn(
            "DUPLICATE_SOURCE_ID",
            `Duplicate MusicXML note id ${xmlId ?? eventId}; structural identity was used`,
            sourceRef,
          );
          eventId = structuralId;
        }
        usedEventIds.add(eventId);

        const common = {
          id: eventId,
          measureId,
          measureIndex,
          beat: metricBeat(onset, state.timeSignature),
          onset,
          onsetBeats: onset.value,
          duration,
          durationBeats: duration.value,
          staffId: `${partId}/staff/${staffNumber}`,
          staff: staffNumber,
          partId,
          voice,
          sourceRef,
        } as const;

        if (isRest) {
          if (isChordContinuation) {
            warn("INVALID_CHORD", "A rest cannot continue a chord", sourceRef);
            continue;
          }
          const rest: ScoreRest = Object.freeze({ ...common, kind: "rest" });
          events.push(rest);
          anchorsByLane.delete(laneKey);
          cursor = addMusicalTime(cursor, duration);
          continue;
        }

        if (firstChildNamed(element, "unpitched") !== null) {
          warn(
            "UNSUPPORTED_UNPITCHED_NOTE",
            "Unpitched notes cannot be mapped to a piano MIDI key",
            sourceRef,
          );
          if (!isChordContinuation) {
            anchorsByLane.delete(laneKey);
            cursor = addMusicalTime(cursor, duration);
          }
          continue;
        }

        const pitchElement = firstChildNamed(element, "pitch");
        const stepText = pitchElement === null ? null : childText(pitchElement, "step");
        const octave = pitchElement === null ? null : parseInteger(childText(pitchElement, "octave"));
        const alterText = pitchElement === null ? null : childText(pitchElement, "alter");
        const alter = alterText === null ? 0 : Number(alterText);
        if (
          stepText === null ||
          !isScorePitchStep(stepText) ||
          octave === null ||
          !Number.isFinite(alter)
        ) {
          warn("INVALID_PITCH", "Note has an invalid MusicXML pitch", sourceRef);
          if (!isChordContinuation) {
            anchorsByLane.delete(laneKey);
            cursor = addMusicalTime(cursor, duration);
          }
          continue;
        }
        if (!Number.isInteger(alter)) {
          warn(
            "UNSUPPORTED_MICROTONAL_PITCH",
            `Microtonal alteration ${alter} cannot map to a MIDI piano key`,
            sourceRef,
          );
          if (!isChordContinuation) {
            anchorsByLane.delete(laneKey);
            cursor = addMusicalTime(cursor, duration);
          }
          continue;
        }
        const pitch = createScorePitch(stepText, alter, octave);
        if (pitch === null) {
          warn("INVALID_PITCH", "Pitch is outside the supported MIDI range", sourceRef);
          if (!isChordContinuation) {
            anchorsByLane.delete(laneKey);
            cursor = addMusicalTime(cursor, duration);
          }
          continue;
        }

        const handTag = descendantsNamed(element, "other-notation")
          .map(node => node.textContent?.trim()).find(text => text === "piano-trainer:hand:left" || text === "piano-trainer:hand:right");
        const note: MutableScoreNote = {
          ...(handTag ? { assignedHand: handTag.endsWith(":left") ? "left" as const : "right" as const } : {}),
          ...common,
          kind: "note",
          midiNumber: pitch.midiNumber,
          step: pitch.step,
          pitchName: pitch.pitchName,
          displayName: pitch.displayName,
          octave: pitch.octave,
          alter: pitch.alter,
          accidental: childText(element, "accidental"),
          chordId: null,
          chordIndex: null,
          tie: tieInformation(element),
        };

        if (isChordContinuation && anchor !== undefined) {
          const chordId =
            anchor.note.chordId ??
            `${partId}/measure/${measureIndex}/chord/${anchor.note.sourceRef.noteOrdinal}`;
          anchor.note.chordId = chordId;
          anchor.note.chordIndex = 0;
          note.chordId = chordId;
          note.chordIndex = anchor.chordSize;
          anchorsByLane.set(laneKey, {
            ...anchor,
            chordSize: anchor.chordSize + 1,
          });
        } else {
          anchorsByLane.set(laneKey, { onset, note, chordSize: 1 });
          cursor = addMusicalTime(cursor, duration);
        }
        events.push(note);

        if (descendantsNamed(element, "slur").length > 0) {
          warn(
            "UNSUPPORTED_ELEMENT",
            "Slurs are rendered but are not represented in the Phase 3 domain model",
            sourceRef,
          );
        }
        continue;
      }

      if (KNOWN_UNSUPPORTED_MEASURE_ELEMENTS.has(element.localName)) {
        warn(
          "UNSUPPORTED_ELEMENT",
          `${element.localName} is rendered when possible but is not represented in the domain model`,
        );
      }
      if (
        element.localName === "barline" &&
        descendantsNamed(element, "repeat").length > 0
      ) {
        warn(
          "UNSUPPORTED_ELEMENT",
          "Repeat playback order is not expanded in the Phase 3 expected timeline",
        );
      }
    }

    const nominalDuration =
      state.timeSignature === null
        ? null
        : createMusicalTime(
            state.timeSignature.beats * 4,
            state.timeSignature.beatType,
          );
    if (
      nominalDuration !== null &&
      compareMusicalTime(maxEnd, nominalDuration) > 0
    ) {
      warn(
        "MEASURE_OVERFLOW",
        `Measure content (${maxEnd.value}) exceeds its nominal duration (${nominalDuration.value})`,
      );
    }
    const duration = implicit
      ? maxEnd
      : nominalDuration === null
        ? maxEnd
        : maxMusicalTime(nominalDuration, maxEnd);

    parsedMeasures.push(
      Object.freeze({
        index: measureIndex,
        displayNumber,
        implicit,
        duration,
        timeSignature: state.timeSignature,
        keySignature: state.keySignature,
        clefs: Object.freeze(measureClefs),
        events: Object.freeze(
          events
            .map((event) => Object.freeze(event))
            .sort(
              (left, right) =>
                compareMusicalTime(left.onset, right.onset) ||
                left.staff - right.staff ||
                left.voice.localeCompare(right.voice) ||
                left.sourceRef.noteOrdinal - right.sourceRef.noteOrdinal,
            ),
        ),
        tempoMarks: Object.freeze(tempoMarks),
      }),
    );
  }

  for (let staff = 1; staff <= state.declaredStaves; staff += 1) {
    staffNumbers.add(staff);
  }

  return Object.freeze({
    id: partId,
    sourcePartId,
    name: partName,
    measures: Object.freeze(parsedMeasures),
    staffNumbers: Object.freeze([...staffNumbers].sort((left, right) => left - right)),
    initialClefs,
  });
}

function mergeMeasures(
  scoreId: string,
  parts: readonly ParsedPart[],
  warnings: ScoreWarning[],
): readonly ScoreMeasure[] {
  const measureCount = Math.max(0, ...parts.map((part) => part.measures.length));
  if (parts.some((part) => part.measures.length !== measureCount)) {
    warnings.push({
      code: "PART_MEASURE_MISMATCH",
      message: "MusicXML parts do not contain the same number of measures",
      sourceRef: null,
    });
  }

  const measures: ScoreMeasure[] = [];
  for (let measureIndex = 0; measureIndex < measureCount; measureIndex += 1) {
    const slices = parts.flatMap((part) => {
      const measure = part.measures[measureIndex];
      return measure === undefined ? [] : [measure];
    });
    const anchor = slices[0];
    if (anchor === undefined) {
      continue;
    }
    let duration = ZERO_MUSICAL_TIME;
    for (const slice of slices) {
      duration = maxMusicalTime(duration, slice.duration);
    }
    const clefs = new Map<string, MeasureClefChange>();
    for (const slice of slices) {
      for (const clef of slice.clefs) {
        clefs.set(clef.staffId, clef);
      }
    }
    const events = slices
      .flatMap((slice) => slice.events)
      .sort(
        (left, right) =>
          compareMusicalTime(left.onset, right.onset) ||
          left.partId.localeCompare(right.partId) ||
          left.staff - right.staff ||
          left.voice.localeCompare(right.voice) ||
          left.sourceRef.noteOrdinal - right.sourceRef.noteOrdinal,
      );

    measures.push(
      Object.freeze({
        id: `${scoreId}/measure/${measureIndex}`,
        index: measureIndex,
        displayNumber: anchor.displayNumber,
        implicit: slices.every((slice) => slice.implicit),
        duration,
        durationBeats: duration.value,
        timeSignature:
          slices.find((slice) => slice.timeSignature !== null)?.timeSignature ?? null,
        keySignature:
          slices.find((slice) => slice.keySignature !== null)?.keySignature ?? null,
        clefs: Object.freeze([...clefs.values()]),
        events: Object.freeze(events),
      }),
    );
  }
  return Object.freeze(measures);
}

function createTempoMap(
  scoreId: string,
  parts: readonly ParsedPart[],
  measures: readonly ScoreMeasure[],
): readonly TempoChange[] {
  const tempoChanges: TempoChange[] = [];
  let measureStart = ZERO_MUSICAL_TIME;
  for (const measure of measures) {
    const seen = new Set<string>();
    for (const part of parts) {
      const slice = part.measures[measure.index];
      if (slice === undefined) {
        continue;
      }
      for (const mark of slice.tempoMarks) {
        const key = `${mark.onset.numerator}/${mark.onset.denominator}:${mark.bpm}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        const onset = addMusicalTime(measureStart, mark.onset);
        tempoChanges.push(
          Object.freeze({
            id: `${scoreId}/tempo/${measure.index}/${tempoChanges.length}`,
            bpm: mark.bpm,
            source: mark.source,
            measureIndex: measure.index,
            onset,
            onsetBeats: onset.value,
          }),
        );
      }
    }
    measureStart = addMusicalTime(measureStart, measure.duration);
  }
  return Object.freeze(
    tempoChanges.sort((left, right) => compareMusicalTime(left.onset, right.onset)),
  );
}

/**
 * Parses the supported score-partwise MusicXML subset into the application's
 * renderer-independent score model. Unsupported constructs are never guessed:
 * they either produce a warning or a typed fatal error.
 */
export function parseMusicXml(
  xml: string,
  options: ParseMusicXmlOptions = {},
): Score {
  const normalizedSource = assertSafeXml(xml);
  const documentNode = parseDocument(normalizedSource);
  const root = documentNode.documentElement;
  const contentHash = hashMusicXmlSource(normalizedSource);
  const scoreId = `score-${contentHash}`;
  const warnings: ScoreWarning[] = [];
  const partNameBySourceId = collectPartNames(root);
  const usedPartSourceIds = new Set<string>();
  const usedEventIds = new Set<string>();
  const partElements = childrenNamed(root, "part");
  if (partElements.length === 0) {
    throw new MusicXmlParseError(
      "INVALID_MUSICXML",
      "MusicXML score-partwise document contains no parts",
    );
  }

  const parsedParts = partElements.map((part, partIndex) =>
    parsePart(
      part,
      partIndex,
      scoreId,
      partNameBySourceId,
      usedPartSourceIds,
      usedEventIds,
      warnings,
    ),
  );
  const measures = mergeMeasures(scoreId, parsedParts, warnings);
  if (measures.length === 0) {
    throw new MusicXmlParseError(
      "INVALID_MUSICXML",
      "MusicXML score contains no measures",
    );
  }

  const staves: ScoreStaff[] = parsedParts.flatMap((part) =>
    part.staffNumbers.map((staffNumber) =>
      Object.freeze({
        id: `${part.id}/staff/${staffNumber}`,
        partId: part.id,
        number: staffNumber,
        name: `${part.name} · Staff ${staffNumber}`,
        initialClef: part.initialClefs.get(staffNumber) ?? null,
        hand: inferHand(part.name, staffNumber, part.staffNumbers.length),
      }),
    ),
  );
  const parts: ScorePart[] = parsedParts.map((part) =>
    Object.freeze({
      id: part.id,
      sourcePartId: part.sourcePartId,
      name: part.name,
      staffIds: Object.freeze(
        part.staffNumbers.map((staffNumber) => `${part.id}/staff/${staffNumber}`),
      ),
      measureIds: Object.freeze(
        part.measures.map((measure) => `${scoreId}/measure/${measure.index}`),
      ),
    }),
  );
  const tempoMap = createTempoMap(scoreId, parsedParts, measures);

  return Object.freeze({
    id: scoreId,
    title: scoreTitle(root, options.sourceName ?? null),
    composer: scoreComposer(root),
    tempo:
      tempoMap[0] === undefined
        ? null
        : Object.freeze({ bpm: tempoMap[0].bpm, source: tempoMap[0].source }),
    tempoMap,
    timeSignature:
      measures.find((measure) => measure.timeSignature !== null)?.timeSignature ?? null,
    keySignature:
      measures.find((measure) => measure.keySignature !== null)?.keySignature ?? null,
    parts: Object.freeze(parts),
    staves: Object.freeze(staves),
    measures,
    warnings: Object.freeze(warnings),
    source: Object.freeze({
      format: "musicxml",
      name: options.sourceName ?? null,
      contentHash,
    }),
  });
}
