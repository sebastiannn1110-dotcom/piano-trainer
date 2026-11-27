import { expect, test, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";

import { midi, emit } from "./midi-helper";
import { navigateArea, openPracticeOptions } from "../e2e/helpers/navigation";

async function connectPiano(page: Page) {
  await navigateArea(page, "Ajustes");
  await page.getByRole("button", { name: "Permitir acceso MIDI", exact: true }).click();
  await expect(page.getByRole("region", { name: "Conexión" }).getByText("Piano conectado", { exact: true })).toBeVisible();
}

async function createScore(page: Page) {
  await page.getByRole("region", { name: "Crear partitura desde audio" }).getByRole("button", { name: "Crear partitura", exact: true }).click();
}

async function upload(page: Page, name = "do-re-mi") {
  await navigateArea(page, "Crear partitura");
  await page.getByLabel("Subir audio o vídeo", { exact: true }).setInputFiles(path.join(process.cwd(), `.local/audio-quality/${name}.wav`));
  await expect(page.getByText("Audio disponible", { exact: true })).toBeVisible();
}

test("real audio → real CPU engine → MusicXML → OSMD → library → hand correction → MIDI practice → reload", async ({ page, browser }) => {
  await midi(page); await page.goto("/");
  await connectPiano(page);
  await upload(page);
  await page.getByLabel("Título de la partitura", { exact: true }).fill("Mi transcripción real");
  await createScore(page);
  const review = page.getByRole("region", { name: "Revisión de la transcripción" });
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(review.locator("svg").first()).toBeVisible();
  await expect(review.getByText(/no pudieron vincularse/)).toHaveCount(0);
  await expect(review.locator(".vf-notehead")).not.toHaveCount(0);
  await expect(review.getByRole("row")).toHaveCount(4);
  await review.screenshot({ path: ".local/audio-quality/review-light.png" });
  await review.getByRole("button", { name: "Escuchar transcripción", exact: true }).click();
  await review.getByRole("button", { name: "Detener", exact: true }).click();
  // Cross-hand correction stays on the original staff and changes practice targets.
  await review.getByRole("checkbox", { name: /Seleccionar Do/ }).check();
  await review.getByRole("combobox", { name: "Altura", exact: true }).selectOption("61");
  await expect(review.getByText("Guardado local", { exact: true })).toBeVisible();
  await expect(review.getByRole("cell", { name: "Do sostenido (C#4)", exact: true })).toBeVisible();
  await review.getByRole("button", { name: "Deshacer", exact: true }).click();
  await expect(review.getByRole("cell", { name: "Do (C4)", exact: true })).toBeVisible();
  await expect(review.getByText("Guardado local", { exact: true })).toBeVisible();
  await review.getByRole("button", { name: "Asignar a izquierda", exact: true }).click();
  await expect(review.getByRole("cell", { name: "Izquierda · corregida", exact: true })).toBeVisible();
  await expect(review.getByText("Guardado local", { exact: true })).toBeVisible();
  await review.getByRole("button", { name: "Practicar", exact: true }).click();
  await page.getByRole("radio", { name: "Derecha", exact: true }).check();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(page.getByTestId("score-expected-summary")).toContainText("Re");
  await emit(page, 62);
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
  await expect(page.getByTestId("score-expected-summary")).toContainText("Mi");
  await page.getByRole("radio", { name: "Izquierda", exact: true }).check();
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do");
  await emit(page, 60);
  await expect(page.getByTestId("practice-feedback")).toContainText("completado");
  await page.getByRole("radio", { name: "Ambas", exact: true }).check();
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do");
  await navigateArea(page, "Biblioteca");
  await expect(page.getByRole("heading", { name: "Mi transcripción real" })).toBeVisible();
  const backup = page.waitForEvent("download"); await page.getByRole("button", { name: "Copia de transcripciones", exact: true }).click();
  const backupPath = await (await backup).path(); expect(backupPath).toBeTruthy();
  const restoredContext = await browser.newContext();
  const restored = await restoredContext.newPage();
  await restored.route("**/api/audio/**", route => route.fulfill({ status: 503, json: { error: "Servicio desconectado para probar la copia" } }));
  await restored.goto("http://127.0.0.1:3300/");
  await navigateArea(restored, "Biblioteca");
  await restored.getByLabel("Restaurar copia", { exact: true }).setInputFiles(backupPath!);
  await expect(restored.getByRole("heading", { name: "Mi transcripción real", exact: true })).toBeVisible();
  await restored.getByRole("button", { name: "Escuchar · Revisar", exact: true }).first().click();
  await expect(restored.getByRole("region", { name: "Revisión de la transcripción" }).getByRole("cell", { name: "Izquierda · corregida", exact: true })).toBeVisible();
  await restoredContext.close();
  const exported = page.waitForEvent("download"); await page.getByRole("button", { name: "Exportar MusicXML", exact: true }).first().click();
  const xmlPath = await (await exported).path(); expect(xmlPath).toBeTruthy();
  const xml = await readFile(xmlPath!, "utf8"); expect(xml).toContain("piano-trainer:hand:left");
  await writeFile(".local/audio-quality/practicable.musicxml", xml);
  const midiDownload = page.waitForEvent("download"); await page.getByRole("button", { name: "Exportar MIDI", exact: true }).first().click();
  const midiPath = await (await midiDownload).path(); expect(midiPath).toBeTruthy();
  await writeFile(".local/audio-quality/practicable.mid", await readFile(midiPath!));
  await page.reload(); await navigateArea(page, "Biblioteca");
  await expect(page.getByRole("heading", { name: "Mi transcripción real" })).toBeVisible();
  await page.getByRole("button", { name: "Escuchar · Revisar", exact: true }).first().click();
  await expect(review.getByRole("cell", { name: "Izquierda · corregida", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activar modo oscuro", exact: true }).click();
  await review.screenshot({ path: ".local/audio-quality/review-dark.png" });
  const accessibility = await new AxeBuilder({ page }).include('[aria-label="Revisión de la transcripción"]').analyze();
  expect(accessibility.violations).toEqual([]);
  await review.getByRole("button", { name: "Practicar", exact: true }).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await openPracticeOptions(page, true);
  // Original MusicXML file input is intentionally visually hidden; use its accepted format.
  const importInput = page.getByLabel("Archivo de partitura", { exact: true });
  await importInput.setInputFiles(xmlPath!);
  await expect(page.locator("[data-score-selection]")).toHaveAttribute("data-score-selection", path.basename(xmlPath!));
  await expect(page.locator("[data-score-error-kind]")).toHaveCount(0);
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
});

test("acoustic piano recording with verified permission reaches the existing MIDI evaluator", async ({ page }) => {
  test.skip(!existsSync(".local/audio-quality/real-piano.wav"), "Run services/audio/validate_remote.py to fetch the attributed CC BY-SA recording first.");
  await midi(page); await page.goto("/");
  await connectPiano(page);
  await upload(page, "real-piano");
  await createScore(page);
  const review = page.getByRole("region", { name: "Revisión de la transcripción" });
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(review.getByText(/60 notas · página/)).toBeVisible();
  await review.screenshot({ path: ".local/audio-quality/acoustic-review.png" });
  await review.getByRole("button", { name: "Practicar", exact: true }).click();
  await page.getByRole("radio", { name: "Derecha", exact: true }).check();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  const targets = await page.locator('[data-midi-note][data-expected="true"]').evaluateAll(nodes => nodes.map(n => Number(n.getAttribute("data-midi-note"))));
  expect(targets.length).toBeGreaterThan(0);
  for (const pitch of targets) await emit(page, pitch);
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText(String(targets.length));
});

test("a storage failure preserves server audio and allows saving again without inference", async ({ page }) => {
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    const put = IDBObjectStore.prototype.put;
    Object.assign(window, { failSongSave: true });
    IDBObjectStore.prototype.add = function (...args: Parameters<IDBObjectStore["add"]>) {
      if (this.name === "songs" && (window as unknown as { failSongSave: boolean }).failSongSave) throw new DOMException("Simulated full disk", "QuotaExceededError");
      return add.apply(this, args);
    };
    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore["put"]>) {
      if (this.name === "songs" && (window as unknown as { failSongSave: boolean }).failSongSave) throw new DOMException("Simulated full disk", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
  await page.goto("/"); await upload(page);
  const jobResponse = page.waitForResponse(response => response.url().endsWith("/api/audio/jobs") && response.request().method() === "POST");
  await createScore(page);
  const job = await (await jobResponse).json();
  await expect(page.getByText(/No se guardó el borrador/)).toBeVisible();
  await page.evaluate(() => { (window as unknown as { failSongSave: boolean }).failSongSave = false; });
  // Jobs are shared by all browser contexts, so select this content/fragment explicitly.
  await page.getByRole("article").filter({ hasText: `${job.source.title} · ${job.start.toFixed(1)}–${job.end.toFixed(1)} s` }).getByRole("button", { name: "Revisar / reintentar guardado", exact: true }).click();
  const review = page.getByRole("region", { name: "Revisión de la transcripción" });
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.getByRole("row")).toHaveCount(4);
  await page.evaluate(() => { (window as unknown as { failSongSave: boolean }).failSongSave = true; });
  await review.getByRole("checkbox", { name: /Seleccionar Do/ }).check();
  await review.getByRole("button", { name: "Asignar a izquierda", exact: true }).click();
  await expect(review.getByText("Cambios sin guardar", { exact: true })).toBeVisible();
  await expect(review.getByRole("button", { name: "Practicar", exact: true })).toBeDisabled();
  await page.evaluate(() => { (window as unknown as { failSongSave: boolean }).failSongSave = false; });
  await review.getByRole("button", { name: "Guardar cambios", exact: true }).click();
  await expect(review.getByText("Guardado local", { exact: true })).toBeVisible();
  await expect(review.getByRole("cell", { name: "Izquierda · corregida", exact: true })).toBeVisible();
});

test("link failures retain input; private URLs, corrupt data and restricted sources never claim audio acquisition", async ({ page }) => {
  await page.goto("/"); await navigateArea(page, "Crear partitura");
  const url = page.getByLabel("Enlace de la canción", { exact: true });
  await url.fill("https://youtu.be/abcdefghijk?t=1m20s");
  await page.getByRole("button", { name: "Obtener audio del enlace" }).click();
  await expect(page.getByText(/La fuente restringe el acceso/)).toBeVisible();
  await expect(url).toHaveValue("https://youtu.be/abcdefghijk?t=1m20s");
  await page.getByRole("button", { name: "URL directa de audio o vídeo", exact: true }).click();
  await url.fill("http://127.0.0.1/private"); await page.getByRole("button", { name: "Obtener audio del enlace" }).click();
  await expect(page.getByText(/red privada, reservada o local/)).toBeVisible();
  await page.getByLabel("Subir audio o vídeo", { exact: true }).setInputFiles({ name: "corrupt.wav", mimeType: "audio/wav", buffer: Buffer.from("not audio") });
  await expect(page.getByText(/FFmpeg no pudo leer una pista de audio válida/)).toBeVisible();
});

test("distinct fragments, cancellation, retry and reload cannot exchange results or duplicate a job", async ({ page, request }) => {
  const bytes = await readFile(".local/audio-quality/do-re-mi.wav");
  const source = await (await request.post("/api/audio/sources?name=recuperacion.wav", { data: bytes, headers: { "Content-Type": "application/octet-stream" } })).json();
  await expect.poll(async () => (await (await request.get(`/api/audio/sources/${source.id}`)).json()).status).toBe("ready");
  const first = await (await request.post("/api/audio/jobs", { data: { sourceId: source.id, start: .25, end: 1.3 } })).json();
  const same = await (await request.post("/api/audio/jobs", { data: { sourceId: source.id, start: .25, end: 1.3 } })).json();
  expect(same.id).toBe(first.id);
  await request.post(`/api/audio/jobs/${first.id}/cancel`, { data: {} });
  await expect.poll(async () => (await (await request.get(`/api/audio/jobs/${first.id}`)).json()).status).toBe("cancelled");
  const second = await (await request.post("/api/audio/jobs", { data: { sourceId: source.id, start: 1.35, end: 3.5 } })).json();
  expect(second.id).not.toBe(first.id);
  await page.goto("/"); await navigateArea(page, "Crear partitura");
  await page.reload(); await navigateArea(page, "Crear partitura");
  await expect.poll(async () => (await (await request.get(`/api/audio/jobs/${second.id}`)).json()).status, { timeout: 60_000 }).toBe("completed");
  const result = await (await request.get(`/api/audio/jobs/${second.id}`)).json();
  expect(result.result.notes.some((n: { midi: number }) => n.midi === 62)).toBe(true);
  expect((await (await request.get(`/api/audio/jobs/${first.id}`)).json()).status).toBe("cancelled");
  await request.post(`/api/audio/jobs/${first.id}/retry`, { data: {} });
  await expect.poll(async () => (await (await request.get(`/api/audio/jobs/${first.id}`)).json()).status, { timeout: 60_000 }).toBe("completed");
});

test("controlled YouTube provider → selected offset → actual engine → saved OSMD score → hands → reopen", async ({ page, request }) => {
  await midi(page); await page.goto("/");
  await connectPiano(page);
  await navigateArea(page, "Crear partitura");
  const original = "https://www.youtube.com/watch?v=D-X1CwyQLYo&list=RDD-X1CwyQLYo&start_radio=1";
  await page.getByLabel("Enlace de la canción", { exact: true }).fill(original);
  const response = page.waitForResponse(r => r.url().endsWith("/sources/url") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Obtener audio del enlace" }).click();
  const source = await (await response).json();
  expect(source.url).toBe("https://www.youtube.com/watch?v=D-X1CwyQLYo");
  expect(source.originalUrl).toBe(original);
  expect(source.suggestedStart).toBe(0);
  await expect(page.getByText(/Duración de la fuente: 240/)).toBeVisible();
  await page.reload();
  // Reload creates a fresh mock port with permission still set to prompt.
  await connectPiano(page);
  await navigateArea(page, "Crear partitura");
  await expect(page.getByText(/Duración de la fuente: 240/)).toBeVisible();
  await page.getByLabel("Inicio en la fuente (segundos)", { exact: true }).fill("30");
  await page.getByLabel("Final en la fuente (segundos)", { exact: true }).fill("34");
  await page.getByRole("button", { name: "Obtener fragmento", exact: true }).dblclick();
  await expect(page.getByText("Audio disponible", { exact: true })).toBeVisible();
  const ready = await (await request.get(`/api/audio/sources/${source.id}`)).json();
  expect(ready.offset).toBe(30);
  expect(ready.bytes).toBeGreaterThan(1000);
  const duplicate = await (await request.post("/api/audio/sources/url", { data: { url: original } })).json();
  expect(duplicate.id).toBe(source.id);
  await page.getByLabel("Título de la partitura", { exact: true }).fill("Enlace · prueba controlada");
  await createScore(page);
  const review = page.getByRole("region", { name: "Revisión de la transcripción" });
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(review.getByText(/Audio del original: 30.00–34.00/)).toBeVisible();
  await expect(review.getByRole("row")).toHaveCount(4);
  await review.getByRole("checkbox", { name: /Seleccionar Do/ }).check();
  await review.getByRole("button", { name: "Asignar a izquierda", exact: true }).click();
  await expect(review.getByText("Guardado local", { exact: true })).toBeVisible();
  await review.getByRole("button", { name: "Practicar", exact: true }).click();
  await page.getByRole("radio", { name: "Derecha", exact: true }).check();
  await expect(page.getByTestId("score-expected-summary")).toContainText("Re");
  await emit(page, 62);
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
  await page.getByRole("radio", { name: "Izquierda", exact: true }).check();
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do");
  await emit(page, 60);
  await expect(page.getByTestId("practice-feedback")).toContainText("completado");
  await page.getByRole("radio", { name: "Ambas", exact: true }).check();
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do");
  // Reopening the persisted song must work with the entire audio service unavailable.
  await page.route("**/api/audio/**", route => route.fulfill({ status: 503, json: { error: "Desconectado para verificar persistencia" } }));
  await page.reload();
  await navigateArea(page, "Biblioteca");
  const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Enlace · prueba controlada", exact: true }) });
  await card.getByRole("button", { name: "Practicar", exact: true }).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
});

test("missing dependency offers configuration and recheck; acquisition cancellation survives reload", async ({ page }) => {
  await page.route("**/api/audio/health", route => route.fulfill({ json: { ready: true, provider: { provider: "yt-dlp", implemented: true, configured: true, available: false, status: "Falta una dependencia", missing: ["ffprobe"], checks: { ffprobe: { ok: false } } } } }));
  await page.goto("/");
  await navigateArea(page, "Crear partitura");
  await page.getByLabel("Enlace de la canción", { exact: true }).fill("https://youtu.be/Cancel00001");
  await page.getByRole("button", { name: "Revisar configuración", exact: true }).click();
  await expect(page.getByText(/Falta una dependencia: ffprobe/)).toBeVisible();
  await page.unroute("**/api/audio/health");
  await page.getByRole("button", { name: "Reintentar comprobación", exact: true }).click();
  await page.getByRole("button", { name: "Obtener audio del enlace", exact: true }).click();
  await page.getByRole("button", { name: "Cancelar adquisición", exact: true }).click();
  await expect(page.getByText("Cancelado", { exact: true }).first()).toBeVisible();
  await page.reload();
  await navigateArea(page, "Crear partitura");
  await expect(page.getByRole("button", { name: "Reintentar adquisición", exact: true })).toBeVisible();
  await expect(page.getByText("Audio disponible", { exact: true })).toHaveCount(0);
});
