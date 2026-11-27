import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";

// Explicit opt-in: the normal regression never depends on a public host.
test("authorized public URL → actual download → fragment → CPU inference → saved score", async ({ page }) => {
  test.setTimeout(150_000);
  const url = "https://upload.wikimedia.org/wikipedia/commons/9/97/Beethoven_Sonate_n14_1er_mvt.wav";
  await page.goto("/");
  await page.getByRole("button", { name: "Crear partitura", exact: true }).click();
  await page.getByRole("button", { name: "URL directa de audio o vídeo", exact: true }).click();
  await page.getByLabel("Enlace de la canción", { exact: true }).fill(url);
  await page.getByRole("button", { name: "Obtener audio del enlace" }).click();
  await expect(page.getByText("Audio disponible", { exact: true })).toBeVisible({ timeout: 100_000 });
  await expect(page.getByRole("button", { name: "Crear partitura", exact: true }).last()).toBeDisabled();
  await page.getByRole("combobox", { name: "Selección", exact: true }).selectOption("fragment");
  await page.getByLabel("Inicio (segundos)", { exact: true }).fill("0");
  await page.getByLabel("Final (segundos)", { exact: true }).fill("12");
  await page.getByLabel("Título de la partitura", { exact: true }).fill("Beethoven · URL verificada");
  await page.getByRole("button", { name: "Reproducir fragmento", exact: true }).click();
  await expect.poll(() => page.locator('audio[aria-label="Vista previa del audio"]').evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Crear partitura", exact: true }).last().click();
  const review = page.getByRole("region", { name: "Revisión de la transcripción" });
  await expect(review).toBeVisible({ timeout: 60_000 });
  await expect(review.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(review.locator(".vf-notehead")).not.toHaveCount(0);
  await page.getByRole("button", { name: "Mi biblioteca", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Beethoven · URL verificada", exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Copia de seguridad", exact: true }).click();
  const file = await (await download).path();
  const song = JSON.parse(await readFile(file!, "utf8")).songs.find((s: { title: string }) => s.title === "Beethoven · URL verificada");
  expect(song.source.kind).toBe("direct");
  expect(song.source.url).toBe(url);
  expect(song.fragment).toEqual({ start: 0, end: 12 });
  expect(song.original.notes).toHaveLength(60);
  expect(song.audioBase64.length).toBeGreaterThan(1000);
  await writeFile(".local/audio-quality/remote-ui.json", JSON.stringify({
    source: song.source, fragment: song.fragment, notes: song.original.notes.length,
    engine: song.original.engine, musicXmlBytes: song.musicXml.length, midiBytes: song.midi.length,
    performer: "Dorian Pâquet (Hérisson grognon)", license: "CC BY-SA 4.0",
    attribution: "https://commons.wikimedia.org/wiki/File:Beethoven_Sonate_n14_1er_mvt.wav",
  }, null, 2));
});
