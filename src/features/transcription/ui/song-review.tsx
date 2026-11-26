"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { buildExpectedTimeline } from "@/features/score/domain/expected-event";
import { OsmdScoreView } from "@/features/score/ui/osmd-score-view";
import { formatFeedbackNote } from "@/features/notation/domain/note-names";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import { deriveNotation, toMusicXml } from "../domain/notation";
import type { Hand, Notation, TranscribedSong, WrittenNote } from "../domain/types";
import { downloadBlob, type SongLibrary } from "../infrastructure/library";
import { ScoreSynthesizer } from "../infrastructure/playback";
import styles from "./audio-studio.module.css";

export function SongReview({ song, library, onSaved, onPractice }: { song: TranscribedSong; library: SongLibrary; onSaved: (song: TranscribedSong) => void; onPractice: (song: TranscribedSong) => void }) {
  const preferences = useNotationPreferences();
  const noteLabel = (midi: number) => formatFeedbackNote(midi, preferences);
  const [notation, setNotation] = useState(song.notation);
  const [title, setTitle] = useState(song.title);
  const [undo, setUndo] = useState<Notation[]>([]);
  const [redo, setRedo] = useState<Notation[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [hand, setHand] = useState<Hand | "both">("both");
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(Math.min(16, notation.lengthBeats));
  const [loop, setLoop] = useState(false);
  const [page, setPage] = useState(0);
  const [audioUrl, setAudioUrl] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  const [synth] = useState(() => new ScoreSynthesizer());
  const current = useRef(song);
  useEffect(() => { current.current = song; }, [song]);
  useEffect(() => {
    const url = song.audio ? URL.createObjectURL(song.audio) : `/api/audio/jobs/${song.id}/audio`;
    // Object URL lifecycle is an external browser resource.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAudioUrl(url);
    return () => { if (song.audio) URL.revokeObjectURL(url); };
  }, [song.audio, song.id]);
  useEffect(() => () => { void synth.release(); }, [synth]);
  const rendered = useMemo(() => {
    try { const xml = toMusicXml(title, notation); const score = parseMusicXml(xml, { sourceName: "review.musicxml" }); return { xml, score, timeline: buildExpectedTimeline(score), error: "" }; }
    catch (e) { return { xml: "", score: null, timeline: [], error: e instanceof Error ? e.message : "Notación inválida" }; }
  }, [notation, title]);
  const expected = rendered.timeline.findLast(event => event.onsetBeats <= cursor) ?? rendered.timeline[0] ?? null;
  const ordered = [...notation.notes].sort((a, b) => a.onset - b.onset || a.midi - b.midi);
  const chosen = notation.notes.find(note => selected.includes(note.id));

  async function commit(next: Notation, nextTitle = title, history = true, status = current.current.status) {
    synth.stop(); audio.current?.pause(); setError("");
    try {
      toMusicXml(nextTitle, next);
      if (history) { setUndo(previous => [...previous, notation]); setRedo([]); }
      setNotation(next); setTitle(nextTitle); setSaving(true); setUnsaved(true);
      const updated = await library.revise(current.current, next, nextTitle, status);
      current.current = updated; setUnsaved(false); onSaved(updated);
    } catch (e) { setError(`${e instanceof Error ? e.message : "No se pudo guardar"} Tus cambios siguen en esta pantalla; puedes reintentar guardar.`); }
    finally { setSaving(false); }
  }
  function changeNotes(patch: (note: WrittenNote) => WrittenNote) {
    void commit({ ...notation, notes: notation.notes.map(note => selected.includes(note.id) ? patch(note) : note) });
  }
  function assign(value: Hand | "reset") {
    changeNotes(note => ({ ...note, hand: value === "reset" ? note.suggestedHand : value, handSource: value === "reset" ? "suggested" : "user" }));
  }
  function originalPlayback() {
    synth.stop();
    if (audio.current) { audio.current.currentTime = notation.musicalStart + from * 60 / notation.bpm; void audio.current.play().catch(() => setError("No se pudo reproducir el audio conservado.")); }
  }
  return <section className={styles.panel} aria-label="Revisión de la transcripción">
    <p className="eyebrow">Borrador guardado · revisión musical</p>
    <h2>Tu partitura está lista para revisar.</h2>
    <label>Título<input disabled={saving} key={song.id + title} defaultValue={title} maxLength={200} onBlur={e => { if (e.target.value.trim() && e.target.value !== title) void commit(notation, e.target.value.trim()); }} /></label>
    <p className={styles.notice}>Tempo propuesto: {notation.bpm} pulsos/min. El compás inicial es una opción editable, no una detección confirmada. Revisa notas añadidas, silencios y manos. La resonancia no indica la duración física exacta de la tecla.</p>
    {error || rendered.error ? <p role="alert" className={styles.error}>{error || rendered.error}</p> : null}
    <div className={styles.row}>
      <button className={styles.primary} disabled={saving || unsaved || !!rendered.error} onClick={() => onPractice(current.current)}>Practicar</button>
      <button disabled={saving} onClick={() => void commit(notation)}>Guardar cambios</button>
      <button disabled={saving} onClick={() => void commit(notation, title, true, "reviewed")}>Marcar como revisada</button>
      <span role="status">{saving ? "Guardando revisión…" : unsaved ? "Cambios sin guardar" : "Guardado local"}</span>
      <button disabled={!undo.length || saving} onClick={() => { const previous = undo.at(-1)!; setRedo(r => [...r, notation]); setUndo(u => u.slice(0, -1)); void commit(previous, title, false); }}>Deshacer</button>
      <button disabled={!redo.length || saving} onClick={() => { const next = redo.at(-1)!; setUndo(u => [...u, notation]); setRedo(r => r.slice(0, -1)); void commit(next, title, false); }}>Rehacer</button>
    </div>
    {rendered.score && <div className={styles.reviewScore}><OsmdScoreView score={rendered.score} musicXml={rendered.xml} expectedEvent={expected} zoomPercent={100} hand="both" /></div>}
    <div className={styles.row}>
      <label>Escuchar mano<select value={hand} onChange={e => setHand(e.target.value as Hand | "both")}><option value="both">Ambas</option><option value="right">Derecha</option><option value="left">Izquierda</option></select></label>
      <label>Compás para comparar<select value="" onChange={e => { const index = Number(e.target.value); const measures = rendered.score?.measures ?? []; const measure = measures[index]; if (measure) { const start = measures.slice(0, index).reduce((sum, m) => sum + m.durationBeats, 0); setFrom(start); setTo(start + measure.durationBeats); setCursor(start); } }}><option value="">Selecciona un compás</option>{rendered.score?.measures.map((m, i) => <option value={i} key={m.id}>Compás {m.displayNumber}</option>)}</select></label>
      <label>Desde pulso (0 = inicio)<input className={styles.number} type="number" min={0} step={.25} value={from} onChange={e => setFrom(Number(e.target.value))} /></label>
      <label>Hasta pulso<input className={styles.number} type="number" min={.25} step={.25} value={to} onChange={e => setTo(Number(e.target.value))} /></label>
      <label className={styles.check}><input type="checkbox" checked={loop} onChange={e => setLoop(e.target.checked)} />Repetir fragmento</label>
      <button disabled={!(to > from && from >= 0)} onClick={() => { audio.current?.pause(); void synth.play(notation, hand, from, to, loop, setCursor).catch(() => setError("Activa el sonido del navegador para escuchar.")); }}>Escuchar transcripción</button>
      <button onClick={originalPlayback}>Comparar audio</button>
      <button onClick={() => { synth.stop(); audio.current?.pause(); }}>Detener</button>
    </div>
    <audio ref={audio} controls src={audioUrl || undefined} aria-label="Audio original del fragmento" onPlay={() => synth.stop()} onEnded={() => { if (loop) originalPlayback(); }} onTimeUpdate={() => {
      const player = audio.current; if (!player) return;
      setCursor(Math.max(0, (player.currentTime - notation.musicalStart) * notation.bpm / 60));
      if (!player.paused && player.currentTime >= notation.musicalStart + to * 60 / notation.bpm) {
        if (loop) player.currentTime = notation.musicalStart + from * 60 / notation.bpm; else player.pause();
      }
    }} />
    <p className={styles.muted}>Audio del original: {song.fragment.start.toFixed(2)}–{song.fragment.end.toFixed(2)} s. La reproducción por manos es sintetizada; no separa acústicamente el audio.</p>
    <details><summary>Tempo, compás, inicio y cuantización</summary><div className={styles.row}>
      <label>Tempo<input key={`tempo-${notation.bpm}`} className={styles.number} type="number" min={20} max={300} defaultValue={notation.bpm} onBlur={e => void commit({ ...notation, bpm: Number(e.target.value) })} /></label>
      <label>Compás<select value={`${notation.beats}/${notation.beatType}`} onChange={e => { const [beats, beatType] = e.target.value.split("/").map(Number); void commit({ ...notation, beats: beats!, beatType: beatType as 4 | 8, pickupBeats: 0 }); }}>{["2/4", "3/4", "4/4", "5/4", "6/8", "7/8", "9/8", "12/8"].map(value => <option key={value}>{value}</option>)}</select></label>
      <label>Anacrusa (pulsos)<input key={`pickup-${notation.pickupBeats}`} className={styles.number} type="number" step={.25} min={0} defaultValue={notation.pickupBeats} onBlur={e => void commit({ ...notation, pickupBeats: Number(e.target.value) })} /></label>
      <label>Inicio musical (s)<input key={`start-${notation.musicalStart}`} className={styles.number} type="number" step={.01} min={0} defaultValue={notation.musicalStart} onBlur={e => void commit({ ...notation, musicalStart: Number(e.target.value) })} /></label>
      <label>Rejilla<select value={notation.grid} onChange={e => void commit({ ...notation, grid: Number(e.target.value) })}><option value={.25}>Semicorchea</option><option value={.5}>Corchea</option><option value={1}>Negra</option></select></label>
      <button disabled={saving} onClick={() => void commit(deriveNotation(song.original.notes, song.fragment.end - song.fragment.start, notation))}>Recuantizar desde original</button>
      <p className={styles.muted}>Recuantizar crea una revisión nueva y restablece notas/manos desde los eventos originales. Puedes deshacer. Cambiar tempo solo cambia la velocidad hasta que recuantices.</p>
    </div></details>
    <h3>Revisar manos y notas</h3>
    <p className={styles.muted}>Selecciona notas, un acorde o el rango de pulsos. Derecha/izquierda son sugerencias editables por registro y continuidad; el pentagrama y la voz se conservan por separado. Para corregir un silencio mueve, acorta, inserta o elimina sus notas vecinas.</p>
    <div className={styles.row}>
      <button onClick={() => setSelected(notation.notes.filter(n => n.onset >= from && n.onset < to).map(n => n.id))}>Seleccionar rango</button>
      <button disabled={!chosen} onClick={() => setSelected(notation.notes.filter(n => n.onset === chosen?.onset).map(n => n.id))}>Seleccionar acorde</button>
      <button onClick={() => setSelected([])}>Limpiar selección</button>
      <button disabled={!selected.length || saving} onClick={() => assign("right")}>Asignar a derecha</button>
      <button disabled={!selected.length || saving} onClick={() => assign("left")}>Asignar a izquierda</button>
      <button disabled={!selected.length || saving} onClick={() => assign("reset")}>Restablecer sugerencia</button>
      <button disabled={!selected.length || saving} onClick={() => changeNotes(n => ({ ...n, excluded: !n.excluded }))}>Excluir / incluir</button>
      <button disabled={!selected.length || saving} onClick={() => { void commit({ ...notation, notes: notation.notes.filter(n => !selected.includes(n.id)) }); setSelected([]); }}>Eliminar notas</button>
      <button disabled={saving} onClick={() => { const id = `inserted-${crypto.randomUUID()}`; void commit({ ...notation, notes: [...notation.notes, { id, sourceIds: [], midi: 60, onset: Math.max(0, Math.round(from * 4) / 4), duration: 1, velocity: 90, hand: "right", suggestedHand: "right", handSource: "user", staff: 1, voice: "1", sourceTrack: "editor" }] }); setSelected([id]); }}>Insertar Do</button>
    </div>
    {chosen && <fieldset disabled={saving} className={styles.row}><legend>Editar {noteLabel(chosen.midi)} · {selected.length} seleccionada(s)</legend>
      <label>Altura<select value={chosen.midi} onChange={e => changeNotes(n => ({ ...n, midi: Number(e.target.value) }))}>{Array.from({ length: 88 }, (_, i) => i + 21).map(m => <option value={m} key={m}>{noteLabel(m)}</option>)}</select></label>
      <label>Inicio (pulsos)<input key={`onset-${chosen.id}-${chosen.onset}`} className={styles.number} type="number" min={0} step={.25} defaultValue={chosen.onset} onBlur={e => changeNotes(n => ({ ...n, onset: Number(e.target.value) }))} /></label>
      <label>Duración (pulsos)<input key={`duration-${chosen.id}-${chosen.duration}`} className={styles.number} type="number" min={.25} step={.25} defaultValue={chosen.duration} onBlur={e => changeNotes(n => ({ ...n, duration: Number(e.target.value) }))} /></label>
      <label>Pentagrama<select value={chosen.staff} onChange={e => changeNotes(n => ({ ...n, staff: Number(e.target.value) as 1 | 2 }))}><option value={1}>Superior</option><option value={2}>Inferior</option></select></label>
    </fieldset>}
    <div className={styles.scroll}><table><thead><tr><th>Elegir</th><th>Nota</th><th>Inicio</th><th>Duración</th><th>Mano</th><th>Pentagrama</th><th>Origen (s)</th></tr></thead><tbody>
      {ordered.slice(page * 100, page * 100 + 100).map(note => { const original = song.original.notes.find(n => note.sourceIds.includes(n.id)); return <tr key={note.id} data-selected={selected.includes(note.id)}>
        <td><input type="checkbox" aria-label={`Seleccionar ${noteLabel(note.midi)} en pulso ${note.onset}`} checked={selected.includes(note.id)} onChange={e => { setSelected(ids => e.target.checked ? [...ids, note.id] : ids.filter(id => id !== note.id)); setCursor(note.onset); }} /></td>
        <td>{noteLabel(note.midi)}{note.excluded ? " · excluida" : ""}</td><td>{note.onset}</td><td>{note.duration}</td><td>{note.hand === "right" ? "Derecha" : "Izquierda"} · {note.handSource === "user" ? "corregida" : "sugerida"}</td><td>{note.staff}</td><td>{original ? (original.start + song.fragment.start).toFixed(2) : "Insertada"}</td>
      </tr>; })}
    </tbody></table></div>
    <div className={styles.row}><button disabled={!page} onClick={() => setPage(p => p - 1)}>Notas anteriores</button><span>{notation.notes.length} notas · página {page + 1}</span><button disabled={(page + 1) * 100 >= ordered.length} onClick={() => setPage(p => p + 1)}>Notas siguientes</button></div>
    <details><summary>Versiones, exportación y diagnóstico</summary><div className={styles.row}>
      <button onClick={() => downloadBlob(new Blob([song.musicXml], { type: "application/vnd.recordare.musicxml+xml" }), `${title}.musicxml`)}>Exportar MusicXML</button>
      <button onClick={() => downloadBlob(new Blob([new Uint8Array(song.midi)], { type: "audio/midi" }), `${title}.mid`)}>Exportar MIDI</button>
      <button disabled={saving} onClick={() => void commit(song.originalNotation)}>Restaurar borrador original</button>
      <label>Restaurar versión<select value="" onChange={e => { const version = song.versions[Number(e.target.value)]; if (version) void commit(version.notation, version.title); }}><option value="">{song.versions.length} revisiones guardadas</option>{song.versions.map((v, i) => <option key={i} value={i}>{i + 1} · {new Date(v.at).toLocaleString("es")}</option>)}</select></label>
    </div><pre>{JSON.stringify({ source: song.source, fragment: song.fragment, engine: song.original.engine, elapsedSeconds: song.original.elapsedSeconds, peakRssMiB: song.original.peakRssMiB }, null, 2)}</pre></details>
  </section>;
}
