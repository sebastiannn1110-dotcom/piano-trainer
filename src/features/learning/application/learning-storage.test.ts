import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PianoTrainerDatabase } from "@/core/storage/database";
import { SongLibrary } from "@/features/transcription/infrastructure/library";
import type { AudioJob } from "@/features/transcription/domain/types";
import { NOTATION_PREFERENCES_KEY } from "@/features/notation/domain/notation-preferences";
import {
  PERSONAL_TARGET_ID, PERSONAL_TARGET_TITLE, exportLearningBackup, restoreLearningBackup, listImportedScores, readLearningState,
  saveCheckpoint, saveImportedScore, saveSessionMinutes, toggleLearningFavorite,
  type LearningCheckpoint,
} from "./learning-storage";

let database: PianoTrainerDatabase;
const xml = readFileSync("public/scores/do-re-mi.musicxml", "utf8");
const checkpoint: LearningCheckpoint = {
  songId: "learning-01-five-notes", hand: "right", measure: 2, eventIndex: 8,
  tempo: 60, speedPercent: 100, completedEvents: 8, totalEvents: 20,
  accuracy: .8, errors: 2, mode: "learning", runId: "visit-1:practice-1", completed: false,
};
beforeEach(() => { database = new PianoTrainerDatabase(`learning-tests-${crypto.randomUUID()}`); });
afterEach(async () => { await database.delete(); });

describe("learning progress without destructive migrations", () => {
  it("preserves estimated acoustic and mixed history through backup without treating older MIDI data as invalid", async () => {
    await saveCheckpoint({...checkpoint,inputSource:"microphone",at:100},database);
    await saveCheckpoint({...checkpoint,inputSource:"mixed",runId:"mixed-run",at:200},database);
    const blob=await exportLearningBackup(database);
    const text=await blob.text();
    const restored=new PianoTrainerDatabase(`acoustic-restore-${crypto.randomUUID()}`);
    try {
      await restoreLearningBackup({size:blob.size,text:async()=>text},restored);
      expect((await readLearningState(restored)).history.map(item=>item.inputSource)).toEqual(["mixed","microphone"]);
      await saveCheckpoint({...checkpoint,runId:"legacy",at:300},restored);
      expect((await readLearningState(restored)).last?.inputSource).toBeUndefined();
    } finally {await restored.delete();}
  });

  it("reads an empty route without inserting included songs, even on repeated visits", async () => {
    expect((await readLearningState(database)).last).toBeNull();
    await readLearningState(database);
    expect(await database.settings.count()).toBe(0);
    expect(await database.songs.count()).toBe(0);
  });

  it("preserves legacy MIDI settings and imported audio, notation, corrections and progress", async () => {
    await database.settings.put({ key: "midi.input.preference", value: { id: "digital-piano", name: "Digital Piano" }, updatedAt: 1, schemaVersion: 1 });
    const job: AudioJob = {
      id: "a".repeat(64), source: { id: "b".repeat(32), title: "Mi canción anterior", kind: "file", status: "ready", stage: "Audio disponible", duration: 4 },
      start: 0, end: 4, status: "completed", stage: "Listo",
      result: { notes: [{ id: "n", midi: 60, start: .5, end: 1, velocity: 80, sourceTrack: "mono" }], engine: { name: "fixture", version: "1", model: "test", modelSha256: "test", weightsSource: "test", license: "CC0", runtime: "test", config: {} }, elapsedSeconds: 1 },
    };
    const library = new SongLibrary(database);
    const previous = await library.capture(job, new Blob(["audio previo"]));
    const notation = structuredClone(previous.notation);
    notation.notes[0]!.hand = "left";
    await library.revise(previous, notation, "Mi corrección", "reviewed");
    await library.progress(previous.id, { at: 10, hand: "left", mode: "learning", measure: 1, completedEvents: 2 });
    const before = await library.get(previous.id);
    await saveCheckpoint(checkpoint, database);
    await toggleLearningFavorite(checkpoint.songId, database);
    await saveImportedScore({ xml, title: "Nueva partitura", sourceName: "nueva.musicxml" }, database);
    await readLearningState(database);
    expect((await database.settings.get("midi.input.preference"))?.value).toEqual({ id: "digital-piano", name: "Digital Piano" });
    expect(await library.get(previous.id)).toEqual(before);
  });

  it("keeps concurrent hand checkpoints and per-run history without duplicating MIDI attempts", async () => {
    await Promise.all([
      saveCheckpoint({ ...checkpoint, at: 100 }, database),
      saveCheckpoint({ ...checkpoint, hand: "left", completedEvents: 3, at: 101 }, database),
    ]);
    await saveCheckpoint({ ...checkpoint, completedEvents: 9, eventIndex: 9, at: 102 }, database);
    const state = await readLearningState(database);
    expect(state.checkpoints[checkpoint.songId]?.right?.completedEvents).toBe(9);
    expect(state.checkpoints[checkpoint.songId]?.left?.completedEvents).toBe(3);
    expect(state.history).toHaveLength(2);
    expect(state.last?.eventIndex).toBe(9);
    expect(state.last?.errors).toBe(2);
    expect(state.last?.accuracy).toBe(.8);
    await saveCheckpoint({ ...checkpoint, completedEvents: 1, at: 99 }, database);
    expect((await readLearningState(database)).last?.eventIndex).toBe(9);
  });

  it("retains full-piece progress when history is pruned and a new run starts", async () => {
    await saveCheckpoint({ ...checkpoint, completed: true, completedEvents: 20, at: 1 }, database);
    for (let i = 2; i < 34; i++) await saveCheckpoint({ ...checkpoint, songId: "another-song", runId: `run-${i}`, at: i }, database);
    await saveCheckpoint({ ...checkpoint, runId: "new-run", completedEvents: 0, errors: 0, accuracy: null, at: 40 }, database);
    const state = await readLearningState(database);
    expect(state.history).toHaveLength(30);
    expect(state.achievements[checkpoint.songId]?.right?.completed).toBe(true);
    expect(state.checkpoints[checkpoint.songId]?.right?.completedEvents).toBe(0);
  });

  it("does not record a completed fragment as a completed piece, or invent rhythm metrics", async () => {
    await saveCheckpoint({ ...checkpoint, completed: true, completedEvents: 20, range: { startMeasure: 2, endMeasure: 3 } }, database);
    const state = await readLearningState(database);
    expect(state.achievements[checkpoint.songId]).toBeUndefined();
    expect(state.history[0]?.rhythmScore).toBeUndefined();
    expect(state.history[0]?.durationScore).toBeUndefined();
    expect(state.history[0]?.range).toEqual({ startMeasure: 2, endMeasure: 3 });
  });

  it("keeps favorites and adjustable session time separate from progress", async () => {
    await Promise.all([saveCheckpoint(checkpoint, database), toggleLearningFavorite("one", database), toggleLearningFavorite("two", database), saveSessionMinutes(20, database)]);
    expect([...(await readLearningState(database)).favorites].sort()).toEqual(["one", "two"]);
    await toggleLearningFavorite("one", database);
    const state = await readLearningState(database);
    expect(state.favorites).toEqual(["two"]);
    expect(state.sessionMinutes).toBe(20);
    expect(state.last?.songId).toBe(checkpoint.songId);
  });
});

describe("personal imports with stable identity", () => {
  it("deduplicates identical imports and requires an explicit review", async () => {
    const input = { title: "Mi partitura", xml, sourceName: "propia.musicxml" };
    const [one, two] = await Promise.all([saveImportedScore(input, database), saveImportedScore(input, database)]);
    expect(one.id).toBe(two.id);
    expect(await listImportedScores(database)).toHaveLength(1);
    expect(one.pendingReview).toBe(true);
    expect(one.noteCount).toBeGreaterThan(0);
    const reviewed = await saveImportedScore({ ...one, pendingReview: false }, database);
    expect(reviewed.pendingReview).toBe(false);
    expect((await saveImportedScore(input, database)).pendingReview).toBe(false);
  });

  it("associates a real score to the same personal target and preserves its previous XML on replacement", async () => {
    const target = await saveImportedScore({ id: PERSONAL_TARGET_ID, title: "Título XML", xml, sourceName: "mia.musicxml", provenance: "Archivo aportado por el usuario" }, database);
    expect(target.title).toBe(PERSONAL_TARGET_TITLE);
    await saveImportedScore({ ...target, pendingReview: false }, database);
    const changedXml = xml.replace("<step>C</step>", "<step>D</step>");
    expect(changedXml).not.toBe(xml);
    const next = await saveImportedScore({ id: PERSONAL_TARGET_ID, title: "Otra versión", xml: changedXml, sourceName: "mia-v2.musicxml" }, database);
    expect(next.id).toBe(target.id);
    expect(next.pendingReview).toBe(true);
    expect(next.createdAt).toBe(target.createdAt);
    expect(next.versions[0]?.xml).toBe(xml);
    expect(next.provenance).toBe(target.provenance);
    expect(await listImportedScores(database)).toHaveLength(1);
  });

  it("cannot mark an empty or malformed target as ready or overwrite included repertoire", async () => {
    await expect(saveImportedScore({ id: PERSONAL_TARGET_ID, title: "Mia", xml: "<invalid>", sourceName: "invalid.musicxml", pendingReview: false }, database)).rejects.toThrow();
    expect(await listImportedScores(database)).toEqual([]);
    await expect(saveImportedScore({ id: checkpoint.songId, title: "Mi edición", xml, sourceName: "edit.musicxml" }, database)).rejects.toThrow(/identidad personal/);
    expect(await listImportedScores(database)).toEqual([]);
  });
});

function backupFile(text: string): Pick<File, "size" | "text"> {
  return { size: new TextEncoder().encode(text).length, text: async () => text };
}
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}
describe("recoverable learning backups", () => {
  it("transfers view and names to a new database, while preserving existing personal preferences", async () => {
    const preferences = { view: "cascade", names: "letters", showOctave: false };
    await database.settings.put({ key: NOTATION_PREFERENCES_KEY, value: preferences, updatedAt: 1, schemaVersion: 2 });
    const text = await readBlobText(await exportLearningBackup(database));
    const otherOrigin = new PianoTrainerDatabase(`presentation-restore-${crypto.randomUUID()}`);
    try {
      await restoreLearningBackup(backupFile(text), otherOrigin);
      expect((await otherOrigin.settings.get(NOTATION_PREFERENCES_KEY))?.value).toEqual(preferences);
      await otherOrigin.settings.put({ key: NOTATION_PREFERENCES_KEY, value: { ...preferences, names: "solfege" }, updatedAt: 2, schemaVersion: 2 });
      expect((await restoreLearningBackup(backupFile(text), otherOrigin)).preserved).toBe(1);
      expect((await otherOrigin.settings.get(NOTATION_PREFERENCES_KEY))?.value).toEqual({ ...preferences, names: "solfege" });
      const malformed = text.replace('"names":"letters"', '"names":"letters","autoplay":true');
      await expect(restoreLearningBackup(backupFile(malformed), otherOrigin)).rejects.toThrow(/ajustes ajenos/);
    } finally { await otherOrigin.delete(); }
  });

  it("round-trips imported XML, versions, progress and favorites without exporting MIDI or audio settings", async () => {
    await database.settings.put({ key: "midi.input.preference", value: { name: "Digital Piano" }, updatedAt: 1, schemaVersion: 1 });
    const first = await saveImportedScore({ id: PERSONAL_TARGET_ID, title: "Mia", xml, sourceName: "mia.musicxml", pendingReview: false }, database);
    await saveImportedScore({ ...first, xml: xml.replace("<step>C</step>", "<step>D</step>"), pendingReview: true }, database);
    await saveCheckpoint(checkpoint, database);
    await toggleLearningFavorite(PERSONAL_TARGET_ID, database);
    await saveSessionMinutes(20, database);
    const text = await readBlobText(await exportLearningBackup(database));
    expect(text).toContain("piano-trainer-learning-1");
    expect(text).not.toContain("midi.input.preference");
    const restored = new PianoTrainerDatabase(`learning-restore-${crypto.randomUUID()}`);
    try {
      const results = await Promise.all([restoreLearningBackup(backupFile(text), restored), restoreLearningBackup(backupFile(text), restored)]);
      expect(results.reduce((sum, result) => sum + result.added, 0)).toBe(await restored.settings.count());
      expect(await listImportedScores(restored)).toEqual(await listImportedScores(database));
      expect(await readLearningState(restored)).toEqual(await readLearningState(database));
      expect((await restoreLearningBackup(backupFile(text), restored)).added).toBe(0);
      expect(await restored.songs.count()).toBe(0);
    } finally { await restored.delete(); }
  });

  it("restores only missing identities and preserves newer user corrections and practice", async () => {
    const original = await saveImportedScore({ id: PERSONAL_TARGET_ID, title: "Mia", xml, sourceName: "mia.musicxml" }, database);
    await saveCheckpoint({ ...checkpoint, at: 1 }, database);
    const text = await readBlobText(await exportLearningBackup(database));
    const correction = await saveImportedScore({ ...original, xml: xml.replace("<step>C</step>", "<step>D</step>"), pendingReview: false }, database);
    await saveCheckpoint({ ...checkpoint, completedEvents: 11, eventIndex: 11, at: 2 }, database);
    const before = await readLearningState(database);
    const restored = await restoreLearningBackup(backupFile(text), database);
    expect(restored.added).toBe(0);
    expect((await listImportedScores(database))[0]).toEqual(correction);
    expect(await readLearningState(database)).toEqual(before);
  });

  it("validates all XML and checkpoint records before writing anything", async () => {
    await saveCheckpoint(checkpoint, database);
    const before = await database.settings.toArray();
    const goodFavorite = { key: "learning.v1.favorite.other", value: "other", updatedAt: 1, schemaVersion: 2 };
    const badScore = { key: "learning.v1.imported.bad", value: { id: "bad", title: "Mala", xml: "<score-partwise>", sourceName: "bad.musicxml", pendingReview: false, createdAt: 1, updatedAt: 1, noteCount: 1, measureCount: 1, durationSeconds: 1, versions: [] }, updatedAt: 1, schemaVersion: 2 };
    const backup = (records: unknown[]) => backupFile(JSON.stringify({ schema: "piano-trainer-learning-1", records }));
    await expect(restoreLearningBackup(backup([goodFavorite, badScore]), database)).rejects.toThrow();
    expect(await database.settings.toArray()).toEqual(before);
    const badCheckpoint = { key: "learning.v1.checkpoint.invalid.right", value: { ...checkpoint, songId: "invalid", errors: -1 }, updatedAt: 1, schemaVersion: 2 };
    await expect(restoreLearningBackup(backup([goodFavorite, badCheckpoint]), database)).rejects.toThrow(/progreso inválido/);
    expect(await database.settings.toArray()).toEqual(before);
    await expect(restoreLearningBackup(backup([goodFavorite, { ...goodFavorite, key: "midi.input.preference" }]), database)).rejects.toThrow(/ajenos/);
    await expect(restoreLearningBackup(backup([goodFavorite, goodFavorite]), database)).rejects.toThrow(/duplicados/);
    await expect(restoreLearningBackup(backupFile("{invalid"), database)).rejects.toThrow(/JSON/);
    expect(await database.settings.toArray()).toEqual(before);
  });
});

it("archives prior imported-score results and does not apply them to a corrected revision", async () => {
  const song = await saveImportedScore({xml, title:"Mi partitura", sourceName:"mia.musicxml"}, database);
  const previous = {...checkpoint, songId:song.id, completed:true, completedEvents:20, at:100};
  await saveCheckpoint(previous, database);
  const revisedXml = xml.replace("<step>C</step>", "<step>D</step>");
  const revised = await saveImportedScore({...song, xml:revisedXml}, database);
  expect(revised.versions[0]?.xml).toBe(xml);
  expect(revised.versions[0]?.progress).toContainEqual(previous);
  expect((await readLearningState(database)).checkpoints[song.id]).toBeUndefined();
  expect((await readLearningState(database)).achievements[song.id]).toBeUndefined();
  expect((await readLearningState(database)).history).toContainEqual(previous);
  const current = {...checkpoint, songId:song.id, scoreVersion:revised.progressVersion!, runId:"revision-2", completedEvents:1, at:200};
  await saveCheckpoint(current, database);
  expect((await readLearningState(database)).checkpoints[song.id]?.right).toEqual(current);
  const backup = await exportLearningBackup(database);
  const restored = new PianoTrainerDatabase(`revision-restore-${crypto.randomUUID()}`);
  try {
    await restoreLearningBackup({size:backup.size,text:async () => await readBlobText(backup)}, restored);
    expect((await listImportedScores(restored))[0]?.versions[0]?.progress).toContainEqual(previous);
  } finally {await restored.delete();}
});

it("archives only the matching revision across consecutive edits, keeping legacy and stamped results", async () => {
  const song = await saveImportedScore({xml, title:"Revisión A", sourceName:"revision.musicxml"}, database);
  const legacy = {...checkpoint, songId:song.id, completed:true, completedEvents:20, at:100};
  await saveCheckpoint(legacy, database);
  const { parseMusicXml } = await import("@/features/score/infrastructure/musicxml-parser");
  const stamped = {...legacy, hand:"left" as const, scoreVersion:parseMusicXml(xml).source.contentHash, runId:"stamped", at:101};
  await saveCheckpoint(stamped, database);
  const revisionB = await saveImportedScore({...song, xml:xml.replace("<step>C</step>", "<step>D</step>")}, database);
  expect(revisionB.versions[0]?.progress).toEqual(expect.arrayContaining([legacy, stamped]));
  const revisionC = await saveImportedScore({...revisionB, xml:xml.replace("<step>C</step>", "<step>E</step>")}, database);
  expect(revisionC.versions[1]?.xml).toBe(revisionB.xml);
  expect(revisionC.versions[1]?.progress).toEqual([]);
  expect(revisionC.versions[0]?.progress).toEqual(revisionB.versions[0]?.progress);
  const current = {...checkpoint, songId:song.id, scoreVersion:revisionC.progressVersion!, completedEvents:2, runId:"revision-c", at:200};
  await saveCheckpoint(current, database);
  const revisionD = await saveImportedScore({...revisionC, xml:xml.replace("<step>C</step>", "<step>F</step>")}, database);
  expect(revisionD.versions[2]?.progress).toEqual([current]);
  expect(revisionD.versions.map(version => version.xml)).toEqual([xml, revisionB.xml, revisionC.xml]);
  expect((await readLearningState(database)).checkpoints[song.id]).toBeUndefined();
  expect((await readLearningState(database)).history).toEqual(expect.arrayContaining([legacy, stamped, current]));
});
