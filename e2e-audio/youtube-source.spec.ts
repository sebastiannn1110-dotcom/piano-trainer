import { expect, test, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { midi, emit } from "./midi-helper";
import type { TranscribedSong } from "../src/features/transcription/domain/types";

async function targets(page: Page) {
  return page.locator('[data-midi-note][data-expected="true"]').evaluateAll(nodes => nodes.map(n => Number(n.getAttribute("data-midi-note"))));
}

// Explicit opt-in, real yt-dlp/FFmpeg/CPU engine. Only the physical MIDI input is simulated.
const saved = process.env.PIANO_TEST_AUDIO_SAVED === "1";
test(`${saved ? "persisted real YouTube acquisition" : "real YouTube link → audio"} → OSMD → saved library → hand practice → offline reopen`, async ({ page, request }) => {
  test.setTimeout(300_000);
  const original = "https://www.youtube.com/watch?v=D-X1CwyQLYo&list=RDD-X1CwyQLYo&start_radio=1";
  let expectedTitle = "YouTube · validación real";
  let expectedEnd = 12;
  await midi(page);
  if (saved) {
    const evidence = JSON.parse(await readFile(".local/audio-quality/youtube-real.json", "utf8"));
    expect(evidence.test).toBe("real-provider-no-fixture");
    expect(evidence.job.status).toBe("completed");
    expect(evidence.source.provider).toBe("yt-dlp");
    expect(evidence.source.originalUrl).toBe(original);
    expectedTitle = evidence.job.source.title;
    expectedEnd = evidence.job.end;
    await page.addInitScript(id => localStorage.setItem("piano-audio-job", id), evidence.job.id);
  }
  await page.goto("/");
  await page.getByRole("button", { name: "Permitir acceso MIDI", exact: true }).click();
  await expect(page.getByText("Piano conectado", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Crear partitura", exact: true }).click();
  if (!saved) {
    await page.getByLabel("Enlace de la canción", { exact: true }).fill(original);
    const response = page.waitForResponse(r => r.url().endsWith("/sources/url") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Obtener audio del enlace", exact: true }).click();
    const source = await (await response).json();
    expect(source.originalUrl).toBe(original);
    expect(source.url).toBe("https://www.youtube.com/watch?v=D-X1CwyQLYo");
    expect(source.suggestedStart).toBe(0);
    await expect.poll(async () => (await (await request.get(`/api/audio/sources/${source.id}`)).json()).status, { timeout: 180_000, intervals: [1000] }).not.toBe("preparing");
    const ready = await (await request.get(`/api/audio/sources/${source.id}`)).json();
    await writeFile(".local/audio-quality/youtube-live-attempt.json", JSON.stringify({ checkedAt: new Date().toISOString(), source: ready }, null, 2));
    expect(ready.status, `${ready.errorCode ?? ""}: ${ready.error ?? ""}`).toBe("ready");
    await expect(page.getByText("Audio disponible", { exact: true })).toBeVisible();
    expect(ready.provider).toBe("yt-dlp");
    expect(ready.bytes).toBeGreaterThan(1000);
    expect(ready.duration).toBeGreaterThan(12);
    expect(ready.sourceId).toBe("D-X1CwyQLYo");
    await page.getByRole("combobox", { name: "Selección", exact: true }).selectOption("fragment");
    await page.getByLabel("Inicio (segundos)", { exact: true }).fill("0");
    await page.getByLabel("Final (segundos)", { exact: true }).fill("12");
    await page.getByLabel("Título de la partitura", { exact: true }).fill("YouTube · validación real");
    await page.getByRole("button", { name: "Reproducir fragmento", exact: true }).click();
    await expect.poll(() => page.locator('audio[aria-label="Vista previa del audio"]').evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Crear partitura", exact: true }).last().click();
  }
  const review = page.getByRole("region", { name: "Revisión de la transcripción" });
  await expect(review).toBeVisible({ timeout: 90_000 });
  await expect(review.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(review.locator(".vf-notehead")).not.toHaveCount(0);
  await expect(review.getByText(/no pudieron vincularse/)).toHaveCount(0);
  await review.getByRole("button", { name: "Comparar audio", exact: true }).click();
  await expect.poll(() => review.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
  await review.getByRole("button", { name: "Detener", exact: true }).click();
  await review.getByRole("checkbox", { name: /^Seleccionar / }).first().check();
  await review.getByRole("button", { name: "Asignar a izquierda", exact: true }).click();
  await expect(review.getByText("Guardado local", { exact: true })).toBeVisible();
  await review.screenshot({ path: ".local/audio-quality/youtube-review.png" });
  await review.getByRole("button", { name: "Practicar", exact: true }).click();
  const handTargets: Record<string, number[]> = {};
  for (const hand of ["Derecha", "Izquierda", "Ambas"]) {
    await page.getByRole("radio", { name: hand, exact: true }).check();
    // Hand selection preserves the measure; restart skips its leading rests.
    await page.getByRole("button", { name: "Reiniciar ejercicio", exact: true }).click();
    await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
    await expect.poll(async () => (await targets(page)).length).toBeGreaterThan(0);
    handTargets[hand] = await targets(page);
    for (const pitch of handTargets[hand]) await emit(page, pitch);
    await expect(page.getByTestId("practice-correct-attempts")).toHaveText(String(handTargets[hand].length));
  }
  expect(handTargets.Derecha).not.toEqual(handTargets.Izquierda);
  await page.getByRole("button", { name: "Mi biblioteca", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Copia de seguridad", exact: true }).click();
  const file = await (await download).path();
  const backup = await readFile(file!, "utf8");
  const song = JSON.parse(backup).songs.find((s: TranscribedSong) => s.title === expectedTitle);
  expect(song.source.kind).toBe("youtube");
  expect(song.source.originalUrl).toBe(original);
  expect(song.original.notes.length).toBeGreaterThan(0);
  expect(song.audioBase64.length).toBeGreaterThan(1000);
  expect(song.fragment).toEqual({ start: 0, end: expectedEnd });
  await writeFile(".local/audio-quality/youtube-library.json", backup);
  await writeFile(".local/audio-quality/youtube-practicable.musicxml", song.musicXml);
  await writeFile(".local/audio-quality/youtube-practicable.mid", Buffer.from(song.midi));
  await writeFile(`.local/audio-quality/youtube-${saved ? "saved-" : ""}ui.json`, JSON.stringify({
    test: saved ? "saved-real-acquisition-browser-no-fixture" : "real-provider-browser-no-fixture", checkedAt: new Date().toISOString(), source: song.source,
    fragment: song.fragment, notes: song.original.notes.length, engine: song.original.engine,
    musicXmlBytes: song.musicXml.length, midiBytes: song.midi.length, handTargets,
    physicalMidi: false, licenseVerified: false,
  }, null, 2));
  // Reopening the song must require neither acquisition nor the audio service.
  await page.route("**/api/audio/**", route => route.fulfill({ status: 503, json: { error: "Servicio desconectado para comprobar persistencia" } }));
  await page.reload();
  await page.getByRole("button", { name: "Mi biblioteca", exact: true }).click();
  await page.getByRole("article").filter({ has: page.getByRole("heading", { name: expectedTitle, exact: true }) }).getByRole("button", { name: "Practicar", exact: true }).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(page.locator(".vf-notehead")).not.toHaveCount(0);
});
