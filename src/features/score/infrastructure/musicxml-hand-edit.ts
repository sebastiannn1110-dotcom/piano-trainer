import type { Score } from "@/features/score/domain";
import { parseMusicXml } from "./musicxml-parser";

/** Edit only explicit hand annotations using the parser's stable XML references. */
export function editMusicXmlHands(xml: string, score: Score, hands: Readonly<Record<string, "left" | "right" | "auto">>): string {
  const parsed = parseMusicXml(xml);
  if (parsed.source.contentHash !== score.source.contentHash) throw new Error("La partitura cambió. Vuelve a abrir la revisión.");
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const children = (parent: Element, name: string) => Array.from(parent.children).filter(child => child.localName === name);
  const parts = children(document.documentElement, "part");
  const notes = score.measures.flatMap(measure => measure.events).filter(event => event.kind === "note");
  for (const [id, hand] of Object.entries(hands)) {
    const note = notes.find(note => note.id === id);
    if (!note) throw new Error("No se encuentra la nota que intentas corregir.");
    const ref = note.sourceRef;
    const part = parts[ref.partIndex];
    const measure = part && children(part, "measure")[ref.measureIndex];
    const element = measure && children(measure, "note")[ref.noteOrdinal];
    if (!element) throw new Error("La referencia musical ya no coincide con el archivo.");
    for (const notation of Array.from(element.getElementsByTagNameNS("*", "other-notation"))) {
      if (/^piano-trainer:hand:(left|right)$/.test(notation.textContent?.trim() ?? "")) notation.remove();
    }
    if (hand === "auto") continue;
    let notations = children(element, "notations")[0];
    if (!notations) { notations = document.createElementNS(element.namespaceURI, "notations"); element.append(notations); }
    const marker = document.createElementNS(element.namespaceURI, "other-notation");
    marker.setAttribute("type", "single"); marker.textContent = `piano-trainer:hand:${hand}`; notations.append(marker);
  }
  const result = new XMLSerializer().serializeToString(document);
  parseMusicXml(result); // Use the same parser that practice and rendering consume.
  return result;
}
