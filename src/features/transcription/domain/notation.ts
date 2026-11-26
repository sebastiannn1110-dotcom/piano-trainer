import type { DetectedNote, Hand, Notation, WrittenNote } from "./types";

export function estimateTempo(notes: readonly DetectedNote[]): number {
  const onsets = [...new Set(notes.map(n => Math.round(n.start * 20) / 20))].sort((a, b) => a - b);
  const gaps = onsets.slice(1).map((t, i) => t - onsets[i]!).filter(t => t >= .2 && t <= 2);
  if (!gaps.length) return 120;
  let bpm = 60 / gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
  while (bpm < 60) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  return Math.round(bpm);
}

/** Editable heuristic: register, simultaneous clusters and nearest preceding voice. */
export function suggestHands(notes: readonly DetectedNote[]): Map<string, Hand> {
  const result = new Map<string, Hand>();
  const previous = { left: 48, right: 72 };
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
  for (let i = 0; i < sorted.length;) {
    const group: DetectedNote[] = [];
    const start = sorted[i]!.start;
    while (i < sorted.length && sorted[i]!.start - start <= .06) group.push(sorted[i++]!);
    group.sort((a, b) => a.midi - b.midi);
    const spread = group.at(-1)!.midi - group[0]!.midi;
    for (const note of group) {
      const leftCost = Math.abs(note.midi - previous.left) + Math.max(0, note.midi - 60) * 1.5;
      const rightCost = Math.abs(note.midi - previous.right) + Math.max(0, 60 - note.midi) * 1.5;
      const hand: Hand = spread > 12 ? (note.midi < (group[0]!.midi + group.at(-1)!.midi) / 2 ? "left" : "right")
        : note.midi < 55 ? "left" : note.midi > 65 ? "right" : leftCost < rightCost ? "left" : "right";
      result.set(note.id, hand);
    }
    for (const hand of ["left", "right"] as const) {
      const pitches = group.filter(n => result.get(n.id) === hand).map(n => n.midi);
      if (pitches.length) previous[hand] = pitches.reduce((a, b) => a + b) / pitches.length;
    }
  }
  return result;
}

export function deriveNotation(notes: readonly DetectedNote[], seconds: number, options?: Partial<Omit<Notation, "notes">>): Notation {
  const bpm = options?.bpm ?? estimateTempo(notes);
  const grid = options?.grid ?? .25;
  const musicalStart = options?.musicalStart ?? 0;
  const hands = suggestHands(notes);
  return assignNotationVoices({ bpm, grid, musicalStart, beats: options?.beats ?? 4, beatType: options?.beatType ?? 4,
    pickupBeats: options?.pickupBeats ?? 0, lengthBeats: Math.max(grid, (seconds - musicalStart) * bpm / 60),
    notes: notes.filter(n => n.end > musicalStart).map(n => ({ id: n.id, sourceIds: [n.id], midi: n.midi,
      onset: Math.max(0, Math.round((n.start - musicalStart) * bpm / 60 / grid) * grid),
      duration: Math.max(grid, Math.round((n.end - Math.max(n.start, musicalStart)) * bpm / 60 / grid) * grid),
      velocity: n.velocity, hand: hands.get(n.id)!, suggestedHand: hands.get(n.id)!, handSource: "suggested",
      staff: hands.get(n.id) === "right" ? 1 : 2, voice: "1", sourceTrack: n.sourceTrack })) });
}

const escape = (value: string) => value.replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const lengths = [[16, "whole"], [12, "half"], [8, "half"], [6, "quarter"], [4, "quarter"], [3, "eighth"], [2, "eighth"], [1, "16th"]] as const;
const spell = [["C", 0], ["C", 1], ["D", 0], ["E", -1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["A", -1], ["A", 0], ["B", -1], ["B", 0]] as const;

export function validateNotation(n: Notation): void {
  if (!Number.isFinite(n.bpm) || n.bpm < 20 || n.bpm > 300 || ![2, 3, 4, 5, 6, 7, 9, 12].includes(n.beats)
    || ![4, 8].includes(n.beatType) || ![.25, .5, 1].includes(n.grid) || !Number.isFinite(n.musicalStart)
    || n.musicalStart < 0 || !Number.isFinite(n.lengthBeats) || n.lengthBeats <= 0 || n.lengthBeats > 12000
    || !Number.isFinite(n.pickupBeats) || n.pickupBeats < 0 || n.pickupBeats >= n.beats * 4 / n.beatType
    || n.pickupBeats * 4 % 1 !== 0 || n.notes.length > 12000) throw new Error("Revisa tempo, compás, anacrusa y duración.");
  const ids = new Set<string>();
  for (const note of n.notes) {
    if (ids.has(note.id) || !Number.isInteger(note.midi) || note.midi < 21 || note.midi > 108
      || !Number.isFinite(note.onset) || note.onset < 0 || note.onset > 12000 || note.onset * 4 % 1 !== 0
      || !Number.isFinite(note.duration) || note.duration <= 0 || note.duration > 12000 || note.duration * 4 % 1 !== 0
      || !["right", "left"].includes(note.hand) || ![1, 2].includes(note.staff)) throw new Error("Cada nota necesita altura de piano, inicio y duración en múltiplos de ¼ de pulso.");
    ids.add(note.id);
  }
}

function notationLanes(active: readonly WrittenNote[]) {
  const lanes: { staff: number; voice: number; notes: WrittenNote[]; end: number; lastStart: number; lastDuration: number }[] = [];
  for (const note of [...active].sort((a, b) => a.onset - b.onset || b.duration - a.duration || a.midi - b.midi)) {
    let lane = lanes.find(l => l.staff === note.staff && ((l.lastStart === note.onset && l.lastDuration === note.duration) || l.end <= note.onset));
    if (!lane) { lane = { staff: note.staff, voice: lanes.length + 1, notes: [], end: 0, lastStart: -1, lastDuration: 0 }; lanes.push(lane); }
    lane.notes.push(note); lane.end = note.onset + note.duration; lane.lastStart = note.onset; lane.lastDuration = note.duration;
  }
  for (const staff of [1, 2]) if (!lanes.some(l => l.staff === staff)) lanes.push({ staff, voice: lanes.length + 1, notes: [], end: 0, lastStart: -1, lastDuration: 0 });
  return lanes;
}

export function assignNotationVoices(n: Notation): Notation {
  const assignments = new Map(notationLanes(n.notes.filter(note => !note.excluded)).flatMap(lane => lane.notes.map(note => [note.id, String(lane.voice)] as const)));
  return { ...n, notes: n.notes.map(note => ({ ...note, voice: assignments.get(note.id) ?? note.voice })) };
}

/** MusicXML 4, two staves, independent voices; no duration is collapsed to its chord. */
export function toMusicXml(title: string, n: Notation): string {
  validateNotation(n);
  const active = n.notes.filter(note => !note.excluded);
  if (!active.length) throw new Error("La partitura no tiene notas activas. Inserta o incluye alguna antes de practicar.");
  const lanes = notationLanes(active);
  const bar = n.beats * 16 / n.beatType;
  const end = Math.ceil(Math.max(n.lengthBeats, ...active.map(x => x.onset + x.duration)) * 4);
  let xml = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>${escape(title)}</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">`;
  for (let start = 0, m = 0; start < end; m++) {
    const size = m === 0 && n.pickupBeats ? n.pickupBeats * 4 : bar;
    xml += `<measure number="${m + 1}"${m === 0 && n.pickupBeats ? ' implicit="yes"' : ""}>`;
    if (m === 0) xml += `<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>${n.beats}</beats><beat-type>${n.beatType}</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes><direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${n.bpm}</per-minute></metronome></direction-type><sound tempo="${n.bpm}"/></direction>`;
    for (const [li, lane] of lanes.entries()) {
      if (li) xml += `<backup><duration>${size}</duration></backup>`;
      const segments = lane.notes.filter(note => note.onset * 4 < start + size && (note.onset + note.duration) * 4 > start);
      let cursor = start;
      const rest = (ticks: number) => {
        while (ticks > 0) { const [d, type] = lengths.find(([d]) => d <= ticks)!; xml += `<note><rest/><duration>${d}</duration><voice>${lane.voice}</voice><type>${type}</type>${[12, 6, 3].includes(d) ? "<dot/>" : ""}<staff>${lane.staff}</staff></note>`; ticks -= d; }
      };
      const groups = new Map<number, WrittenNote[]>();
      for (const note of segments) { const s = Math.max(start, note.onset * 4); groups.set(s, [...(groups.get(s) ?? []), note]); }
      for (const [s, group] of groups) {
        if (s > cursor) rest(s - cursor);
        const last = Math.min(start + size, (group[0]!.onset + group[0]!.duration) * 4);
        for (let pos = s; pos < last;) {
          const [d, type] = lengths.find(([d]) => d <= last - pos)!;
          for (const [index, note] of group.entries()) {
            const [step, alter] = spell[note.midi % 12]!;
            const stop = pos > note.onset * 4;
            const tieStart = pos + d < (note.onset + note.duration) * 4;
            xml += `<note id="${escape(note.id)}-t${pos}">${index ? "<chord/>" : ""}<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${Math.floor(note.midi / 12) - 1}</octave></pitch><duration>${d}</duration>${stop ? '<tie type="stop"/>' : ""}${tieStart ? '<tie type="start"/>' : ""}<voice>${lane.voice}</voice><type>${type}</type>${[12, 6, 3].includes(d) ? "<dot/>" : ""}${alter ? `<accidental>${alter === 1 ? "sharp" : "flat"}</accidental>` : ""}<staff>${lane.staff}</staff><notations>${stop ? '<tied type="stop"/>' : ""}${tieStart ? '<tied type="start"/>' : ""}<other-notation type="single">piano-trainer:hand:${note.hand}</other-notation></notations></note>`;
          }
          pos += d;
        }
        cursor = last;
      }
      rest(start + size - cursor);
    }
    xml += "</measure>"; start += size;
  }
  return `${xml}</part></score-partwise>`;
}

export function toMidi(n: Notation): number[] {
  validateNotation(n);
  const variable = (v: number) => { const bytes = [v & 127]; while ((v >>= 7) > 0) bytes.unshift((v & 127) | 128); return bytes; };
  const tempo = Math.round(60_000_000 / n.bpm);
  const events = n.notes.filter(x => !x.excluded).flatMap(note => [{ tick: Math.round(note.onset * 480), bytes: [0x90 + (note.hand === "left" ? 1 : 0), note.midi, note.velocity], off: false }, { tick: Math.round((note.onset + note.duration) * 480), bytes: [0x80 + (note.hand === "left" ? 1 : 0), note.midi, 0], off: true }]).sort((a, b) => a.tick - b.tick || Number(b.off) - Number(a.off));
  const data = [0, 255, 81, 3, tempo >> 16 & 255, tempo >> 8 & 255, tempo & 255, 0, 255, 88, 4, n.beats, Math.log2(n.beatType), 24, 8];
  let previous = 0;
  for (const e of events) { data.push(...variable(e.tick - previous), ...e.bytes); previous = e.tick; }
  data.push(...variable(Math.max(0, Math.round(n.lengthBeats * 480) - previous)), 255, 47, 0);
  const length = data.length;
  return [77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 1, 224, 77, 84, 114, 107, length >>> 24, length >>> 16 & 255, length >>> 8 & 255, length & 255, ...data];
}
