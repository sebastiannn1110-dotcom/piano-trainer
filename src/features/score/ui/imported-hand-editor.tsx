"use client";
import { useMemo, useState } from "react";
import type { Score } from "@/features/score/domain";
import { formatFeedbackNote } from "@/features/notation/domain/note-names";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";

type Hand = "left" | "right" | "auto";
export function ImportedHandEditor({score, onEditing, onSave}: {readonly score: Score; readonly onEditing: () => void; readonly onSave: (changes: Readonly<Record<string, Hand>>) => Promise<void>}) {
  const [measure, setMeasure] = useState(0);
  const [changes, setChanges] = useState<Record<string, Hand>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const preferences = useNotationPreferences();
  const notes = useMemo(() => score.measures.flatMap(measure => measure.events).filter(note => note.kind === "note"), [score]);
  function change(patch: Record<string, Hand>) { onEditing(); setChanges(previous => ({...previous, ...patch})); }
  const choices = <><option value="auto">Según pentagrama</option><option value="left">Izquierda</option><option value="right">Derecha</option></>;
  return <details><summary>Corregir asignación de manos</summary>
    <p>La asignación sigue la partitura. Puedes corregir todo un pentagrama o una nota; su altura no cambia.</p>
    {score.staves.map(staff => <label key={staff.id}>Pentagrama {staff.number} · {staff.hand.value === "left" ? "Izquierda" : staff.hand.value === "right" ? "Derecha" : "Sin asignar"}
      <select disabled={saving} aria-label={`Asignar pentagrama ${staff.id}`} value="" onChange={event => change(Object.fromEntries(notes.filter(note => note.staffId === staff.id).map(note => [note.id, event.target.value as Hand])))}><option value="" disabled>Asignar todas sus notas…</option>{choices}</select>
    </label>)}
    <label>Revisar compás<select disabled={saving} value={measure} onChange={event => setMeasure(Number(event.target.value))}>{score.measures.map((item,index) => <option key={item.id} value={index}>{item.displayNumber}</option>)}</select></label>
    {notes.filter(note => note.measureIndex === measure).map(note => <label key={note.id}>{formatFeedbackNote(note.displayName, preferences)} · pulso {note.beat} · voz {note.voice}
      <select disabled={saving} aria-label={`Mano de ${formatFeedbackNote(note.displayName, preferences)}, pulso ${note.beat}, voz ${note.voice}, pentagrama ${note.staff}`} value={changes[note.id] ?? note.assignedHand ?? "auto"} onChange={event => change({[note.id]:event.target.value as Hand})}>{choices}</select>
    </label>)}
    {Object.keys(changes).length > 0 && <p>Práctica en pausa. Guardar inicia una pasada de esta revisión; la versión y los resultados anteriores se conservan.</p>}
    <button disabled={saving || Object.keys(changes).length === 0} onClick={async () => {setSaving(true); setError(""); try {await onSave(changes); setChanges({});} catch(error) {setError(error instanceof Error ? error.message : "No se pudo guardar la asignación.");} finally {setSaving(false);}}}>{saving ? "Guardando…" : "Guardar asignación"}</button>
    {error && <p role="alert">{error}</p>}
  </details>;
}
