import type { Score, ScoreClef } from "@/features/score/domain";
import { formatWrittenNote, type NoteLabelPreferences } from "./note-names";

/** Effective attributes, including changes before the currently visible target. */
export function scoreContext(score: Score, measureIndex: number, preferences: NoteLabelPreferences) {
  const clefs = new Map<string, ScoreClef>();
  for (const staff of score.staves) if (staff.initialClef) clefs.set(staff.id, staff.initialClef);
  let time = score.timeSignature;
  let key = score.keySignature;
  for (const measure of score.measures) {
    if (measure.index > measureIndex) break;
    if (measure.timeSignature) time = measure.timeSignature;
    if (measure.keySignature) key = measure.keySignature;
    for (const change of measure.clefs) clefs.set(change.staffId, change.clef);
  }
  const clefNames = [...clefs.values()].map(clef => {
    const pitch = clef.sign === "G" ? "G" : clef.sign === "F" ? "F" : clef.sign === "C" ? "C" : null;
    const glyph = clef.sign === "G" ? "𝄞" : clef.sign === "F" ? "𝄢" : clef.sign === "C" ? "𝄡" : "";
    const name = pitch ? formatWrittenNote(pitch, preferences) : clef.sourceSign;
    return `${glyph} ${name}${clef.line ? ` (${clef.line}ª)` : ""}${clef.octaveChange ? ` ${clef.octaveChange > 0 ? "+" : ""}${clef.octaveChange} oct.` : ""}`.trim();
  });
  const fifths = key?.fifths ?? 0;
  const alterationOrder = fifths > 0 ? ["F", "C", "G", "D", "A", "E", "B"] : ["B", "E", "A", "D", "G", "C", "F"];
  const accidentals = alterationOrder.slice(0, Math.min(7, Math.abs(fifths)))
    .map(step => formatWrittenNote(`${step}${fifths > 0 ? "#" : "b"}`, preferences));
  return {
    clefs: clefNames.join(" · "),
    time: time ? `${time.beats}/${time.beatType}` : "—",
    key: accidentals.length ? accidentals.join(" ") : "Sin alteraciones",
    measure: score.measures[measureIndex]?.displayNumber ?? "—",
  };
}
