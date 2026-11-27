import { expect, test } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { TranscribedSong } from "../src/features/transcription/domain/types";

// Opt-in real acquisition: © 2008 Blender Foundation / www.bigbuckbunny.org.
// Film CC BY 3.0: https://peach.blender.org/about/ . No piano accuracy claim.
test("authorized YouTube control → actual fragment → Basic Pitch → rendered and exported score", async ({ page, request }) => {
  test.setTimeout(600_000);
  await mkdir(".local/audio-diagnosis", { recursive: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Crear partitura", exact: true }).click();
  await page.getByLabel("Enlace de la canción", { exact: true }).fill("https://www.youtube.com/watch?v=aqz-KE-bpKQ");
  const response = page.waitForResponse(r => r.url().endsWith("/sources/url") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Obtener audio del enlace", exact: true }).click();
  const source = await (await response).json();
  await expect.poll(async () => (await (await request.get(`/api/audio/sources/${source.id}`)).json()).status, { timeout: 90_000 }).not.toBe("preparing");
  const metadata = await (await request.get(`/api/audio/sources/${source.id}`)).json();
  await writeFile(".local/audio-diagnosis/control-metadata.json", JSON.stringify(metadata, null, 2));
  expect(metadata.status, JSON.stringify(metadata)).toBe("awaiting_selection");
  await page.getByLabel("Inicio en la fuente (segundos)", { exact: true }).fill("40");
  await page.getByLabel("Final en la fuente (segundos)", { exact: true }).fill("52");
  await page.getByRole("button", { name: "Obtener fragmento", exact: true }).click();
  await expect.poll(async () => (await (await request.get(`/api/audio/sources/${source.id}`)).json()).status, { timeout: 250_000 }).not.toBe("preparing");
  const ready = await (await request.get(`/api/audio/sources/${source.id}`)).json();
  await writeFile(".local/audio-diagnosis/control-acquisition.json", JSON.stringify(ready, null, 2));
  expect(ready.status, JSON.stringify(ready)).toBe("ready");
  expect(ready.downloadedBytes).toBeGreaterThan(1000);
  expect(ready.offset).toBe(40);
  await page.getByLabel("Título de la partitura", { exact: true }).fill("Blender · control de adquisición");
  await page.getByRole("button", { name: "Crear partitura", exact: true }).last().click();
  const review = page.getByRole("region", { name: "Revisión de la transcripción" });
  await expect(review).toBeVisible({ timeout: 240_000 });
  await expect(review.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(review.locator(".vf-notehead")).not.toHaveCount(0);
  await review.screenshot({ path: ".local/audio-diagnosis/control-score.png" });
  await page.getByRole("button", { name: "Mi biblioteca", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Copia de seguridad", exact: true }).click();
  const backup = JSON.parse(await readFile((await (await download).path())!, "utf8"));
  const song: TranscribedSong = backup.songs.find((s: TranscribedSong) => s.title === "Blender · control de adquisición");
  expect(song.original.notes.length).toBeGreaterThan(0);
  expect(song.musicXml).toContain("score-partwise");
  await writeFile(".local/audio-diagnosis/control-score.musicxml", song.musicXml);
  await writeFile(".local/audio-diagnosis/control-score.json", JSON.stringify({ checkedAt: new Date().toISOString(), test: "real-youtube-acquisition-to-score", source: song.source, fragment: song.fragment,
    notes: song.original.notes.length, engine: song.original.engine, musicXmlBytes: song.musicXml.length,
    attribution: "© 2008 Blender Foundation / www.bigbuckbunny.org", license: "CC BY 3.0", licenseSource: "https://peach.blender.org/about/",
    modifications: "Audio fragment 40–52 s; automatic transcription, no musical accuracy claim.",
  }, null, 2));
});
