"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScoreSession } from "@/features/score/application/score-session";
import type { PracticeController } from "@/features/practice/application/practice-controller";
import type { PracticeRuntimeController } from "@/features/practice/application/practice-runtime-controller";
import type { RhythmPracticeController } from "@/features/practice/application/rhythm-practice-controller";
import type { AudioHealth, AudioJob, AudioSource, TranscribedSong } from "../domain/types";
import { SongLibrary, downloadBlob } from "../infrastructure/library";
import { ScoreSynthesizer } from "../infrastructure/playback";
import { SongReview } from "./song-review";
import styles from "./audio-studio.module.css";

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/audio/${path}`, { signal: AbortSignal.timeout(30_000), ...(body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? "No se pudo comunicar con el servicio local.");
  return value as T;
}
const message = (error: unknown) => error instanceof Error ? error.message : "No se pudo completar la operación.";
const statusNames = { pending: "Pendiente de revisión", reviewed: "Revisada", learning: "Aprendiendo", mastered: "Dominada" };
const remember = (key: string, value: string) => { try { localStorage.setItem(`piano-audio-${key}`, value); } catch { /* server and library remain durable */ } };
const recall = (key: string) => { try { return localStorage.getItem(`piano-audio-${key}`); } catch { return null; } };

export function AudioStudio({ session, learning, rhythm, runtime, onVisibilityChange, initialView = null, onPracticeSong }: { session: ScoreSession; learning: PracticeController; rhythm: RhythmPracticeController; runtime: PracticeRuntimeController; onVisibilityChange: (visible: boolean) => void; initialView?: "create" | "library" | null; onPracticeSong?: (song: TranscribedSong) => void }) {
  const [library] = useState(() => new SongLibrary());
  const [view, setView] = useState<"create" | "library" | "review" | null>(initialView);
  const [songs, setSongs] = useState<TranscribedSong[]>([]);
  const [song, setSong] = useState<TranscribedSong | null>(null);
  const [source, setSource] = useState<AudioSource | null>(null);
  const [jobs, setJobs] = useState<AudioJob[]>([]);
  const [url, setUrl] = useState("");
  const [sourceType, setSourceType] = useState<"platform" | "direct">("platform");
  const [trackIndex, setTrackIndex] = useState(0);
  const [title, setTitle] = useState("");
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [whole, setWhole] = useState(true);
  const [instruments, setInstruments] = useState("piano");
  const [retain, setRetain] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [backupNotice, setBackupNotice] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);
  const [stage, setStage] = useState("");
  const [health, setHealth] = useState<AudioHealth | null>(null);
  const [diagnostics, setDiagnostics] = useState(false);
  const [checking, setChecking] = useState(false);
  const [pollingPaused, setPollingPaused] = useState(false);
  const operation = useRef(false);
  const [threshold, setThreshold] = useState(.5);
  const [activePractice, setActivePractice] = useState<TranscribedSong | null>(null);
  const [accompanying, setAccompanying] = useState(false);
  const [synth] = useState(() => new ScoreSynthesizer());
  const audio = useRef<HTMLAudioElement>(null);
  const activeJob = useRef<string | null>(null);
  const saving = useRef(new Set<string>());
  const failedSaves = useRef(new Set<string>());
  const preparedId = useRef("");
  const mounted = useRef(true);
  const changeView = useCallback((next: typeof view) => { setView(next); onVisibilityChange(next !== null); }, [onVisibilityChange]);
  const refresh = useCallback(async () => setSongs(await library.list()), [library]);
  const acceptSource = useCallback((value: AudioSource) => {
    setSource(value); remember("source", value.id);
    const key = `${value.id}:${value.status}`;
    if (preparedId.current === key) return;
    if (value.status === "ready") {
      preparedId.current = key; setTitle(value.title); setStart(0); setEnd(value.duration ?? 0); setWhole(true);
    } else if (value.status === "awaiting_selection") {
      preparedId.current = key;
      const point = Math.min(value.suggestedStart ?? 0, Math.max(0, (value.originalDuration ?? 0) - .2));
      setStart(point); setEnd(Math.min(point + 180, value.originalDuration ?? 0));
      setTrackIndex(value.selectedTrackIndex ?? value.audioTracks?.find(track => track.default)?.index ?? value.audioTracks?.[0]?.index ?? 0);
    }
  }, []);
  async function checkHealth() {
    setChecking(true);
    try { setHealth(await api<AudioHealth>("health")); setError(""); }
    catch (e) { setHealth(null); setError(message(e)); }
    finally { setChecking(false); }
  }

  useEffect(() => {
    if (initialView !== "create") return;
    let alive = true;
    void api<AudioHealth>("health").then(value => { if (alive) setHealth(value); }).catch(error => { if (alive) setError(message(error)); });
    const previousSource = recall("source");
    if (previousSource) void api<AudioSource>(`sources/${previousSource}`).then(value => { if (alive) { acceptSource(value); setUrl(recall("url") ?? ""); } }).catch(error => { if (alive) setError(message(error)); });
    return () => { alive = false; };
  }, [initialView, acceptSource]);

  useEffect(() => {
    mounted.current = true;
    void library.list().then(setSongs).catch(e => setError(message(e)));
    return () => { mounted.current = false; void synth.release(); };
  }, [library, synth]);
  useEffect(() => {
    if (view !== "create") return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const result = await api<AudioJob[]>("jobs");
        if (!alive) return;
        setJobs(result);
        for (const job of result) {
          if (job.status !== "completed" || saving.current.has(job.id) || failedSaves.current.has(job.id)) continue;
          saving.current.add(job.id);
          try {
            const existing = await library.get(job.id);
            if (existing) continue;
            let blob: Blob | undefined;
            if (job.retainAudio !== false) {
              const response = await fetch(`/api/audio/jobs/${job.id}/audio`);
              if (!response.ok) throw new Error("Las notas se conservan, pero no se pudo recuperar el audio para guardarlo. Reintenta guardar.");
              blob = await response.blob();
            }
            if (!alive) return;
            // A cancellation can race with fetching the audio. Recheck before publishing.
            const latest = await api<AudioJob>(`jobs/${job.id}`);
            if (latest.status !== "completed") continue;
            const captured = await library.capture(latest, blob, setStage);
            await refresh();
            if (alive && (activeJob.current === job.id || recall("job") === job.id)) {
              setError(""); setSong(captured); changeView("review"); activeJob.current = null; remember("job", "");
            }
            setStage("Listo para revisar");
          } catch (e) { failedSaves.current.add(job.id); if (alive) setError(`No se guardó el borrador: ${message(e)} El servicio conserva el audio y la transcripción.`); }
          finally { saving.current.delete(job.id); }
        }
      } catch (e) { if (alive && view === "create") setError(message(e)); }
      finally { if (alive) timer = setTimeout(() => void tick(), 1500); }
    };
    void tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [view, library, retain, refresh, changeView]);
  const sourceId = source?.id;
  const sourceStatus = source?.status;
  useEffect(() => {
    if (!sourceId || sourceStatus !== "preparing" || pollingPaused) return;
    let alive = true;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const value = await api<AudioSource>(`sources/${sourceId}`);
        if (!alive) return;
        failures = 0; acceptSource(value);
        if (value.status === "preparing") timer = setTimeout(() => void tick(), 750);
      } catch (e) { if (alive) {
        setError(message(e)); failures++;
        if (failures < 3) timer = setTimeout(() => void tick(), 1500);
        else setPollingPaused(true);
      } }
    };
    void tick(); return () => { alive = false; clearTimeout(timer); };
  }, [sourceId, sourceStatus, acceptSource, pollingPaused]);
  useEffect(() => {
    if (!activePractice) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previousHand = session.getSnapshot().preferences.handFocus;
    const persist = () => {
      const state = session.getSnapshot();
      if (state.document?.sourceName !== `${activePractice.id}.musicxml`) {
        synth.stop(); setAccompanying(false); setActivePractice(null); return;
      }
      if (previousHand !== state.preferences.handFocus) { previousHand = state.preferences.handFocus; synth.stop(); setAccompanying(false); }
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        const snapshot = session.getSnapshot();
        if (snapshot.document?.sourceName !== `${activePractice.id}.musicxml`) return;
        const mode = runtime.getSnapshot().mode;
        const rhythmState = rhythm.getSnapshot();
        const matched = new Map<string, Set<number>>();
        if (mode === "rhythm") for (const e of rhythmState.evaluations) if (e.type === "attack" && e.pitchResult === "correct" && e.expectedEventId) {
          const keys = matched.get(e.expectedEventId) ?? new Set<number>(); keys.add(e.midiNumber); matched.set(e.expectedEventId, keys);
        }
        void library.progress(activePractice.id, { at: Date.now(), hand: snapshot.preferences.handFocus, mode,
          measure: snapshot.position?.measureIndex ?? 0,
          completedEvents: mode === "learning" ? learning.getSnapshot().counters.completedEvents : snapshot.visibleTimeline.filter(e => matched.get(e.id)?.size === e.midiNumbers.length).length,
          noteAccuracy: mode === "learning" ? learning.getSnapshot().counters.accuracy : rhythmState.counters.noteAccuracy,
          rhythmScore: mode === "rhythm" ? rhythmState.counters.rhythmScore : null, durationScore: mode === "rhythm" ? rhythmState.counters.durationScore : null,
        }).catch(e => setError(`No se pudo guardar el progreso: ${message(e)}`));
      }, 300);
    };
    const unsub = session.subscribe(persist);
    const unsubLearning = learning.subscribe(persist);
    const unsubRhythm = rhythm.subscribe(persist);
    return () => { unsub(); unsubLearning(); unsubRhythm(); clearTimeout(timer); };
  }, [activePractice, session, library, learning, rhythm, runtime, synth]);

  function open(next: "create" | "library") {
    synth.stop(); setAccompanying(false); if (session.getSnapshot().isPlaying) session.togglePlayback(); learning.setPaused(true); rhythm.pause();
    changeView(next); setError(""); void refresh().catch(e => setError(message(e)));
    if (next === "create") void checkHealth();
    if (next === "create" && !source) {
      const id = recall("source");
      setUrl(recall("url") ?? "");
      if (id) void api<AudioSource>(`sources/${id}`).then(acceptSource).catch(e => setError(message(e)));
    }
  }
  async function upload(file: File) {
    if (operation.current) return;
    operation.current = true; setPollingPaused(false);
    setError(""); setBusy(true);
    try {
      if (!file.size || file.size > 100 * 1024 * 1024) throw new Error("Selecciona un archivo de audio o vídeo de hasta 100 MB.");
      const response = await fetch(`/api/audio/sources?name=${encodeURIComponent(file.name)}${url ? `&provenance=${encodeURIComponent(url)}` : ""}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      acceptSource(value);
    } catch (e) { setError(message(e)); } finally { operation.current = false; setBusy(false); }
  }
  async function resolveUrl() {
    if (operation.current) return;
    operation.current = true; setPollingPaused(false);
    setBusy(true); setError(""); remember("url", url);
    try { acceptSource(await api<AudioSource>("sources/url", { url, sourceType })); }
    catch (e) { setError(message(e)); } finally { operation.current = false; setBusy(false); }
  }
  async function sourceAction(action: "cancel" | "retry" | "acquire") {
    if (!source || operation.current) return;
    operation.current = true; setBusy(true); setError(""); setPollingPaused(false);
    try { acceptSource(await api<AudioSource>(`sources/${source.id}/${action}`, action === "acquire" ? { start, end, trackIndex } : {})); }
    catch (e) { setError(message(e)); } finally { operation.current = false; setBusy(false); }
  }
  async function create() {
    if (!source || busy) return;
    setBusy(true); setError("");
    try {
      const value = await api<AudioJob>("jobs", { sourceId: source.id, title, instruments, retainAudio: retain, start: whole ? 0 : start, end: whole ? source.duration : end, config: { onset_threshold: threshold } });
      failedSaves.current.delete(value.id);
      activeJob.current = value.id; remember("job", value.id); setJobs(j => [value, ...j.filter(x => x.id !== value.id)]);
      const existing = await library.get(value.id);
      if (existing) { setSong(existing); changeView("review"); }
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function exportLibraryBackup() {
    if (backupBusy) return;
    setBackupBusy(true); setBackupNotice("Preparando copia y recuperando los audios disponibles…"); setError("");
    try { downloadBlob(await library.backup(setBackupNotice), "piano-trainer-biblioteca.json"); }
    catch (cause) { setBackupNotice(""); setError(message(cause)); }
    finally { setBackupBusy(false); }
  }
  async function practice(value: TranscribedSong) {
    synth.stop(); audio.current?.pause(); setAccompanying(false);
    await session.importFile(new File([value.musicXml], `${value.id}.musicxml`, { type: "application/xml" }));
    if (session.getSnapshot().importError) { setError("No se pudo abrir la partitura para practicar. El borrador se conserva."); return; }
    setActivePractice(value); onPracticeSong?.(value); changeView(null); learning.setPaused(false);
    await library.progress(value.id, { at: Date.now(), hand: session.getSnapshot().preferences.handFocus, mode: runtime.getSnapshot().mode, measure: 0, completedEvents: 0 });
  }
  const selectedDuration = whole ? (source?.duration ?? 0) : end - start;
  let youtube = false;
  try { youtube = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com"].includes(new URL(url).hostname); } catch { /* incomplete input */ }
  const unavailable = youtube && health !== null && !health.provider.available;
  return <div className={styles.studio}>
    <nav hidden={initialView !== null} className={styles.nav} aria-label="Piano Trainer">
      <button aria-pressed={view === null} onClick={() => { changeView(null); learning.setPaused(false); }}>Práctica</button>
      <button aria-pressed={view === "create"} onClick={() => open("create")}>Crear partitura</button>
      <button aria-pressed={view === "library"} onClick={() => open("library")}>Mi biblioteca</button>
    </nav>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {view === null && activePractice && <div className={styles.row}>
      <button onClick={() => { setSong(activePractice); changeView("review"); }}>Revisar esta partitura</button>
      <button onClick={() => {
        if (accompanying) { synth.stop(); setAccompanying(false); return; }
        const snapshot = session.getSnapshot(); const focus = snapshot.preferences.handFocus;
        if (focus === "both") { setError("Elige derecha o izquierda para escuchar la otra mano."); return; }
        const from = snapshot.expectedEvent?.onsetBeats ?? 0;
        setAccompanying(true);
        void synth.play(activePractice.notation, focus === "right" ? "left" : "right", from, activePractice.notation.lengthBeats, false, () => {}, runtime.getSnapshot().preferences.speedPercent).catch(e => setError(message(e)));
      }}>{accompanying ? "Detener acompañamiento" : "Escuchar la otra mano"}</button>
      <span className={styles.muted}>Acompañamiento libre desde la posición actual; no entra al evaluador.</span>
    </div>}
    {view === "create" && <section className={styles.panel} aria-label="Crear partitura desde audio">
      <p className="eyebrow">De la canción al piano · procesamiento local</p><h2>¿Qué canción quieres aprender?</h2>
      <fieldset className={styles.sourceChoice}><legend>Importar una fuente</legend>
        <label className={styles.file}>Subir audio o vídeo<input aria-label="Subir audio o vídeo" type="file" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ""; }} /></label>
        <p className={styles.muted}>El contenido se inspecciona en el servidor: una extensión desconocida no impide abrir un contenedor válido.</p>
        <div className={styles.row} role="group" aria-label="Tipo de enlace"><button type="button" aria-pressed={sourceType === "direct"} onClick={() => setSourceType("direct")}>URL directa de audio o vídeo</button><button type="button" aria-pressed={sourceType === "platform"} onClick={() => setSourceType("platform")}>Enlace de plataforma</button></div>
        <div className={styles.row}><label className={styles.input}>Enlace de la canción<input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder={sourceType === "direct" ? "https://ejemplo.org/mi-video.mp4" : "Enlace individual de YouTube, Vimeo o SoundCloud"} /></label><button disabled={busy || checking || source?.status === "preparing" || !url.trim()} onClick={() => unavailable ? setDiagnostics(true) : void resolveUrl()}>{unavailable ? "Revisar configuración" : "Obtener audio del enlace"}</button></div>
        <p className={styles.muted}>{sourceType === "direct" ? "Una URL directa se descarga completa con un máximo de 100 MB, antes de inspeccionar sus pistas. No se admiten páginas ni manifiestos HLS/DASH." : "YouTube, Vimeo y SoundCloud: una obra pública por enlace, cuando la plataforma ofrece un archivo de audio o vídeo HTTP compatible. Algunas fuentes sólo ofrecen manifiestos o exigen acceso restringido; se explicará el motivo y podrás subir tu archivo."}</p>
      </fieldset>
      <p className={styles.muted}>Se comprueban acceso, duración, pistas y audio antes de transcribir. Utiliza fuentes propias o cuyo procesamiento esté permitido; la disponibilidad del proveedor no concede derechos sobre el contenido.</p>
      {unavailable && <p role="status">Falta una dependencia: {health.provider.missing.join(", ")}. Ejecuta npm run audio:setup.</p>}
      <details open={diagnostics} onToggle={e => setDiagnostics(e.currentTarget.open)}><summary>Diagnóstico de importación</summary>
        <p>{checking ? "Comprobando componentes…" : health?.provider.status ?? "Servicio sin comprobar"}</p>
        <button disabled={checking} onClick={() => void checkHealth()}>Reintentar comprobación</button>
        <pre>{JSON.stringify({ provider: health?.provider, transcriptionReady: health?.ready, jobId: source?.id, stage: source?.stage, lastCompletedStage: source?.lastCompletedStage, duration: source?.duration, bytes: source?.bytes, errorCode: source?.errorCode, cause: source?.diagnostic }, null, 2)}</pre>
      </details>

      <p className={styles.muted}>Hasta 100 MB y 2 horas de duración original; máximo 3 minutos por transcripción. Una fuente de más de 10 minutos o con varias pistas requiere elegir pista y fragmento antes de extraer audio. MP4, WebM, MOV, MKV, AVI, WAV, MP3, FLAC, M4A/AAC y Ogg/Opus con códecs compatibles. No hace falta que el navegador pueda mostrar el vídeo: se previsualiza el audio extraído.</p>
      {busy && <p role="status">Enviando la fuente al servicio de este equipo…</p>}
      {source && <div className={styles.card}>
        <strong>{source.title}</strong><p role="status">{source.stage}</p>
        {source.error && <p role="alert" className={styles.error}>{source.error}</p>}
        {pollingPaused && <p role="alert">No se puede consultar el trabajo. <button onClick={() => { setPollingPaused(false); setError(""); }}>Recuperar estado</button></p>}
        {["preparing", "awaiting_selection"].includes(source.status) && <button disabled={busy} onClick={() => void sourceAction("cancel")}>Cancelar adquisición</button>}
        {["failed", "cancelled", "interrupted"].includes(source.status) && source.kind !== "file" && <button disabled={busy} onClick={() => void sourceAction("retry")}>Reintentar adquisición</button>}
        {source.status === "awaiting_selection" && <>
          <p>Duración de la fuente: {source.originalDuration?.toFixed(1)} s. Selecciona hasta 180 segundos antes de obtener el audio.</p>
          {(source.audioTracks?.length ?? 0) > 1 && <label>Pista de audio<select aria-label="Pista de audio" value={trackIndex} onChange={event => setTrackIndex(Number(event.target.value))}>{source.audioTracks?.map((track, index) => <option key={track.index} value={track.index}>Pista {index + 1} · {track.title || track.language || "sin etiqueta"} · {track.codec} · {track.channels} canal{track.channels === 1 ? "" : "es"}</option>)}</select></label>}
          {source.kind === "file" || source.kind === "direct" ? <p className={styles.muted}>El archivo original permanece en el servidor. Sólo se decodificará la pista y el intervalo elegidos; no el vídeo completo.</p> : <p className={styles.muted}>Se intentará obtener sólo el fragmento. La descarga sigue limitada a 100 MB; si la fuente no permite saltar al intervalo sin exceder ese presupuesto, la adquisición se detendrá.</p>}
          <div className={styles.row}>
            <label>Inicio en la fuente (segundos)<input type="number" min={0} max={source.originalDuration} step={.1} value={start} onChange={e => setStart(Number(e.target.value))} /></label>
            <label>Final en la fuente (segundos)<input type="number" min={0} max={source.originalDuration} step={.1} value={end} onChange={e => setEnd(Number(e.target.value))} /></label>
          </div>
          <p>Se obtendrá el intervalo {start.toFixed(1)}–{end.toFixed(1)} s del original.</p>
          <button disabled={busy || start < 0 || end <= start || end - start > 180 || end > (source.originalDuration ?? 0)} onClick={() => void sourceAction("acquire")}>Obtener fragmento</button>
        </>}
        {source.status === "ready" && <>
          {source.audioTracks && <p className={styles.muted}>Audio comprobado · {source.format} · {source.audioTracks.find(track => track.index === source.selectedTrackIndex)?.codec}{source.audioTracks.length > 1 ? ` · pista ${source.audioTracks.findIndex(track => track.index === source.selectedTrackIndex) + 1} de ${source.audioTracks.length}` : ""}</p>}
          <label>Título de la partitura<input value={title} maxLength={200} onChange={e => setTitle(e.target.value)} /></label>
          <audio ref={audio} controls src={`/api/audio/sources/${source.id}/audio`} aria-label="Vista previa del audio" onTimeUpdate={() => { if (!whole && audio.current && !audio.current.paused && audio.current.currentTime >= end) audio.current.pause(); }} />
          <div className={styles.row}><label>Contenido<select value={instruments} onChange={e => setInstruments(e.target.value)}><option value="piano">Piano solo</option><option value="mixture">Varios instrumentos</option></select></label><label>Selección<select value={whole ? "whole" : "fragment"} onChange={e => setWhole(e.target.value === "whole")}><option value="whole">Canción completa</option><option value="fragment">Fragmento</option></select></label>
          {!whole && <><label>Inicio (segundos)<input className={styles.number} type="number" min={0} max={source.duration} step={.1} value={start} onChange={e => setStart(Number(e.target.value))} /></label><label>Final (segundos)<input className={styles.number} type="number" min={0} max={source.duration} step={.1} value={end} onChange={e => setEnd(Number(e.target.value))} /></label></>}
          <button onClick={() => { if (audio.current) { audio.current.currentTime = whole ? 0 : start; void audio.current.play().catch(e => setError(message(e))); } }}>Reproducir fragmento</button></div>
          <p>Duración seleccionada: {selectedDuration.toFixed(1)} s · original: {source.duration?.toFixed(1)} s.</p>
          {source.requestedFragment && <p>Audio obtenido de la fuente: {source.requestedFragment.start.toFixed(1)}–{source.requestedFragment.end.toFixed(1)} s. La partitura conservará ese desplazamiento.</p>}
          {selectedDuration > 180 && <p className={styles.notice}>Elige «Fragmento» y un intervalo de hasta 180 segundos para transcribir.</p>}
          {instruments === "mixture" && <p className={styles.notice}>La separación de piano y la adaptación no están implementadas. Conservamos el audio para comparar o elegir otro fragmento. Para transcribir, utiliza una interpretación de piano solo.</p>}
          <details><summary>Opciones avanzadas</summary><div className={styles.row}><label className={styles.check}><input type="checkbox" checked={retain} onChange={e => setRetain(e.target.checked)} />Conservar también el fragmento en la biblioteca del navegador</label><label>Detección de ataques<select value={threshold} onChange={e => setThreshold(Number(e.target.value))}><option value={.5}>Normal</option><option value={.65}>Menos notas débiles</option><option value={.35}>Más notas débiles</option></select></label><p className={styles.muted}>El servicio local conserva fuentes y resultados para recuperar trabajos. No se envían canciones a servicios de transcripción.</p></div></details>
          <button className={styles.primary} disabled={busy || instruments !== "piano" || selectedDuration <= 0 || selectedDuration > 180 || (!whole && (start < 0 || end > (source.duration ?? 0)))} onClick={() => void create()}>Crear partitura</button>
        </>}
      </div>}
      {stage && <p role="status">{stage}</p>}
      {jobs.length > 0 && <div className={styles.cards}>{jobs.slice(0, 10).map(job => <article key={job.id} className={styles.card}>
        <strong>{job.source.title} · {job.start.toFixed(1)}–{job.end.toFixed(1)} s</strong><p role="status">{job.stage}</p>
        {job.error && <p className={styles.error}>{job.error}</p>}
        <div className={styles.row}>{["queued", "running"].includes(job.status) && <button onClick={() => void api<AudioJob>(`jobs/${job.id}/cancel`, {}).then(value => setJobs(j => j.map(x => x.id === value.id ? value : x))).catch(e => setError(message(e)))}>Cancelar</button>}
        {["failed", "cancelled", "interrupted"].includes(job.status) && <button onClick={() => { activeJob.current = job.id; remember("job", job.id); void api<AudioJob>(`jobs/${job.id}/retry`, {}).then(value => setJobs(j => j.map(x => x.id === value.id ? value : x))).catch(e => setError(message(e))); }}>Reintentar</button>}
        {job.status === "completed" && <button onClick={() => { failedSaves.current.delete(job.id); activeJob.current = job.id; remember("job", job.id); void library.get(job.id).then(value => { if (value) { setSong(value); changeView("review"); } }); }}>Revisar / reintentar guardado</button>}</div>
      </article>)}</div>}
    </section>}
    {view === "library" && <section className={styles.panel} aria-label="Biblioteca local"><h2>Mi biblioteca</h2><p className={styles.muted}>Canciones y revisiones guardadas en este navegador. Exporta una copia para trasladarlas a otro equipo.</p>
      <div className={styles.row}><button disabled={backupBusy} onClick={() => void exportLibraryBackup()}>Copia de transcripciones</button><label>Restaurar copia<input type="file" accept=".json" onChange={e => { const file = e.target.files?.[0]; if (file) void library.restore(file, setBackupNotice).then(refresh).catch(e => setError(message(e))); e.target.value = ""; }} /></label></div>
      {backupNotice && <p role="status">{backupNotice}</p>}
      {!songs.length && <p>Aún no hay canciones guardadas. Crea una partitura para empezar.</p>}
      <div className={styles.cards}>{songs.map(value => <article className={styles.card} key={value.id}><h3>{value.title}</h3><p>{statusNames[value.status]} · {value.notation.notes.length} notas</p><p className={styles.muted}>{value.fragment.start.toFixed(1)}–{value.fragment.end.toFixed(1)} s{value.practice ? ` · última práctica: compás ${value.practice.measure + 1}` : ""}</p><div className={styles.row}>
        <button onClick={() => { setSong(value); changeView("review"); }}>Escuchar · Revisar</button><button onClick={() => void practice(value).catch(e => setError(message(e)))}>Practicar</button><button onClick={() => downloadBlob(new Blob([value.musicXml], { type: "application/xml" }), `${value.title}.musicxml`)}>Exportar MusicXML</button><button onClick={() => downloadBlob(new Blob([new Uint8Array(value.midi)], { type: "audio/midi" }), `${value.title}.mid`)}>Exportar MIDI</button>
      </div></article>)}</div>
    </section>}
    {view === "review" && song && <SongReview key={song.id} song={song} library={library} onSaved={value => { setSong(value); void refresh().catch(e => setError(message(e))); }} onPractice={value => void practice(value).catch(e => setError(message(e)))} />}
  </div>;
}
