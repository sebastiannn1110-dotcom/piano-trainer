import { Blob as NativeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import Dexie from "dexie";
import { PianoTrainerDatabase } from "@/core/storage/database";
import { SongLibrary, portableAudioSource } from "./library";
import type { AudioJob } from "../domain/types";
let database: PianoTrainerDatabase;
const job: AudioJob = { id: "a".repeat(64), source: { id: "b".repeat(32), title: "Do Re Mi", kind: "file", status: "ready", stage: "Audio disponible", duration: 4 }, start: 0, end: 4, status: "completed", stage: "Listo", result: { notes: [{ id: "a", midi: 60, start: .5, end: 1, velocity: 80, sourceTrack: "mono" }], engine: { name: "fixture", version: "1", model: "test", modelSha256: "test", weightsSource: "test", license: "CC0", runtime: "test", config: {} }, elapsedSeconds: 1 } };
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); database = new PianoTrainerDatabase(`audio-${crypto.randomUUID()}`); });
afterEach(async () => { await database.delete(); vi.unstubAllGlobals(); });
describe("durable transcription library", () => {
  it("restores more than 100 personal songs independently of the included learning catalogue", async () => {
    const library = new SongLibrary(database);
    const original = await library.capture({ ...job, source: { ...job.source, kind: "platform", platform: "vimeo", offset: 30, selectedTrackIndex: 2, audioTracks: [{ index: 2, codec: "aac", channels: 1, sampleRate: 22050, language: "", title: "Piano", default: true }] } });
    const records = Array.from({ length: 101 }, (_, index) => ({ ...original, id: (index + 1).toString(16).padStart(32, "0"), title: `Importación personal ${index + 1}`, audio: undefined }));
    const text = JSON.stringify({ schema: "piano-trainer-audio-1", songs: records });
    const file = { size: text.length, text: async () => text } as File;
    expect(await library.restore(file)).toBe(101);
    expect(await library.restore(file)).toBe(0);
    expect(await library.list()).toHaveLength(102);
    expect((await library.get(records[0]!.id))?.source).toEqual(original.source);
    expect((await library.get(job.id))?.title).toBe("Do Re Mi");
  });

  it("embeds same-origin server audio in export and restores it with corrections and progress", async () => {
    vi.stubGlobal("Blob", NativeBlob);
    const fetchAudio = vi.fn(async () => new Response(new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]), { headers: { "content-type": "audio/wav" } }));
    vi.stubGlobal("fetch", fetchAudio);
    const library = new SongLibrary(database);
    const original = await library.capture({ ...job, source: { ...job.source, localFile: "/old-machine/audio.wav", url: "http://localhost:8767/jobs/old/audio" } });
    const notation = structuredClone(original.notation); notation.notes[0]!.hand = "left"; notation.notes[0]!.midi = 62;
    await library.revise(original, notation, "Revisión transportable", "reviewed");
    await library.progress(job.id, { at: 12, hand: "left", mode: "learning", measure: 2, completedEvents: 7 });
    const notice = vi.fn();
    const backup = await library.backup(notice);
    expect(fetchAudio).toHaveBeenCalledWith(`/api/audio/jobs/${job.id}/audio`, expect.objectContaining({ credentials: "same-origin", signal: expect.any(AbortSignal) }));
    const text = await backup.text();
    expect(text).not.toContain("localhost");
    expect(text).not.toContain("old-machine");
    expect(notice).toHaveBeenCalledWith(expect.stringContaining("con su audio"));
    const restoredDatabase = new PianoTrainerDatabase(`audio-restore-${crypto.randomUUID()}`);
    try {
      const restoredLibrary = new SongLibrary(restoredDatabase);
      expect(await restoredLibrary.restore({ size: backup.size, text: async () => text } as File)).toBe(1);
      const song = await restoredLibrary.get(job.id);
      expect(song?.audio?.size).toBe(8);
      expect(song?.notation.notes[0]?.midi).toBe(62);
      expect(song?.notation.notes[0]?.hand).toBe("left");
      expect(song?.versions).toHaveLength(1);
      expect(song?.practice?.completedEvents).toBe(7);
      expect(song?.original.notes[0]?.midi).toBe(60);
      expect(await restoredLibrary.restore({ size: backup.size, text: async () => text } as File)).toBe(0);
    } finally { await restoredDatabase.delete(); }
  });

  it("keeps a usable score backup and explicitly reports unavailable audio", async () => {
    vi.stubGlobal("Blob", NativeBlob);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("worker unavailable", { status: 503 })));
    const library = new SongLibrary(database); await library.capture(job);
    const notice = vi.fn();
    const backup = await library.backup(notice);
    const contents = JSON.parse(await backup.text());
    expect(contents.songs[0].musicXml).toContain("score-partwise");
    expect(contents.missingAudio).toEqual([job.source.title]);
    expect(notice).toHaveBeenCalledWith(expect.stringContaining("no incluyen audio"));
  });

  it("removes obsolete local references while preserving public provenance", () => {
    const source = { ...job.source, kind: "youtube" as const, url: "https://www.youtube.com/watch?v=source", originalUrl: "http://127.0.0.1:8767/private.wav", localFile: "/old/audio.wav" };
    expect(portableAudioSource(source)).toEqual({ ...job.source, kind: "youtube", url: source.url });
    expect(source.localFile).toBe("/old/audio.wav");
  });

  it("retains the original video offset while notation stays relative to the fragment", async () => {
    const library = new SongLibrary(database);
    const song = await library.capture({ ...job, source: { ...job.source, kind: "youtube", offset: 40, originalDuration: 500 }, start: 1, end: 4 });
    expect(song.fragment).toEqual({ start: 41, end: 44 });
    expect(song.original.notes[0]?.start).toBe(.5);
    expect(song.musicXml).toContain("score-partwise");
    expect((await library.get(song.id))?.source.offset).toBe(40);
  });
  it("upgrades the original v1 database without losing MIDI preferences", async () => {
    const old = new Dexie(database.name);
    old.version(1).stores({ settings: "&key, updatedAt, schemaVersion" });
    await old.table("settings").put({ key: "midi.input.preference", value: { name: "Digital Piano" }, updatedAt: 1, schemaVersion: 1 });
    old.close();
    await database.open();
    expect((await database.settings.get("midi.input.preference"))?.value).toEqual({ name: "Digital Piano" });
    expect(await new SongLibrary(database).list()).toEqual([]);
  });
  it("deduplicates concurrent Strict Mode captures and reloads across repository instances", async () => {
    const library = new SongLibrary(database);
    await Promise.all([library.capture(job), library.capture(job)]);
    expect(await new SongLibrary(database).list()).toHaveLength(1);
    expect((await library.get(job.id))?.original.notes).toEqual(job.result?.notes);
  });
  it("keeps originals, original draft and every revision separate", async () => {
    const library = new SongLibrary(database); const first = await library.capture(job);
    const notation = structuredClone(first.notation); notation.notes[0]!.hand = "left"; notation.notes[0]!.midi = 62;
    const revised = await library.revise(first, notation, "Corregida", "reviewed");
    expect(revised.original.notes[0]?.midi).toBe(60);
    expect(revised.originalNotation.notes[0]?.midi).toBe(60);
    expect(revised.versions[0]?.notation.notes[0]?.midi).toBe(60);
    expect(revised.notation.notes[0]?.midi).toBe(62);
    expect((await library.get(job.id))?.status).toBe("reviewed");
  });
  it("does not replace an existing correction when the server result is polled again", async () => {
    const library = new SongLibrary(database); const first = await library.capture(job);
    await library.revise(first, first.notation, "Mi título");
    expect((await library.capture(job)).title).toBe("Mi título");
  });
  it("never publishes cancelled or empty jobs", async () => {
    const library = new SongLibrary(database);
    await expect(library.capture({ ...job, status: "cancelled" })).rejects.toThrow();
    await expect(library.capture({ ...job, result: { ...job.result!, notes: [] } })).rejects.toThrow();
    expect(await library.list()).toHaveLength(0);
  });
  it("saves practice progress without treating processed as mastered", async () => {
    const library = new SongLibrary(database); await library.capture(job);
    await library.progress(job.id, { at: 1, hand: "right", mode: "learning", measure: 2, completedEvents: 3 });
    expect((await library.get(job.id))?.status).toBe("learning");
    expect((await library.get(job.id))?.practice?.hand).toBe("right");
  });
});
