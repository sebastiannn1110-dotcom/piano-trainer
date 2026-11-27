import { openPracticeOptions, openTechnicalPractice } from "./helpers/navigation";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import JSZip from "jszip";
import { expect, test, type Page } from "@playwright/test";

async function dropFile(page: Page, name: string, bytes: Uint8Array) {
  const transfer = await page.evaluateHandle(({ name, bytes }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], name));
    return transfer;
  }, { name, bytes: Array.from(bytes) });
  await page.getByTestId("score-file-dropzone").dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
}

test("drops MusicXML and compressed MXL, preserves the score on unsupported files", async ({ page }) => {
  await page.goto("/");
  await openTechnicalPractice(page);
  await openPracticeOptions(page, true);
  const xml = await readFile(resolve("public/scores/do-re-mi.musicxml"));
  await dropFile(page, "sin-extension", xml);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ejercicio de prueba — Do Re Mi");
  await expect(page.locator('[data-render-state="ready"]')).toBeVisible();
  const zip = new JSZip().file("score.xml", await readFile(resolve("public/scores/do-mi-sol.musicxml")));
  await dropFile(page, "acorde.mxl", await zip.generateAsync({ type: "uint8array" }));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ejercicio de prueba — Do Mi Sol");
  await dropFile(page, "documento.txt", new TextEncoder().encode("no contiene notas"));
  await expect(page.locator('[data-score-error-kind="import"]')).toContainText("No podemos convertir este tipo de archivo");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ejercicio de prueba — Do Mi Sol");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("shows conversion progress and loads the converted score", async ({ page }) => {
  const xml = await readFile(resolve("public/scores/do-re-mi.musicxml"));
  let finish: () => void = () => undefined;
  const waiting = new Promise<void>((done) => { finish = done; });
  await page.route("**/api/scores/convert", async (route) => {
    await waiting;
    await route.fulfill({ status: 200, contentType: "application/octet-stream", body: xml });
  });
  await page.goto("/");
  await openTechnicalPractice(page);
  await openPracticeOptions(page, true);
  await dropFile(page, "partitura.pdf", new TextEncoder().encode("%PDF-1.7"));
  await expect(page.getByText("Reconociendo las notas…", { exact: true })).toBeVisible();
  finish();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ejercicio de prueba — Do Re Mi");
  await expect(page.getByText("Cargada: partitura.pdf")).toBeVisible();
});

test("converts a real PDF of the included original exercise with local Audiveris", async ({ page, context }, testInfo) => {
  test.skip(process.env.PIANO_TEST_OMR !== "1", "Requires npm run setup:omr; enable with PIANO_TEST_OMR=1.");
  test.setTimeout(240_000);
  await page.goto("/");
  await openTechnicalPractice(page);
  await openPracticeOptions(page, true);
  await page.getByLabel("Ejercicio MusicXML").selectOption("do-re-mi");
  await expect(page.locator('[data-render-state="ready"]')).toBeVisible();
  // The practice SVG uses a horizontal layout and viewport-specific styles.
  // Cloning it produced a blank 661-byte PDF. Generate a standalone printed
  // score from the same original MusicXML, independently of practice layout.
  const xml = await readFile(resolve("public/scores/do-re-mi.musicxml"), "utf8");
  const printPage = await context.newPage();
  await printPage.setViewportSize({ width: 794, height: 1123 });
  await printPage.setContent('<html><body style="margin:40px;background:white"><div id="print-score"></div></body></html>');
  await printPage.addScriptTag({ path: resolve("node_modules/opensheetmusicdisplay/build/opensheetmusicdisplay.min.js") });
  await printPage.evaluate(async (content) => {
    const runtime = (window as typeof window & { opensheetmusicdisplay: typeof import("opensheetmusicdisplay") }).opensheetmusicdisplay;
    const score = new runtime.OpenSheetMusicDisplay("print-score", {
      backend: "svg", drawTitle: false, autoResize: false,
      renderSingleHorizontalStaffline: false,
    });
    await score.load(content);
    score.render();
  }, xml);
  const printSvg = printPage.locator("#print-score svg");
  await expect(printSvg).toHaveCount(1);
  const printGeometry = await printSvg.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const ink = (element as SVGSVGElement).getBBox();
    return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom, inkWidth: ink.width, inkHeight: ink.height, paths: element.querySelectorAll("path").length };
  });
  expect(printGeometry.paths).toBeGreaterThan(5);
  expect(printGeometry.inkWidth).toBeGreaterThan(0);
  expect(printGeometry.inkHeight).toBeGreaterThan(0);
  expect(printGeometry.left).toBeGreaterThanOrEqual(0);
  expect(printGeometry.right).toBeLessThanOrEqual(794);
  expect(printGeometry.top).toBeGreaterThanOrEqual(0);
  expect(printGeometry.bottom).toBeLessThanOrEqual(1123);
  await printPage.screenshot({ path: testInfo.outputPath("partitura-original.png") });
  const pdf = await printPage.pdf({ format: "A4", printBackground: true, path: testInfo.outputPath("partitura-original.pdf") });
  await printPage.close();
  await testInfo.attach("partitura-original.pdf", { body: pdf, contentType: "application/pdf" });
  const conversion = page.waitForResponse("**/api/scores/convert", { timeout: 200_000 });
  await dropFile(page, "ejercicio.pdf", pdf);
  const response = await conversion;
  expect(response.status(), response.ok() ? "" : await response.text()).toBe(200);
  await expect(page.getByText("Cargada: ejercicio.pdf")).toBeVisible({ timeout: 200_000 });
  await expect(page.locator('[data-render-state="ready"]')).toBeVisible();
  await expect(page.locator('[data-score-error-kind="import"]')).toHaveCount(0);
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do4");
  await page.screenshot({ path: testInfo.outputPath("pdf-convertido.png"), fullPage: true });
});
