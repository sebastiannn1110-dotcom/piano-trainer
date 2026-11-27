import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { CascadeCanvasElement, CascadeRenderMetrics } from "../src/features/cascade/ui/cascade-view";
import { bootCascade, cascadeMidiStatus, emitCascadeMidi, expectedCascadeNotes } from "./helpers/cascade-midi";
import { closePracticeOptions, openPracticeOptions, showPracticeSettings, navigateArea } from "./helpers/navigation";

const evidence = resolve(process.cwd(), "docs/cascade-evidence");
const catalogue = JSON.parse(readFileSync(resolve(process.cwd(), "src/features/learning/domain/learning-catalog.json"), "utf8")) as readonly { id: string }[];
test.describe.configure({ timeout: 90_000 });

async function openSong(page: Page, id = "learning-01-five-notes") {
  await page.getByLabel("Buscar canción", { exact: true }).fill(id);
  await page.locator(`[data-testid="learning-song-card"][data-song-id="${id}"]`).getByRole("button", { name: "Practicar", exact: true }).click();
  await expect(page.locator(`[data-score-selection="${id}"]`)).toHaveAttribute("data-score-session-state", "ready");
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready", { timeout: 30_000 });
}
async function metrics(page: Page): Promise<CascadeRenderMetrics> {
  return page.getByTestId("cascade-canvas").evaluate(canvas => (canvas as CascadeCanvasElement).cascadeMetrics!);
}
async function cascade(page: Page) {
  await page.getByRole("button", { name: "Cascada", exact: true }).click();
  await expect.poll(async () => (await metrics(page))?.visibleBars ?? 0).toBeGreaterThan(0);
}
async function score(page: Page) {
  await page.getByRole("button", { name: "Partitura", exact: true }).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
}
async function waitForPausedCanvas(page: Page) {
  await expect(page.getByTestId("rhythm-practice-status")).toHaveAttribute("data-transport-state", "paused");
  await expect.poll(async () => page.evaluate(async () => {
    // The transport publishes immediately; Canvas presents that state on its
    // next animation frame. Observe that frame before recording a baseline.
    await new Promise<void>(resolveFrame => requestAnimationFrame(() => resolveFrame()));
    const beat = (document.querySelector('[data-testid="cascade-canvas"]') as CascadeCanvasElement).cascadeMetrics!.beat;
    const reportedBeat = Number(document.querySelector('[data-testid="rhythm-practice-status"]')!.getAttribute("data-musical-beat"));
    // The public diagnostic deliberately exposes three decimal places.
    return Math.abs(Number(beat.toFixed(3)) - reportedBeat);
  })).toBeLessThan(1e-5);
}
async function resumeLearning(page: Page) {
  const resume = page.getByRole("button", { name: "Activar evaluación", exact: true });
  if (await resume.isVisible()) await resume.click();
}
async function setOption(page: Page, tab: "Práctica" | "Vista" | "Teclado", name: string, value: string) {
  await showPracticeSettings(page, tab);
  await page.getByRole("combobox", { name, exact: true }).selectOption(value);
  await closePracticeOptions(page);
}
async function playCurrent(page: Page) {
  await resumeLearning(page);
  const before = await page.getByTestId("score-position").textContent();
  const notes = await expectedCascadeNotes(page);
  expect(notes.length).toBeGreaterThan(0);
  await emitCascadeMidi(page, [...notes.map(note => [0x90, note, 90]), ...notes.map(note => [0x80, note, 0])]);
  await expect(page.getByTestId("score-position")).not.toHaveText(before!);
}
async function assertAlignment(page: Page) {
  await expect.poll(async () => page.getByTestId("cascade-canvas").evaluate(canvas => {
    const state = (canvas as CascadeCanvasElement).cascadeMetrics;
    if (!state?.bars.length) return 1000;
    const canvasLeft = canvas.getBoundingClientRect().left;
    return Math.max(...state.bars.map(bar => {
      const key = document.querySelector(`[data-midi-note="${bar.midiNumber}"]`)!.getBoundingClientRect();
      return Math.abs(key.x + key.width / 2 - canvasLeft - bar.centerX);
    }));
  })).toBeLessThan(1);
}
async function layout(page: Page, view: "score" | "cascade") {
  const handsControl = page.getByRole("group", { name: "Foco de manos" });
  const handsInPanel = !await handsControl.isVisible();
  if (handsInPanel) await showPracticeSettings(page, "Práctica");
  const hands = await handsControl.boundingBox();
  if (handsInPanel) await closePracticeOptions(page);
  const area = await page.locator(view === "score" ? "[data-score-scroll]" : '[data-testid="cascade-view"]').boundingBox();
  const keys = await page.getByTestId("virtual-keyboard").boundingBox();
  const panel = await page.getByTestId("virtual-keyboard-panel").boundingBox();
  const controls = await page.locator('[aria-label="Controles de práctica"]').boundingBox();
  const viewport = page.viewportSize()!;
  for (const [name, box] of Object.entries({ area, panel, controls, hands })) {
    expect(box, name).not.toBeNull();
    expect(box!.x, name).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width, name).toBeLessThanOrEqual(viewport.width + 1);
    expect(box!.y, name).toBeGreaterThanOrEqual(-1);
    expect(box!.y + box!.height, name).toBeLessThanOrEqual(viewport.height + 1);
  }
  expect(area!.height).toBeGreaterThan(viewport.width >= 1000 ? 170 : 90);
  expect(keys!.height).toBeGreaterThanOrEqual(70);
  expect(area!.y + area!.height).toBeLessThanOrEqual(panel!.y + 1);
  expect(keys!.y + keys!.height).toBeLessThanOrEqual(viewport.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  if (view === "cascade") {
    const canvas = await page.getByTestId("cascade-canvas").boundingBox();
    expect(keys!.y - (canvas!.y + canvas!.height)).toBeLessThanOrEqual(3);
    await assertAlignment(page);
  }
  return { viewport, area, keys, controls, hands };
}

for (const viewport of [{ width: 1366, height: 768 }, { width: 1280, height: 720 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
  for (const theme of ["light", "dark"] as const) {
    test(`real score/cascade and piano fit ${viewport.width}x${viewport.height} ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await bootCascade(page, theme);
      await openSong(page);
      mkdirSync(evidence, { recursive: true });
      for (const view of ["score", "cascade"] as const) {
        if (view === "cascade") await cascade(page);
        const boxes = await layout(page, view);
        const path = resolve(evidence, `${view}-${viewport.width}-${theme}.png`);
        await page.screenshot({ path, animations: "disabled" });
        writeFileSync(resolve(evidence, `${view}-${viewport.width}-${theme}.json`), JSON.stringify({ ...boxes, simulatedMidi: true }, null, 2));
        await testInfo.attach(`${view}-${theme}`, { path, contentType: "image/png" });
      }
      expect(errors).toEqual([]);
      expect((await cascadeMidiStatus(page)).listeners).toBe(1);
    });
  }
}

test("a partial chord survives view switches; wrong notes, pedal and release do not advance", async ({ page }) => {
  await bootCascade(page);
  await openSong(page, "learning-09-nocturne");
  const position = await page.getByTestId("score-position").textContent();
  const notes = await expectedCascadeNotes(page);
  expect(notes.length).toBeGreaterThan(1);
  await emitCascadeMidi(page, [[0x90, notes[0]!, 90], [0x80, notes[0]!, 0]]);
  await expect(page.getByTestId("practice-feedback")).toContainText("falta");
  await cascade(page);
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  await expect(page.getByTestId("practice-feedback")).toContainText("falta");
  await emitCascadeMidi(page, [...notes.slice(1).map(note => [0x90, note, 90]), ...notes.slice(1).map(note => [0x80, note, 0])]);
  await expect(page.getByTestId("score-position")).not.toHaveText(position!);
  // Repeat in the opposite direction with a fresh chord; the existing 800 ms
  // chord window remains in force, so do not spend it awaiting SVG readiness.
  for (let i = 0; (await expectedCascadeNotes(page)).length < 2 && i < 8; i++) await playCurrent(page);
  const reverseNotes = await expectedCascadeNotes(page);
  expect(reverseNotes.length).toBeGreaterThan(1);
  const reversePosition = await page.getByTestId("score-position").textContent();
  await emitCascadeMidi(page, [[0x90, reverseNotes[0]!, 90], [0x80, reverseNotes[0]!, 0]]);
  await page.getByRole("button", { name: "Partitura", exact: true }).click();
  await emitCascadeMidi(page, [...reverseNotes.slice(1).map(note => [0x90, note, 90]), ...reverseNotes.slice(1).map(note => [0x80, note, 0])]);
  await expect(page.getByTestId("score-position")).not.toHaveText(reversePosition!);
  await cascade(page);
  const next = await page.getByTestId("score-position").textContent();
  await emitCascadeMidi(page, [[0x90, 61, 80], [0xb0, 64, 127], [0x80, 61, 0]]);
  await expect(page.locator('[data-midi-note="61"]')).toHaveAttribute("data-feedback", "incorrect");
  await expect(page.locator('[data-midi-note="61"]')).toHaveAttribute("data-sustained", "true");
  await expect(page.getByTestId("score-position")).toHaveText(next!);
  await emitCascadeMidi(page, [[0xb0, 64, 0]]);
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
  for (let i = 0; i < 24; i++) await playCurrent(page);
  await assertAlignment(page);
  expect((await metrics(page)).beat).toBeGreaterThan(10);
  await page.setViewportSize({ width: 1280, height: 720 });
  await setOption(page, "Teclado", "Rango visible del teclado", "song");
  await assertAlignment(page);
  await page.getByTestId("virtual-keyboard-scroll").evaluate(element => { element.scrollLeft += 120; });
  await assertAlignment(page);
  const before = await page.getByTestId("score-position").textContent();
  await score(page);
  await expect(page.getByTestId("score-position")).toHaveText(before!);
  await expect.poll(async () => {
    const viewport = await page.locator("[data-score-scroll]").boundingBox();
    const cursor = await page.locator('[data-practice-cursor]').boundingBox();
    return !!cursor && !!viewport && cursor.x >= viewport.x && cursor.x < viewport.x + viewport.width;
  }).toBe(true);
});

test("names, octaves and hands alter presentation without changing pitches or evaluation", async ({ page }) => {
  await bootCascade(page);
  await openSong(page, "learning-02-ode");
  await cascade(page);
  const firstNotes = await expectedCascadeNotes(page);
  const position = await page.getByTestId("score-position").textContent();
  await expect(page.getByTestId("cascade-view")).toContainText("Mi4");
  await setOption(page, "Vista", "Nombres de notas", "letters");
  await expect(page.getByTestId("cascade-view")).toContainText("E4");
  expect(await expectedCascadeNotes(page)).toEqual(firstNotes);
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  await showPracticeSettings(page, "Vista");
  await page.getByRole("checkbox", { name: "Mostrar octava" }).uncheck();
  await closePracticeOptions(page);
  await expect(page.getByTestId("cascade-view")).not.toContainText("E4");
  await page.getByRole("radio", { name: "Izquierda", exact: true }).check();
  await expect.poll(async () => {
    const bars = (await metrics(page)).bars;
    return bars.length > 0 && bars.every(bar => bar.hand === "left");
  }).toBe(true);
  await expect.poll(async () => expectedCascadeNotes(page)).toEqual(
    [...new Set((await metrics(page)).bars.filter(bar => bar.status === "expected").map(bar => bar.midiNumber))].sort((a, b) => a - b),
  );
  const left = await expectedCascadeNotes(page);
  await page.getByRole("radio", { name: "Derecha", exact: true }).check();
  await expect.poll(async () => {
    const bars = (await metrics(page)).bars;
    return bars.length > 0 && bars.every(bar => bar.hand === "right");
  }).toBe(true);
  await expect.poll(async () => expectedCascadeNotes(page)).toEqual(
    [...new Set((await metrics(page)).bars.filter(bar => bar.status === "expected").map(bar => bar.midiNumber))].sort((a, b) => a - b),
  );
  const right = await expectedCascadeNotes(page);
  expect([...left, ...right].sort((a, b) => a - b)).toEqual(firstNotes);
  await page.getByRole("radio", { name: "Ambas", exact: true }).check();
  await expect.poll(async () => expectedCascadeNotes(page)).toEqual(firstNotes);
  await playCurrent(page);
  await page.reload();
  await expect(page.getByTestId("learning-song-card")).toHaveCount(20);
  await expect(page.getByTestId("cascade-view")).toHaveCount(0);
  await page.getByRole("button", { name: "Continuar donde iba", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cascada", exact: true })).toHaveAttribute("aria-pressed", "true");
  await showPracticeSettings(page, "Vista");
  await expect(page.getByRole("combobox", { name: "Nombres de notas" })).toHaveValue("letters");
  await expect(page.getByRole("checkbox", { name: "Mostrar octava" })).not.toBeChecked();
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("rhythm canvas follows the one transport through pause, view switch and tempo change", async ({ page }) => {
  await bootCascade(page);
  await openSong(page);
  await cascade(page);
  await setOption(page, "Práctica", "Modo de práctica", "rhythm");
  await page.getByRole("button", { name: /Iniciar ritmo/ }).click();
  await expect.poll(async () => (await metrics(page)).beat, { timeout: 10_000 }).toBeGreaterThan(.2);
  await page.getByRole("button", { name: /Pausar/, exact: false }).click();
  await waitForPausedCanvas(page);
  const pausedBeat = (await metrics(page)).beat;
  await page.waitForTimeout(250);
  expect((await metrics(page)).beat).toBeCloseTo(pausedBeat, 2);
  await setOption(page, "Práctica", "Velocidad", "75");
  await score(page);
  await cascade(page);
  await waitForPausedCanvas(page);
  expect((await metrics(page)).beat).toBeCloseTo(pausedBeat, 2);
  await page.getByRole("button", { name: /Reanudar/ }).click();
  await expect.poll(async () => (await metrics(page)).beat).toBeGreaterThan(pausedBeat + .2);
  const comparison = await page.evaluate(() => ({
    canvasBeat: (document.querySelector('[data-testid="cascade-canvas"]') as CascadeCanvasElement).cascadeMetrics!.beat,
    transportBeat: Number(document.querySelector('[data-testid="rhythm-practice-status"]')!.getAttribute("data-musical-beat")),
  }));
  expect(Math.abs(comparison.canvasBeat - comparison.transportBeat)).toBeLessThan(.12);
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("hiding the tab pauses the shared transport and returning does not invent elapsed notes", async ({ page }) => {
  await bootCascade(page);
  await openSong(page);
  await cascade(page);
  await setOption(page, "Práctica", "Modo de práctica", "rhythm");
  await page.getByRole("button", { name: /Iniciar ritmo/ }).click();
  await expect(page.getByTestId("rhythm-practice-status")).toHaveAttribute("data-transport-state", /count-in|running/);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const transport = page.getByTestId("rhythm-practice-status");
  await expect(transport).toHaveAttribute("data-transport-state", "paused");
  const beat = await transport.getAttribute("data-musical-beat");
  const missed = await page.getByTestId("rhythm-missed-notes").textContent();
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(transport).toHaveAttribute("data-transport-state", "paused");
  await expect(transport).toHaveAttribute("data-musical-beat", beat!);
  await expect(page.getByTestId("rhythm-missed-notes")).toHaveText(missed!);
  await expect.poll(async () => (await metrics(page)).beat).toBeCloseTo(Number(beat), 2);
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

async function importXml(page: Page, xml: string, title: string) {
  await openPracticeOptions(page, true);
  await page.getByLabel("Archivo de partitura").setInputFiles({ name: "cascade-verification.musicxml", mimeType: "application/vnd.recordare.musicxml+xml", buffer: Buffer.from(xml) });
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await closePracticeOptions(page);
  await expect.poll(async () => (await metrics(page))?.totalBars ?? 0).toBeGreaterThan(0);
}

test("imported sharps, flats, ties, unequal chords, A0 and C8 remain aligned and correctly named", async ({ page }) => {
  await bootCascade(page);
  await openSong(page);
  await cascade(page);
  const xml = `<score-partwise version="4.0"><work><work-title>Extremos y ligaduras originales</work-title></work>
    <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">
    <measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
    <note><pitch><step>C</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><type>quarter</type></note>
    <note><chord/><pitch><step>A</step><octave>0</octave></pitch><duration>16</duration><tie type="start"/><type>whole</type></note>
    <note><chord/><pitch><step>C</step><octave>8</octave></pitch><duration>8</duration><type>half</type></note>
    <note><pitch><step>D</step><alter>-1</alter><octave>4</octave></pitch><duration>4</duration><type>quarter</type></note>
    <note><rest/><duration>8</duration><type>half</type></note></measure>
    <measure number="2"><note><pitch><step>A</step><octave>0</octave></pitch><duration>16</duration><tie type="stop"/><type>whole</type></note></measure>
    <measure number="3"><note><pitch><step>C</step><octave>8</octave></pitch><duration>4</duration><type>quarter</type></note>
    <note><pitch><step>C</step><octave>8</octave></pitch><duration>4</duration><type>quarter</type></note><note><rest/><duration>8</duration><type>half</type></note></measure></part></score-partwise>`;
  await importXml(page, xml, "Extremos y ligaduras originales");
  expect((await metrics(page)).totalBars).toBe(6);
  await expect(page.getByTestId("cascade-view")).toContainText("Do♯4");
  await expect(page.getByTestId("cascade-view")).toContainText("Re♭4");
  await page.getByTestId("virtual-keyboard-scroll").evaluate(element => { element.scrollLeft = 0; });
  await assertAlignment(page);
  await expect.poll(async () => (await metrics(page)).bars.some(bar => bar.midiNumber === 21)).toBe(true);
  const bass = (await metrics(page)).bars.find(bar => bar.midiNumber === 21)!;
  const sharp = (await metrics(page)).bars.find(bar => bar.label === "Do♯4")!;
  expect(bass.attackY).toBe(sharp.attackY);
  expect(bass.height / sharp.height).toBeCloseTo(8);
  await page.getByTestId("virtual-keyboard-scroll").evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await assertAlignment(page);
  await expect.poll(async () => (await metrics(page)).bars.some(bar => bar.midiNumber === 108)).toBe(true);
  await setOption(page, "Vista", "Nombres de notas", "letters");
  await expect(page.getByTestId("cascade-view")).toContainText("C♯4");
  await expect(page.getByTestId("cascade-view")).toContainText("D♭4");
  expect(await expectedCascadeNotes(page)).toEqual([21, 61, 108]);
  // The visible range never limits the evaluator: bass is now offscreen.
  await playCurrent(page);
  expect(await expectedCascadeNotes(page)).toEqual([61]);
});

test("each of the hundred included scores creates a real offline canvas from its own timeline", async ({ page }) => {
  test.setTimeout(240_000);
  await page.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await bootCascade(page);
  expect(catalogue).toHaveLength(100);
  const ids = catalogue.map(song => song.id);
  await openSong(page);
  await cascade(page);
  for (const id of ids) {
    await navigateArea(page, "Aprender");
    await page.getByLabel("Buscar canción", { exact: true }).fill(id);
    await page.locator(`[data-testid="learning-song-card"][data-song-id="${id}"]`).getByRole("button", { name: "Practicar", exact: true }).click();
    await expect(page.locator(`[data-score-selection="${id}"]`)).toHaveAttribute("data-score-session-state", "ready");
    await expect.poll(async () => (await metrics(page))?.totalBars ?? 0).toBeGreaterThan(8);
    const notes = await expectedCascadeNotes(page);
    expect(notes.length).toBeGreaterThan(0);
    await assertAlignment(page);
  }
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("real canvas renders dense imported MusicXML and measures frame work", async ({ page }, testInfo) => {
  await bootCascade(page);
  await openSong(page);
  await cascade(page);
  const notes = Array.from({ length: 8 }, () => ["C", "E", "G", "B"].map((step, index) => `<note>${index ? "<chord/>" : ""}<pitch><step>${step}</step><octave>4</octave></pitch><duration>1</duration><type>eighth</type></note>`).join("")).join("");
  const measures = Array.from({ length: 128 }, (_, i) => `<measure number="${i + 1}">${i === 0 ? "<attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>" : ""}${notes}</measure>`).join("");
  await importXml(page, `<score-partwise version="4.0"><work><work-title>Prueba densa original</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${measures}</part></score-partwise>`, "Prueba densa original");
  expect((await metrics(page)).totalBars).toBe(4096);
  expect((await metrics(page)).visibleBars).toBeLessThan(100);
  await setOption(page, "Práctica", "Modo de práctica", "rhythm");
  await page.getByRole("button", { name: /Iniciar ritmo/ }).click();
  await expect.poll(async () => (await metrics(page)).frameCount, { timeout: 20_000 }).toBeGreaterThan(100);
  const measured = await metrics(page);
  const times = [...measured.recentDrawMs].sort((a, b) => a - b);
  const report = { totalBars: measured.totalBars, visibleBars: measured.visibleBars, frameCount: measured.frameCount, medianDrawMs: times[Math.floor(times.length / 2)], p95DrawMs: times[Math.floor(times.length * .95)], maxDrawMs: measured.maxDrawMs, simulatedMidi: true, renderer: "Canvas 2D real de Chromium", viewport: page.viewportSize() };
  mkdirSync(evidence, { recursive: true });
  writeFileSync(resolve(evidence, "dense-render-performance.json"), JSON.stringify(report, null, 2));
  await testInfo.attach("dense-render-performance", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
  await page.getByRole("button", { name: /Pausar/, exact: false }).click();
  await expect(page.getByTestId("rhythm-practice-status")).toHaveAttribute("data-transport-state", "paused");
  await assertAlignment(page);
});
