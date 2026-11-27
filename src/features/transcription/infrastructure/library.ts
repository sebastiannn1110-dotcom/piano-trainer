import { getDatabase, type PianoTrainerDatabase } from "@/core/storage/database";
import { parseMusicXml } from "@/features/score/infrastructure/musicxml-parser";
import { buildExpectedTimeline } from "@/features/score/domain/expected-event";
import { deriveNotation, assignNotationVoices, toMidi, toMusicXml, validateNotation } from "../domain/notation";
import type { AudioJob, AudioSource, Notation, TranscribedSong } from "../domain/types";

const MAX_BACKUP_BYTES = 150 * 1024 * 1024;

/** Acquisition paths are not portable; playback uses the embedded Blob or this origin's API. */
export function portableAudioSource(source: AudioSource): AudioSource {
  const portable = { ...source };
  delete portable.localFile;
  delete portable.diagnostic;
  for (const field of ["url", "originalUrl"] as const) {
    const value = portable[field];
    if (!value) continue;
    try {
      const url = new URL(value);
      const host = url.hostname.toLowerCase();
      if (!["https:", "http:"].includes(url.protocol) || host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127\./.test(host) || host === "0.0.0.0") delete portable[field];
    } catch {
      // Relative worker/file paths only identify a source on the old installation.
      delete portable[field];
    }
  }
  return portable;
}

async function backupServerAudio(id: string): Promise<Blob> {
  if (!/^[a-f0-9-]{16,64}$/.test(id)) throw new Error("El audio no tiene un identificador válido.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`/api/audio/jobs/${encodeURIComponent(id)}/audio`, { signal: controller.signal, credentials: "same-origin" });
    if (!response.ok || !response.body) throw new Error("El audio ya no está disponible en este servidor.");
    const type = response.headers.get("content-type") ?? "";
    if (!type.startsWith("audio/") && type !== "application/octet-stream") throw new Error("El servidor no devolvió audio.");
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BACKUP_BYTES) { await reader.cancel(); throw new Error("El audio supera el límite de la copia."); }
      chunks.push(new Uint8Array(chunk.value));
    }
    if (bytes === 0) throw new Error("El audio está vacío.");
    return new Blob(chunks, { type });
  } finally { clearTimeout(timeout); }
}

export class SongLibrary {
  constructor(private readonly database: PianoTrainerDatabase = getDatabase()) {}
  list() { return this.database.songs.orderBy("updatedAt").reverse().toArray(); }
  get(id: string) { return this.database.songs.get(id); }
  async capture(job: AudioJob, audio?: Blob, onStage?: (stage: string) => void): Promise<TranscribedSong> {
    if (job.status !== "completed" || !job.result?.notes.length) throw new Error("El trabajo no tiene un resultado válido.");
    const existing = await this.get(job.id);
    if (existing) return existing;
    onStage?.("Proponiendo manos");
    const notation = deriveNotation(job.result.notes, job.end - job.start);
    onStage?.("Construyendo partitura");
    const musicXml = toMusicXml(job.source.title, notation);
    onStage?.("Validando resultado");
    const score = parseMusicXml(musicXml, { sourceName: "transcription.musicxml" });
    if (!buildExpectedTimeline(score).length || score.warnings.length) throw new Error("La partitura generada no es compatible. Se conservan el audio y los eventos para reintentar.");
    const now = Date.now();
    const song: TranscribedSong = { id: job.id, title: job.source.title, createdAt: now, updatedAt: now, status: "pending",
      source: job.source, fragment: { start: job.start + (job.source.offset ?? 0), end: job.end + (job.source.offset ?? 0) }, original: job.result,
      originalNotation: structuredClone(notation), notation, versions: [], musicXml, midi: toMidi(notation), audio };
    // Both Strict Mode and concurrent tabs converge on a single content-derived identity.
    onStage?.("Guardando borrador");
    return this.database.transaction("rw", this.database.songs, async () => {
      const current = await this.get(job.id);
      if (current) return current;
      await this.database.songs.add(song);
      return song;
    });
  }
  async revise(song: TranscribedSong, notation: Notation, title: string, status = song.status) {
    notation = assignNotationVoices(notation);
    const xml = toMusicXml(title, notation);
    const parsed = parseMusicXml(xml, { sourceName: "revision.musicxml" });
    if (parsed.warnings.length || !buildExpectedTimeline(parsed).length) throw new Error("La revisión contiene notación incompatible; no se guardó.");
    const updated: TranscribedSong = { ...song, title, status, notation, musicXml: xml, midi: toMidi(notation), updatedAt: Date.now(),
      versions: [...song.versions, { at: Date.now(), notation: song.notation, title: song.title }] };
    await this.database.songs.put(updated);
    return updated;
  }
  async progress(id: string, practice: NonNullable<TranscribedSong["practice"]>) {
    await this.database.transaction("rw", this.database.songs, async () => {
      const current = await this.get(id);
      if (current?.practice && current.practice.at > practice.at) return;
      await this.database.songs.update(id, { practice, status: "learning", updatedAt: Date.now() });
    });
  }
  async backup(onNotice?: (message: string) => void): Promise<Blob> {
    const songs = await this.list();
    const records = [];
    const missingAudio: string[] = [];
    let totalEncodedBytes = 0;
    // Sequential acquisition bounds server and browser memory during export.
    for (const song of songs) {
      let audioBase64: string | undefined;
      let audio = song.audio;
      if (!audio) {
        try { audio = await backupServerAudio(song.id); }
        catch { missingAudio.push(song.title); }
      }
      if (audio) {
        totalEncodedBytes += Math.ceil(audio.size / 3) * 4;
        if (totalEncodedBytes > MAX_BACKUP_BYTES) throw new Error("La copia con audio supera 150 MB. Exporta las partituras por separado y conserva los fragmentos de audio antes del traslado.");
        const bytes = new Uint8Array(await audio.arrayBuffer());
        const chunks: string[] = [];
        for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
        audioBase64 = btoa(chunks.join(""));
      }
      records.push({ ...song, source: portableAudioSource(song.source), audio: undefined, audioBase64 });
    }
    const warning = missingAudio.length > 0 ? `Copia preparada con notas, revisiones y progreso. ${missingAudio.length} canción(es) no incluyen audio porque el fragmento no está guardado ni disponible en el servidor; conserva esos audios por separado antes de cambiar de equipo.` : `Copia preparada: ${songs.length} canción(es) con su audio, revisiones y progreso.`;
    const blob = new Blob([JSON.stringify({ schema: "piano-trainer-audio-1", songs: records, missingAudio })], { type: "application/json" });
    if (blob.size > MAX_BACKUP_BYTES) throw new Error("La copia supera 150 MB y no se puede restaurar completa. Conserva las partituras y los audios por separado.");
    onNotice?.(warning);
    return blob;
  }
  async restore(file: File, onNotice?: (message: string) => void): Promise<number> {
    if (file.size > 150 * 1024 * 1024) throw new Error("La copia supera 150 MB.");
    const backup = JSON.parse(await file.text());
    if (backup.schema !== "piano-trainer-audio-1" || !Array.isArray(backup.songs) || backup.songs.length > 5000) throw new Error("Formato de copia no compatible.");
    const songs: TranscribedSong[] = backup.songs.map((record: TranscribedSong & { audioBase64?: string }) => {
      if (!/^[a-f0-9-]{16,64}$/.test(record.id) || typeof record.title !== "string" || record.title.length > 500
        || !record.source || !record.fragment || !record.original || !Array.isArray(record.original.notes)
        || record.original.notes.length > 12000 || !Array.isArray(record.versions) || record.versions.length > 10000) throw new Error("La copia contiene una canción inválida.");
      validateNotation(record.notation); validateNotation(record.originalNotation);
      record.versions.forEach(v => validateNotation(v.notation));
      const { audioBase64, ...song } = record;
      return { ...song, source: portableAudioSource(song.source), audio: audioBase64 ? new Blob([Uint8Array.from(atob(audioBase64), c => c.charCodeAt(0))], { type: "audio/wav" }) : undefined,
        musicXml: toMusicXml(record.title, record.notation), midi: toMidi(record.notation) };
    });
    let count = 0;
    await this.database.transaction("rw", this.database.songs, async () => {
      for (const song of songs) if (!await this.get(song.id)) { await this.database.songs.add(song); count++; }
    });
    const missing = songs.filter(song => !song.audio).length;
    onNotice?.(`Se añadieron ${count} canción(es); tus cambios actuales se conservaron.${missing ? ` ${missing} canción(es) de la copia no incluyen audio. Sus notas y revisiones están disponibles; el audio original necesitaría el servidor anterior o un archivo conservado.` : " El audio incluido está guardado en este navegador."}`);
    return count;
  }
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
