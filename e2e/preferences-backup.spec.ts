import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { assignNotationVoices, deriveNotation, toMidi, toMusicXml } from "../src/features/transcription/domain/notation";
import type { DetectedNote } from "../src/features/transcription/domain/types";
import type { CascadeCanvasElement } from "../src/features/cascade/ui/cascade-view";
import { navigateArea, showPracticeSettings, closePracticeOptions } from "./helpers/navigation";

// Isolated browser data and original synthesized tones. No personal library or
// physical MIDI is read, erased or used as evidence of a live transcription.
const SONG_ID = "a".repeat(64);
const PERSONAL_ID = "imported-transfer-fixture";
const FIRST = "learning-01-five-notes";
const SOURCE_TITLE = "Tres notas · copia de prueba";
const WRITTEN_TITLE = "Mi partitura de traslado";
const NOTATION_KEY = "learning.v1.presentation";

function record(key: string, value: unknown) { return { key, value, updatedAt: 100, schemaVersion: 2 }; }
function learningFixture() {
  const xml = readFileSync("public/scores/do-re-mi.musicxml", "utf8");
  const checkpoint = { songId: FIRST, hand: "right", measure: 1, eventIndex: 2,
    tempo: 60, speedPercent: 80, completedEvents: 2, totalEvents: 24, accuracy: 2 / 3, errors: 1,
    mode: "learning", runId: "transfer-fixture", completed: false, range: { startMeasure: 0, endMeasure: 3 }, at: 100 };
  return JSON.stringify({ schema: "piano-trainer-learning-1", records: [
    record(NOTATION_KEY, { view: "cascade", names: "letters", showOctave: false }),
    record(`learning.v1.checkpoint.${FIRST}.right`, checkpoint),
    record(`learning.v1.history.${FIRST}.right.transfer-fixture`, checkpoint),
    record(`learning.v1.favorite.${FIRST}`, FIRST),
    record(`learning.v1.imported.${PERSONAL_ID}`, { id: PERSONAL_ID, title: WRITTEN_TITLE, xml, sourceName: "mi-ejercicio.musicxml", pendingReview: false,
      createdAt: 100, updatedAt: 100, noteCount: 3, measureCount: 1, durationSeconds: 4, provenance: "Fixture original del proyecto", versions: [] }),
  ] });
}

function synthesizedWave(): Buffer {
  const rate = 22050;
  const frames = rate * 2;
  const data = Buffer.alloc(44 + frames * 2);
  data.write("RIFF", 0); data.writeUInt32LE(data.length - 8, 4); data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write("data", 36); data.writeUInt32LE(frames * 2, 40);
  for (let frame = 0; frame < frames; frame++) {
    const seconds = frame / rate;
    const midi = [60, 62, 64][Math.floor(seconds / 0.5)];
    const sound = midi === undefined ? 0 : Math.sin(seconds * Math.PI * 2 * 440 * 2 ** ((midi - 69) / 12)) * 0.12;
    data.writeInt16LE(Math.round(sound * 32767), 44 + frame * 2);
  }
  return data;
}

function audioFixture() {
  const notes: DetectedNote[] = [60, 62, 64].map((midi, i) => ({ id: `tone-${i}`, midi, start: i * 0.5, end: i * 0.5 + 0.4, velocity: 75, sourceTrack: "original-test-tones" }));
  const originalNotation = deriveNotation(notes, 2);
  const notation = assignNotationVoices({ ...originalNotation, notes: originalNotation.notes.map((note, i) => i === 0 ? { ...note, midi: 61, hand: "left", handSource: "user" } : note) });
  return JSON.stringify({ schema: "piano-trainer-audio-1", songs: [{
    id: SONG_ID, title: SOURCE_TITLE, createdAt: 100, updatedAt: 101, status: "learning",
    source: { id: "b".repeat(32), title: SOURCE_TITLE, kind: "file", status: "ready", stage: "Audio disponible", duration: 2,
      url: "http://localhost:8767/jobs/old/audio", localFile: "/old-machine/audio.wav" },
    fragment: { start: 0, end: 2 }, original: { notes, engine: { name: "synthetic-fixture", version: "1", model: "none", modelSha256: "none", weightsSource: "none", license: "CC0", runtime: "fixture", config: {} }, elapsedSeconds: 0 },
    originalNotation, notation, versions: [{ at: 100, notation: originalNotation, title: SOURCE_TITLE }],
    musicXml: toMusicXml(SOURCE_TITLE, notation), midi: toMidi(notation), audioBase64: synthesizedWave().toString("base64"),
    practice: { at: 101, hand: "left", mode: "learning", measure: 1, completedEvents: 2, noteAccuracy: 0.5 },
  }] });
}

async function restoreLearning(page: Page, contents: string) {
  await page.getByLabel("Seleccionar copia de partituras y progreso").setInputFiles({ name: "partituras.json", mimeType: "application/json", buffer: Buffer.from(contents) });
  await expect(page.getByText("Copia restaurada. Se han conservado tus partituras y avances actuales.")).toBeVisible();
}
async function restoreAudio(page: Page, contents: string) {
  await page.getByRole("region", { name: "Biblioteca local" }).getByLabel("Restaurar copia", { exact: true }).setInputFiles({ name: "audio.json", mimeType: "application/json", buffer: Buffer.from(contents) });
  await expect(page.getByRole("region", { name: "Biblioteca local" }).getByRole("heading", { name: SOURCE_TITLE, exact: true })).toBeVisible();
}
async function downloadedText(page: Page, button: string) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: button, exact: true }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).not.toBeNull();
  return readFileSync(path!, "utf8");
}
async function storedState(page: Page) {
  return page.evaluate(async () => {
    const request = indexedDB.open("piano-trainer");
    const db = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const read = <T,>(store: string) => new Promise<T[]>((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result as T[]); request.onerror = () => reject(request.error);
    });
    try {
      const settings = await read<{ key: string; value: unknown }>("settings");
      const songs = await read<{ id: string; title: string; audio?: Blob; notation: unknown; originalNotation: unknown; versions: unknown; source: unknown; practice: unknown; musicXml: string }>("songs");
      return {
        settings: settings.filter(item => item.key.startsWith("learning.v1.")).map(({ key, value }) => ({ key, value })),
        songs: await Promise.all(songs.map(async ({ audio, ...song }) => ({ ...song, audioBytes: audio?.size ?? 0,
          audioHash: audio ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await audio.arrayBuffer()))).map(byte => byte.toString(16).padStart(2, "0")).join("") : null }))),
      };
    } finally { db.close(); }
  });
}

test("exports and restores preferences, scores, progress, revisions and embedded audio playback across two real origins", async ({ page, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await navigateArea(page, "Biblioteca");
  await expect(page.getByTestId("learning-song-card")).toHaveCount(20);
  await restoreLearning(page, learningFixture());
  await restoreAudio(page, audioFixture());
  const settings = await downloadedText(page, "Exportar mis partituras y progreso");
  const audio = await downloadedText(page, "Copia de transcripciones");
  expect(audio).not.toMatch(/localhost|127\.0\.0\.1|old-machine/);
  const source = await storedState(page);
  expect(source.songs[0]?.audioBytes).toBe(synthesizedWave().length);
  expect(source.settings.find(item => item.key === NOTATION_KEY)?.value).toEqual({ view: "cascade", names: "letters", showOctave: false });
  const otherOrigin = new URL(baseURL!); otherOrigin.hostname = otherOrigin.hostname === "localhost" ? "127.0.0.1" : "localhost";
  const target = await page.context().newPage();
  try {
    await target.goto(otherOrigin.href);
    await navigateArea(target, "Biblioteca");
    await expect(target.getByTestId("learning-song-card")).toHaveCount(20);
    expect((await storedState(target)).songs).toEqual([]);
    await restoreLearning(target, settings);
    await restoreAudio(target, audio);
    expect(await storedState(target)).toEqual(source);
    await target.reload();
    await navigateArea(target, "Biblioteca");
    await expect(target.getByTestId("learning-song-card")).toHaveCount(20);
    expect(await storedState(target)).toEqual(source);
    await expect(target.getByTestId("personal-target-card")).toContainText("Pendiente de importar tu partitura");
    await expect(target.getByRole("heading", { name: WRITTEN_TITLE, exact: true })).toBeVisible();
    const first = target.locator(`[data-learning-song="${FIRST}"]`);
    await expect(first).toContainText("Encuentra C, D, E, F y G");
    await expect(first.getByRole("button", { name: "Quitar de favoritas: Paseo de cinco notas" })).toHaveAttribute("aria-pressed", "true");
    const audioCard = target.getByRole("region", { name: "Biblioteca local" }).locator("article").filter({ has: target.getByRole("heading", { name: SOURCE_TITLE, exact: true }) });
    await audioCard.getByRole("button", { name: "Escuchar · Revisar" }).click();
    const player = target.getByLabel("Audio original del fragmento");
    await expect(player).toHaveAttribute("src", /^blob:/);
    expect((await player.getAttribute("src"))?.startsWith(`blob:${otherOrigin.origin}/`)).toBe(true);
    await expect.poll(() => player.evaluate(element => (element as HTMLAudioElement).duration)).toBe(2);
    await player.evaluate(async element => { await (element as HTMLAudioElement).play(); });
    await expect.poll(() => player.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(0);
    await player.evaluate(element => (element as HTMLAudioElement).pause());
    await navigateArea(target, "Aprender");
    await target.locator(`[data-learning-song="${FIRST}"]`).getByRole("button", { name: "Practicar", exact: true }).click();
    await expect(target.getByTestId("cascade-view")).toBeVisible();
    await expect.poll(() => target.getByTestId("cascade-canvas").evaluate(canvas => (canvas as CascadeCanvasElement).cascadeMetrics?.bars.some(bar => bar.label === "C"))).toBe(true);
    await showPracticeSettings(target, "Vista");
    await expect(target.getByRole("combobox", {name:"Nombres de notas"})).toHaveValue("letters");
    await target.getByRole("button", {name:"Perspectiva",exact:true}).click();
    await closePracticeOptions(target);
    await navigateArea(target, "Biblioteca");
    const expandedBackup = await downloadedText(target, "Exportar mis partituras y progreso");
    const recovered = await target.evaluate(async () => {
      const request=indexedDB.open("piano-trainer");
      const database=await new Promise<IDBDatabase>((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
      try {return await new Promise<unknown>((resolve,reject)=>{const read=database.transaction("settings").objectStore("settings").get("recovery.presentation.before-expanded-view.v1");read.onsuccess=()=>resolve(read.result?.value);read.onerror=()=>reject(read.error);});} finally {database.close();}
    });
    expect(recovered).toEqual({view:"cascade",names:"letters",showOctave:false});
    expect(expandedBackup).not.toContain("recovery.presentation");
    const freshContext = await page.context().browser()!.newContext();
    try {
      const fresh = await freshContext.newPage(); await fresh.goto(baseURL!);
      await navigateArea(fresh,"Biblioteca"); await restoreLearning(fresh, expandedBackup);
      const expandedSource = (await storedState(fresh)).settings.find(item => item.key === NOTATION_KEY)?.value;
      expect(expandedSource).toMatchObject({view:"cascade", names:"letters", showOctave:false, cascadeVariant:"perspective", settingsOpen:false});
    } finally {await freshContext.close();}
    await target.getByRole("button", {name:"Volver a la práctica",exact:true}).click();
    await expect(target.locator('[data-midi-note][data-pressed="true"]')).toHaveCount(0);
    const proof = { checkedAt: new Date().toISOString(), from: new URL(page.url()).origin, to: otherOrigin.origin, songs: source.songs.length,
      records: source.settings.length, audioBytes: source.songs[0]?.audioBytes, audioHash: source.songs[0]?.audioHash, preferences: source.settings.find(item => item.key === NOTATION_KEY)?.value };
    const evidence = resolve(process.cwd(), "docs/notation-evidence");
    mkdirSync(evidence, { recursive: true });
    writeFileSync(resolve(evidence, "backup-cross-origin.json"), JSON.stringify(proof, null, 2));
    await target.screenshot({ path: resolve(evidence, "backup-restored-cascade.png") });
    await testInfo.attach("cross-origin-backup-proof.json", { body: JSON.stringify(proof), contentType: "application/json" });
  } finally { await target.close(); }
});
