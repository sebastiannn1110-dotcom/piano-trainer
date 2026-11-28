"use client";

import { useEffect, useRef, useState } from "react";
import { useNotationPreferences } from "@/features/notation/application/notation-preferences";
import { formatInstructionNotes, type NoteLabelPreferences } from "@/features/notation/domain/note-names";
import { getDatabase } from "@/core/storage/database";
import type { TranscribedSong } from "@/features/transcription/domain/types";
import { downloadBlob } from "@/features/transcription/infrastructure/library";
import { LEARNING_COLLECTION_TITLE, LEARNING_SONGS, getLearningSong, type LearningSong } from "../domain/learning-songs";
import {
  EMPTY_LEARNING_STATE, PERSONAL_TARGET_ID, PERSONAL_TARGET_TITLE,
  exportLearningBackup, restoreLearningBackup, listImportedScores, readLearningState, saveSessionMinutes, toggleLearningFavorite,
  type ImportedScore, type LearningCheckpoint, type LearningHand, type LearningState,
} from "../application/learning-storage";
import styles from "./learning-hub.module.css";

export interface LearningOpenOptions {
  readonly hand?: LearningHand;
  readonly startMeasure?: number;
  readonly endMeasure?: number;
  readonly speedPercent?: number;
  readonly listen?: boolean;
  readonly resume?: boolean;
}
export interface LearningHubProps {
  readonly area: "learn" | "library";
  readonly onOpen: (id: string, options?: LearningOpenOptions) => void;
  readonly onImportTarget: () => void;
  readonly onOpenImported: (record: ImportedScore) => void;
  readonly onFilterChange?: (showLegacy: boolean) => void;
}
type ProgressFilter = "any" | "new" | "started" | "complete";
type LibraryFilter = "all" | "route" | "mine" | "favorite" | "progress" | "goals";
const HAND_NAMES: Readonly<Record<LearningHand, string>> = { left: "Izquierda", right: "Derecha", both: "Ambas" };
const FILTERS: readonly [LibraryFilter, string][] = [
  ["all", "Todas"], ["route", "Ruta de aprendizaje"], ["mine", "Mis canciones"],
  ["favorite", "Favoritas"], ["progress", "En progreso"], ["goals", "Objetivos personales"],
];

function duration(seconds: number): string {
  const rounded = Math.round(seconds);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}
function percent(checkpoint: LearningCheckpoint | undefined): number {
  return checkpoint && checkpoint.totalEvents > 0 ? Math.min(100, Math.round(checkpoint.completedEvents / checkpoint.totalEvents * 100)) : 0;
}
function handRecord(state: LearningState, id: string, hand: LearningHand): LearningCheckpoint | undefined {
  const latest = state.checkpoints[id]?.[hand];
  // A new run can start at zero without erasing an actual previous pass.
  const wholePass = state.achievements[id]?.[hand];
  if (wholePass) return wholePass;
  const candidates = [latest, ...state.history.filter(item => item.songId === id && item.hand === hand)]
    .filter((item): item is LearningCheckpoint => item !== undefined);
  const selectedScope = latest ?? candidates[0];
  return candidates.filter(item => (item.range?.startMeasure ?? -1) === (selectedScope?.range?.startMeasure ?? -1) && (item.range?.endMeasure ?? -1) === (selectedScope?.range?.endMeasure ?? -1))
    .sort((a, b) => percent(b) - percent(a) || (b.at ?? 0) - (a.at ?? 0))[0];
}
function handPercent(state: LearningState, id: string, hand: LearningHand): number {
  return percent(handRecord(state, id, hand));
}
function progressFor(state: LearningState, id: string): number {
  return Math.max(...(["left", "right", "both"] as const).map(hand => handPercent(state, id, hand)));
}
function searchText(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
}
function checkpointLabel(checkpoint: LearningCheckpoint): string {
  return `${HAND_NAMES[checkpoint.hand]} · compás ${checkpoint.measure + 1} · negra = ${Math.round(checkpoint.tempo)} · ${checkpoint.speedPercent}%`;
}
function recommendation(state: LearningState, preferences: NoteLabelPreferences): string {
  const last = state.last;
  if (!last) return formatInstructionNotes("Empieza escuchando Paseo de cinco notas. Localiza Do, Re y Mi y prueba las respuestas entre manos.", preferences);
  const song = getLearningSong(last.songId);
  const title = song?.title ?? "tu última canción";
  const goodPasses = state.history.filter(item => item.songId === last.songId && item.hand === last.hand && item.mode === last.mode && (item.inputSource ?? "midi") === (last.inputSource ?? "midi") && item.completed && item.totalEvents > 0 && item.completedEvents >= item.totalEvents && item.accuracy !== null && item.accuracy >= .9 && item.speedPercent === last.speedPercent && (item.range?.startMeasure ?? -1) === (last.range?.startMeasure ?? -1) && (item.range?.endMeasure ?? -1) === (last.range?.endMeasure ?? -1));
  if (goodPasses.length >= 2) return `Tienes dos pasadas completas con al menos un 90% de precisión de notas. Si te resulta cómodo, prueba ${title} un 5% más rápido; mantén una postura relajada.`;
  if (last.errors > 0) return `Tu última pasada de ${title} tuvo ${last.errors} errores. Repasa el fragmento actual con ${last.hand === "both" ? "ambas manos" : `la mano ${HAND_NAMES[last.hand].toLowerCase()}`} a una velocidad cómoda.`;
  return `Continúa ${title} desde el compás ${last.measure + 1}. Busca dos pasadas completas con buena precisión antes de subir un poco la velocidad.`;
}

function hasWholePass(state: LearningState, id: string): boolean {
  return Object.values(state.achievements[id] ?? {}).some(item => item?.completed && !item.range && item.totalEvents > 0 && item.completedEvents >= item.totalEvents);
}
function hasStarted(state: LearningState, id: string): boolean {
  return state.checkpoints[id] !== undefined || state.history.some(item => item.songId === id) || hasWholePass(state, id);
}

function HandProgress({ state, id }: { readonly state: LearningState; readonly id: string }) {
  return <div className={styles.handProgress} aria-label="Progreso por mano">
    {(["left", "right", "both"] as const).map(hand => {
      const record = handRecord(state, id, hand);
      return <span key={hand}>{HAND_NAMES[hand]} <strong>{percent(record)}%</strong>{record?.range ? <small>Fragmento {record.range.startMeasure + 1}–{record.range.endMeasure + 1}</small> : record ? <small>Pieza completa</small> : null}</span>;
    })}
  </div>;
}

export function LearningHub({ area, onOpen, onImportTarget, onOpenImported, onFilterChange }: LearningHubProps) {
  const preferences = useNotationPreferences();
  const [state, setState] = useState<LearningState>(EMPTY_LEARNING_STATE);
  const [imported, setImported] = useState<ImportedScore[]>([]);
  const [targetMatches, setTargetMatches] = useState<TranscribedSong[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [technique, setTechnique] = useState("all");
  const [handFilter, setHandFilter] = useState<LearningHand | "any">("any");
  const [progressFilter, setProgressFilter] = useState<ProgressFilter>("any");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [openedPlans, setOpenedPlans] = useState<ReadonlySet<string>>(new Set());
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState("");
  const backupInput = useRef<HTMLInputElement>(null);
  useEffect(() => { onFilterChange?.(area === "library" && (filter === "all" || filter === "mine")); }, [area, filter, onFilterChange]);
  useEffect(() => {
    let active = true;
    void Promise.all([readLearningState(), listImportedScores(), getDatabase().songs.toArray()]).then(([next, songs, legacy]) => {
      if (active) {
        setState(next); setImported(songs);
        setTargetMatches(legacy.filter(song => /mia.*sebastian|sebastian.*mia|hurwitz|la la land/i.test(song.title)));
        setLoading(false);
      }
    }).catch(() => {
      if (active) { setError("No se pudo leer tu progreso guardado. Las canciones incluidas siguen disponibles; tus datos no se han borrado."); setLoading(false); }
    });
    return () => { active = false; };
  }, [area]);

  async function favorite(id: string) {
    try {
      const selected = await toggleLearningFavorite(id);
      setState(current => ({ ...current, favorites: selected ? [...new Set([...current.favorites, id])] : current.favorites.filter(item => item !== id) }));
    } catch { setError("No se pudo guardar la favorita. Vuelve a intentarlo."); }
  }
  async function changeMinutes(minutes: number) {
    try { await saveSessionMinutes(minutes); setState(current => ({ ...current, sessionMinutes: minutes })); }
    catch { setError("No se pudo guardar la duración de la sesión."); }
  }
  async function exportBackup() {
    setBackupBusy(true); setBackupNotice("");
    try {
      downloadBlob(await exportLearningBackup(), "piano-trainer-partituras-y-progreso.json");
      setBackupNotice("Tu copia de partituras y progreso está preparada para descargar.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo preparar la copia."); }
    finally { setBackupBusy(false); }
  }
  async function restoreBackup(file: File) {
    setBackupBusy(true); setBackupNotice("");
    try {
      const result = await restoreLearningBackup(file);
      const [next, songs] = await Promise.all([readLearningState(), listImportedScores()]);
      setState(next); setImported(songs);
      setBackupNotice(result.added > 0 ? "Copia restaurada. Se han conservado tus partituras y avances actuales." : "Los datos de esta copia ya estaban guardados. Se han conservado tus cambios actuales.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo restaurar la copia."); }
    finally { setBackupBusy(false); }
  }
  const lastImported = imported.find(song => song.id === state.last?.songId);
  const lastSong = state.last ? getLearningSong(state.last.songId) : undefined;
  const continuationTitle = lastSong?.title ?? lastImported?.title ?? LEARNING_SONGS[0]!.title;
  function continuePractice() {
    if (lastImported) { onOpenImported(lastImported); return; }
    const checkpoint = lastSong ? state.last : null;
    onOpen(lastSong?.id ?? LEARNING_SONGS[0]!.id, checkpoint ? { hand: checkpoint.hand, speedPercent: checkpoint.speedPercent, resume: true } : { hand: "both" });
  }
  function openLegacyLibrary() {
    setFilter("mine");
    onFilterChange?.(true);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>("[aria-label='Biblioteca local']")?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    });
  }
  const search = searchText(query.trim());
  function matches(id: string, title: string, kind: "route" | "mine" | "goals") {
    if (search && !searchText(title).includes(search)) return false;
    if (favoritesOnly && !state.favorites.includes(id)) return false;
    if (progressFilter === "new" && hasStarted(state, id)) return false;
    if (progressFilter === "started" && (!hasStarted(state, id) || hasWholePass(state, id))) return false;
    if (progressFilter === "complete" && !hasWholePass(state, id)) return false;
    if (area === "learn" || filter === "all") return true;
    if (filter === "favorite") return state.favorites.includes(id);
    if (filter === "progress") return state.checkpoints[id] !== undefined;
    return filter === kind;
  }
  const techniques = [...new Set(LEARNING_SONGS.flatMap(song => song.techniques))].sort((a, b) => a.localeCompare(b, "es"));
  const songs = LEARNING_SONGS.filter(song => matches(song.id, [song.id, song.title, song.composer, song.objective, song.newTechnique, ...song.techniques].join(" "), "route")
    && (level === "all" || song.level === Number(level))
    && (technique === "all" || song.techniques.includes(technique))
    && (handFilter === "any" || (handFilter === "both" ? song.hands.includes("left") && song.hands.includes("right") : song.hands.includes(handFilter))));
  const pageCount = Math.max(1, Math.ceil(songs.length / 20));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleSongs = songs.slice(currentPage * 20, (currentPage + 1) * 20);
  const nextSong = LEARNING_SONGS.find(song => song.order > (lastSong?.order ?? 0)) ?? LEARNING_SONGS[0]!;
  const reviewMinutes = Math.max(1, Math.round(state.sessionMinutes * .2));
  const focusedMinutes = state.sessionMinutes - reviewMinutes * 2;
  const hasRouteFilters = level !== "all" || technique !== "all" || handFilter !== "any";
  function resetFilters() { setPage(0); setQuery(""); setLevel("all"); setTechnique("all"); setHandFilter("any"); setProgressFilter("any"); setFavoritesOnly(false); setFilter("all"); }
  function practiceHand(song: LearningSong): LearningHand {
    return handFilter !== "any" ? handFilter : song.hands.length === 1 ? song.hands[0]! : "both";
  }
  function reviewFragment() {
    if (!lastSong || !state.last) return;
    const checkpoint = state.last;
    onOpen(lastSong.id, { hand: checkpoint.hand, startMeasure: checkpoint.range?.startMeasure ?? checkpoint.measure,
      endMeasure: checkpoint.range?.endMeasure ?? Math.min(lastSong.measureCount - 1, checkpoint.measure + 3), speedPercent: checkpoint.speedPercent });
  }
  const personalSongs = area === "library" && !hasRouteFilters ? imported.filter(song => song.id !== PERSONAL_TARGET_ID && matches(song.id, song.title, "mine")) : [];
  const target = imported.find(song => song.id === PERSONAL_TARGET_ID);
  const showTarget = area === "library" && !hasRouteFilters && matches(PERSONAL_TARGET_ID, PERSONAL_TARGET_TITLE, "goals");
  const startedCount = LEARNING_SONGS.filter(song => hasStarted(state, song.id)).length;

  function favoriteButton(id: string, title: string) {
    const selected = state.favorites.includes(id);
    return <button className={styles.favorite} type="button" aria-pressed={selected} aria-label={`${selected ? "Quitar de" : "Añadir a"} favoritas: ${title}`} onClick={() => void favorite(id)}>{selected ? "★" : "☆"}</button>;
  }
  function songCard(song: LearningSong) {
    const progress = progressFor(state, song.id);
    return <article className={styles.songCard} key={song.id} data-testid="learning-song-card" data-song-id={song.id} data-learning-song={song.id}>
      <div className={styles.cardTop}><span className={styles.level}>N.º {song.order} · Nivel {song.level}</span><span className={styles.duration}>{duration(song.durationSeconds)} aprox.</span>{favoriteButton(song.id, song.title)}</div>
      <h3>{song.title}</h3><p className={styles.composer}>{song.composer}</p>
      <p className={styles.objective}>{formatInstructionNotes(song.objective, preferences)}</p><p className={styles.technique}><strong>Practicarás:</strong> {formatInstructionNotes(song.newTechnique, preferences)}</p>
      <p className={styles.progressLabel}>Mejor avance en una pasada de notas</p>
      <div className={styles.progressTrack} role="progressbar" aria-label={`Mejor avance en una pasada de ${song.title}; consulta la mano y el fragmento debajo`} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progress}%` }} /></div>
      <HandProgress state={state} id={song.id} />
      <div className={styles.cardActions}><button className={styles.primary} type="button" onClick={() => onOpen(song.id, { hand: practiceHand(song) })}>Practicar</button><button type="button" onClick={() => onOpen(song.id, { hand: practiceHand(song), listen: true })}>Escuchar</button><span>{hasWholePass(state, song.id) ? "Pasada completa" : hasStarted(state, song.id) ? "En práctica" : "Por descubrir"}</span></div>
      <details className={styles.plan} onToggle={event => { const open = event.currentTarget.open; setOpenedPlans(current => { if (current.has(song.id) === open) return current; const next = new Set(current); if (open) next.add(song.id); else next.delete(song.id); return next; }); }}><summary>Plan y detalles de la pieza</summary>{openedPlans.has(song.id) ? <>
        <p>{formatInstructionNotes(song.edition, preferences)}</p><p><strong>Por qué aparece aquí:</strong> {formatInstructionNotes(song.progressionReason, preferences)}</p>{song.prerequisites.length ? <p><strong>Para prepararte:</strong> {formatInstructionNotes(song.prerequisites.join(" · "), preferences)}. Son orientaciones, nunca requisitos de acceso.</p> : null}
        <dl className={styles.songFacts}><div><dt>Compás y tonalidad</dt><dd>{song.meter} · {formatInstructionNotes(song.key, preferences)}</dd></div><div><dt>Tempo inicial / objetivo</dt><dd>{song.startTempo} / {song.targetTempo} · {song.beatUnit} por minuto</dd></div><div><dt>Primeras notas</dt><dd>Derecha: {formatInstructionNotes(song.firstNotes.right, preferences)}<br />Izquierda: {formatInstructionNotes(song.firstNotes.left, preferences)}</dd></div></dl>
        <p className={styles.planHint}>Abre un paso para practicar directamente esa mano y ese fragmento. Puedes repetirlo las veces que necesites.</p>
        <ol className={styles.steps}>{song.steps.map(step => <li key={step.id}><button type="button" onClick={() => onOpen(song.id, { hand: step.hand, startMeasure: step.startMeasure, endMeasure: step.endMeasure, speedPercent: step.speedPercent, listen: step.action === "listen" })}>{formatInstructionNotes(step.label, preferences)}</button></li>)}</ol>
        <p className={styles.provenance}>{song.license}</p>
        {song.provenance.length > 0 ? <ul className={styles.sources}>{song.provenance.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></li>)}</ul> : null}</> : null}
      </details>
    </article>;
  }

  return <section className={styles.hub} aria-label={area === "learn" ? "Ruta de aprendizaje" : "Biblioteca de canciones"}>
    <header className={styles.header}><div><p className={styles.eyebrow}>{area === "learn" ? "TU TIEMPO AL PIANO" : "TU MÚSICA, A MANO"}</p><h1>{area === "learn" ? "Aprender, compás a compás." : "Biblioteca"}</h1><p>{area === "learn" ? `${LEARNING_SONGS.length} piezas en diez bloques. Encuentra tu siguiente paso y toca a tu ritmo.` : "Encuentra una canción y vuelve a disfrutar del piano."}</p></div><span className={styles.collectionCount}>{area === "learn" ? `${startedCount} de ${LEARNING_SONGS.length} empezadas` : `${LEARNING_SONGS.length + imported.filter(song => song.id !== PERSONAL_TARGET_ID).length} partituras y un objetivo`}</span></header>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    {loading ? <p className={styles.loading} role="status">Recuperando tu última práctica…</p> : null}
    {area === "learn" ? <>
      <section className={styles.continueCard} aria-label="Continuar donde iba"><div><p className={styles.eyebrow}>{state.last ? "CONTINUAR DONDE IBA" : "TU PRIMERA CANCIÓN"}</p><h2>{continuationTitle}</h2><p>{state.last && (lastSong || lastImported) ? checkpointLabel(state.last) : formatInstructionNotes("Do, Re, Mi, Fa y Sol. Una pregunta y una respuesta entre tus manos.", preferences)}</p><button className={styles.primary} type="button" onClick={continuePractice}>{state.last && (lastSong || lastImported) ? "Continuar donde iba" : "Empezar a tocar"}</button></div><div className={styles.sessionPlan}><label>Tiempo para hoy<select aria-label="Duración de mi sesión" value={state.sessionMinutes} onChange={event => void changeMinutes(Number(event.target.value))}>{[5, 10, 15, 18, 20, 25, 30, 45, 60].map(minutes => <option key={minutes} value={minutes}>{minutes} minutos</option>)}</select></label><p>{reviewMinutes} min para escuchar y localizar · {focusedMinutes} min con cada mano y un fragmento · {reviewMinutes} min para una pasada tranquila.</p><small>15–20 minutos es una propuesta; ajusta la sesión a tu energía.</small></div></section>
      <div className={styles.recommendation}><p><strong>En tu próxima práctica:</strong> {recommendation(state, preferences)}</p>{lastSong && state.last ? <button type="button" onClick={reviewFragment}>Repasar el fragmento actual</button> : null}</div>
      {lastSong ? <section className={styles.nextSong} aria-label="Siguiente pieza sugerida"><div><p className={styles.eyebrow}>{lastSong ? "PARA EXPLORAR DESPUÉS" : "PRIMER PASO SUGERIDO"}</p><h2>{nextSong.title}</h2><p>{formatInstructionNotes(nextSong.progressionReason, preferences)}</p></div><button type="button" onClick={() => onOpen(nextSong.id, { hand: nextSong.hands.length === 1 ? nextSong.hands[0]! : "both" })}>Probar esta pieza</button></section> : null}
      <div className={styles.collectionHeading}><h2>{LEARNING_COLLECTION_TITLE}</h2><button type="button" onClick={() => onOpen(lastSong?.id ?? LEARNING_SONGS[0]!.id, { hand: "both" })}>Práctica libre</button></div>
      <p className={styles.routeNote}>Los niveles describen estos arreglos. Todas las piezas están disponibles, sin desbloqueos ni plazos.</p>
    </> : null}
    <section className={styles.libraryTools} aria-label="Encontrar una canción">
      {area === "library" ? <nav className={styles.filters} aria-label="Filtrar biblioteca">{FILTERS.map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(0); }}>{label}</button>)}</nav> : null}
      <label className={styles.search}>Buscar canción<input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} placeholder="Título, autor o técnica" /></label>
      <div className={styles.catalogFilters}>
        <label>Nivel del recorrido<select value={level} onChange={event => { setLevel(event.target.value); setPage(0); }}><option value="all">Todos los niveles</option>{Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>Bloque {i + 1} · nivel {i + 1}</option>)}</select></label>
        <label>Técnica<select value={technique} onChange={event => { setTechnique(event.target.value); setPage(0); }}><option value="all">Todas las técnicas</option>{techniques.map(item => <option key={item} value={item}>{formatInstructionNotes(item, preferences)}</option>)}</select></label>
        <label>Mano para practicar<select value={handFilter} onChange={event => { setHandFilter(event.target.value as LearningHand | "any"); setPage(0); }}><option value="any">Cualquier mano</option><option value="right">Derecha</option><option value="left">Izquierda</option><option value="both">Ambas</option></select></label>
        <label>Avance<select value={progressFilter} onChange={event => { setProgressFilter(event.target.value as ProgressFilter); setPage(0); }}><option value="any">Cualquier progreso</option><option value="new">Por empezar</option><option value="started">En práctica</option><option value="complete">Con una pasada completa</option></select></label>
      </div>
      <div className={styles.filterFoot}><label><input type="checkbox" checked={favoritesOnly} onChange={event => { setFavoritesOnly(event.target.checked); setPage(0); }} />Solo favoritas</label><span role="status">{songs.length} de {LEARNING_SONGS.length} piezas de la ruta</span><button type="button" onClick={resetFilters}>Restablecer filtros</button></div>
      {hasRouteFilters && area === "library" ? <p className={styles.filterHelp}>Nivel, técnica y mano filtran la ruta incluida. Restablece los filtros para ver también tus partituras personales.</p> : null}
    </section>
    {pageCount > 1 ? <nav className={styles.pagination} aria-label="Páginas del recorrido"><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Anterior</button><span>Página {currentPage + 1} de {pageCount} · piezas {currentPage * 20 + 1}–{Math.min((currentPage + 1) * 20, songs.length)}</span><button type="button" disabled={currentPage === pageCount - 1} onClick={() => setPage(currentPage + 1)}>Siguiente</button></nav> : null}
    <div className={styles.songGrid}>{visibleSongs.map(songCard)}
      {personalSongs.map(song => <article className={styles.songCard} key={song.id} data-imported-song={song.id}><div className={styles.cardTop}><span className={styles.level}>Mi partitura</span><span className={styles.duration}>{duration(song.durationSeconds)} aprox.</span>{favoriteButton(song.id, song.title)}</div><h3>{song.title}</h3><p className={styles.objective}>{song.pendingReview ? "Pendiente de revisar las notas y la asignación de manos." : "Partitura importada y revisada. Elige la mano y practica a tu ritmo."}</p><p className={styles.composer}>{song.measureCount} compases · {song.noteCount} notas · nivel sin evaluar</p><HandProgress state={state} id={song.id} /><div className={styles.cardActions}><button type="button" className={styles.primary} onClick={() => onOpenImported(song)}>{song.pendingReview ? "Revisar partitura" : "Practicar"}</button></div><details className={styles.plan}><summary>Procedencia</summary><p>{song.sourceName}</p><p>{song.provenance ?? "Archivo aportado por ti. Conserva la información de su edición y permiso de uso."}</p>{song.versions.length > 0 ? <p>Se conservan {song.versions.length} versiones anteriores en la biblioteca local.</p> : null}</details></article>)}
      {showTarget ? <article className={`${styles.songCard} ${styles.targetCard}`} data-testid="personal-target-card"><div className={styles.cardTop}><span className={styles.level}>Objetivo personal</span>{favoriteButton(PERSONAL_TARGET_ID, PERSONAL_TARGET_TITLE)}</div><h3>{PERSONAL_TARGET_TITLE}</h3><p className={styles.objective}>{target ? target.pendingReview ? "Pendiente de revisar tu partitura" : "Tu partitura está importada y revisada" : "Pendiente de importar tu partitura"}</p><p className={styles.composer}>Fuera de la ruta inicial · dificultad y duración según tu edición.</p>{!target && targetMatches.length > 0 ? <div className={styles.existingTarget}><p>Hay {targetMatches.length === 1 ? "una coincidencia" : `${targetMatches.length} coincidencias`} en tus transcripciones: {targetMatches.map(song => `${song.title} (${song.status === "pending" ? "pendiente de revisión" : "revisada o en práctica"})`).join("; ")}. Revisa su origen y notas antes de asociarla a este objetivo.</p><button type="button" onClick={openLegacyLibrary}>Revisar en mis canciones</button></div> : null}{target ? <HandProgress state={state} id={target.id} /> : null}<div className={styles.cardActions}><button type="button" className={styles.primary} onClick={() => target ? onOpenImported(target) : onImportTarget()}>{target ? target.pendingReview ? "Revisar mi partitura" : "Practicar" : "Importar mi partitura"}</button>{target ? <button type="button" onClick={onImportTarget}>Importar otra versión</button> : null}</div><details className={styles.plan}><summary>Sobre este objetivo</summary><p>Importa una partitura que puedas utilizar. MusicXML conserva las notas; un PDF necesita reconocimiento y revisión antes de practicar.</p><p>La ruta prepara habilidades generales. La dificultad de esta obra depende del arreglo que aportes.</p><a href="https://www.halleonard.com/search/composer/223447/justin-hurwitz" target="_blank" rel="noreferrer">Consultar la referencia editorial de Justin Hurwitz</a><p className={styles.provenance}>Una edición impresa o para lectura en línea no implica que incluya una descarga MusicXML.</p></details></article> : null}
    </div>
    {songs.length === 0 && personalSongs.length === 0 && !showTarget ? <p className={styles.empty}>No hay canciones que coincidan con este filtro.{filter === "mine" ? " Tus transcripciones guardadas siguen en la biblioteca de audio." : " Prueba otra categoría o añade una favorita."}</p> : null}
    {area === "library" ? <section className={styles.backup} aria-label="Copia de partituras y progreso"><h2>Conserva tu música y tus avances</h2><p>Incluye tus archivos MusicXML, versiones, favoritas, progreso, intentos, feedback guardado y preferencias de vista, nombres y colores. Las transcripciones y su audio se exportan por separado.</p><div className={styles.cardActions}><button type="button" disabled={backupBusy} onClick={() => void exportBackup()}>Exportar mis partituras y progreso</button><button type="button" disabled={backupBusy} onClick={() => backupInput.current?.click()}>Restaurar mis partituras y progreso</button><input ref={backupInput} type="file" accept="application/json,.json" className="sr-only" aria-label="Seleccionar copia de partituras y progreso" disabled={backupBusy} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void restoreBackup(file); }} /></div><p className={styles.backupHelp}>Al restaurar se añaden los datos que faltan; tus cambios actuales se conservan.</p>{backupNotice ? <p role="status">{backupNotice}</p> : null}</section> : null}
    {area === "learn" ? <section className={styles.history} aria-label="Historial de sesiones"><h2>Últimas prácticas</h2>{state.history.length === 0 ? <p>Aquí aparecerán tus intentos, eventos completados y precisión de notas cuando empieces a tocar.</p> : <ul>{state.history.slice(0, 5).map(item => <li key={`${item.songId}-${item.hand}-${item.runId}`}><div><strong>{getLearningSong(item.songId)?.title ?? imported.find(song => song.id === item.songId)?.title ?? "Partitura personal"}</strong><span>{HAND_NAMES[item.hand]} · {item.mode === "learning" ? "Espera" : "Ritmo"}{item.inputSource === "microphone" ? " · Micrófono (estimado)" : item.inputSource === "mixed" ? " · MIDI y micrófono (incluye estimaciones)" : " · MIDI"} · {new Date(item.at ?? 0).toLocaleString("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></div><p>{item.completedEvents}/{item.totalEvents} eventos · {item.errors} errores{item.omissions !== undefined ? ` · ${item.omissions} omisiones` : ""} · {item.accuracy === null ? "sin precisión calculada" : `${Math.round(item.accuracy * 100)}% precisión de notas`}{item.completed ? " · pasada terminada" : ""}{item.mode === "rhythm" && item.rhythmScore != null ? ` · ${Math.round(item.rhythmScore * 100)}% ritmo` : ""}{item.mode === "rhythm" && item.durationScore != null ? ` · ${Math.round(item.durationScore * 100)}% duración` : ""}</p></li>)}</ul>}<p className={styles.historyNote}>En modo de espera, terminar una pieza no demuestra precisión rítmica ni duración correcta. El porcentaje refleja notas completadas; navegar a otro compás no suma aciertos.</p></section> : null}
  </section>;
}
