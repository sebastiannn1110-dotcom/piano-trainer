import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { CascadeCanvasElement } from "../src/features/cascade/ui/cascade-view";
import { installCascadeMidi, cascadeMidiStatus, emitCascadeMidi } from "./helpers/cascade-midi";

test.describe.configure({ timeout: 90_000 });

async function openPractice(page: Page, song = "learning-01-five-notes") {
  await installCascadeMidi(page);
  await page.goto("/");
  await page.getByLabel("Buscar canción", { exact: true }).fill(song);
  await page.locator(`[data-song-id="${song}"]`).getByRole("button", { name: "Practicar", exact: true }).click();
  await expect(page.locator(`[data-score-selection="${song}"]`)).toHaveAttribute("data-score-session-state", "ready");
  await expect.poll(async () => (await cascadeMidiStatus(page)).listeners).toBe(1);
}

async function settings(page: Page, tab: string) {
  const open = page.getByRole("button", { name: "Mostrar ajustes", exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole("tab", { name: tab, exact: true }).click();
}

async function variant(page: Page, name: "Clásica" | "Perspectiva" | "Manos separadas") {
  await settings(page, "Vista");
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: "Ocultar ajustes", exact: true }).click();
  await expect.poll(async () => page.getByTestId("cascade-canvas").evaluateAll(canvases => canvases.every(canvas => ((canvas as CascadeCanvasElement).cascadeMetrics?.frameCount ?? 0) > 0))).toBe(true);
}

async function currentNotes(page: Page) {
  return page.locator('[data-midi-note][data-expected="true"]').evaluateAll(keys => [...new Set(keys.map(key => Number(key.getAttribute("data-midi-note"))))].sort((a, b) => a - b));
}

async function measurements(page: Page) {
  return page.locator("[data-cascade-hand]").evaluateAll(panels => panels.map(panel => {
    const canvas = panel.querySelector("canvas") as CascadeCanvasElement;
    const frame = canvas.cascadeMetrics!;
    const canvasBox = canvas.getBoundingClientRect();
    const bed = panel.querySelector('[data-testid="virtual-keyboard"]')!.getBoundingClientRect();
    const viewport = panel.querySelector('[data-testid="virtual-keyboard-scroll"]')!.getBoundingClientRect();
    const expectedKeys = Array.from(panel.querySelectorAll('[data-expected="true"]'));
    const expectedOutside = expectedKeys.some(element => { const box = element.getBoundingClientRect(); return box.left < viewport.left - 1 || box.right > viewport.right + 1; });
    const errors = frame.bars.map(bar => {
      const key = panel.querySelector(`[data-midi-note="${bar.midiNumber}"]`)!.getBoundingClientRect();
      return Math.abs(key.left + key.width / 2 - canvasBox.left - bar.centerX);
    });
    return { hand: panel.getAttribute("data-cascade-hand"), width: canvasBox.width, musicHeight: canvasBox.height,
      keyboardHeight: bed.height, keyboardBottom: bed.bottom, strikeGap: bed.top - canvasBox.top - frame.strikeY,
      expectedOutside, maxHorizontalError: Math.max(0, ...errors), bars: frame.bars.length, labels: frame.bars.filter(bar => bar.labelBounds).length,
      projection: frame.variant, beat: frame.beat };
  }));
}

test("all three real cascade renderers retain aligned, legible music through resize and pan", async ({ page }) => {
  await page.setViewportSize({ width: 1304, height: 590 });
  await openPractice(page, "learning-09-nocturne");
  const evidence = resolve("docs/cascade-variants-evidence");
  mkdirSync(evidence, { recursive: true });
  const reports = [];
  for (const viewport of [{ width: 1304, height: 590 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
    await page.setViewportSize(viewport);
    for (const name of ["Clásica", "Perspectiva", "Manos separadas"] as const) {
      await variant(page, name);
      await expect.poll(async () => (await measurements(page)).every(panel => panel.maxHorizontalError < 1 && panel.strikeGap <= 3 && panel.strikeGap >= 0 && !panel.expectedOutside)).toBe(true);
      const measured = await measurements(page);
      for (const panel of measured) {
        expect(panel.musicHeight).toBeGreaterThanOrEqual(140);
        expect(panel.keyboardHeight).toBeGreaterThanOrEqual(80);
        expect(panel.keyboardBottom).toBeLessThanOrEqual(viewport.height);
        expect(panel.labels).toBeGreaterThan(0);
      }
      if (name === "Manos separadas") expect(measured.map(panel => panel.hand).sort()).toEqual(["left", "right"]);
      reports.push({ viewport, name, panels: measured, midi: "simulated" });
      await page.screenshot({ path: resolve(evidence, `${name}-${viewport.width}x${viewport.height}.png`), animations: "disabled" });
      const firstScroll = page.getByTestId("virtual-keyboard-scroll").first();
      await firstScroll.evaluate(element => { element.scrollLeft = Math.min(element.scrollLeft + 70, element.scrollWidth - element.clientWidth); });
      await expect.poll(async () => (await measurements(page)).every(panel => panel.maxHorizontalError < 1)).toBe(true);
    }
  }
  writeFileSync(resolve(evidence, "geometry.json"), JSON.stringify(reports, null, 2));
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

const unisonXml = `<score-partwise version="4.0"><work><work-title>Unísono y manos — prueba original</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff></note><note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>8</duration><voice>1</voice><type>half</type><staff>1</staff></note>
<note><pitch><step>D</step><alter>-1</alter><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff></note><note><rest/><duration>8</duration><voice>1</voice><type>half</type><staff>1</staff></note>
<backup><duration>16</duration></backup><note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration><voice>2</voice><type>whole</type><staff>2</staff></note></measure>
<measure number="2"><note><pitch><step>C</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff></note><note><pitch><step>C</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff></note><note><rest/><duration>8</duration><voice>1</voice><type>half</type><staff>1</staff></note>
<backup><duration>16</duration></backup><note><pitch><step>A</step><octave>0</octave></pitch><duration>16</duration><tie type="start"/><voice>2</voice><type>whole</type><staff>2</staff></note></measure>
<measure number="3"><note><pitch><step>C</step><octave>8</octave></pitch><duration>16</duration><voice>1</voice><type>whole</type><staff>1</staff></note><backup><duration>16</duration></backup><note><pitch><step>A</step><octave>0</octave></pitch><duration>16</duration><tie type="stop"/><voice>2</voice><type>whole</type><staff>2</staff></note></measure></part></score-partwise>`;

test("separate hands keep one MIDI attempt per physical attack, including a written unison and partial chord", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPractice(page);
  await settings(page, "Avanzado");
  await page.getByText("Elegir ejercicio o importar", { exact: true }).click();
  await page.getByLabel("Archivo de partitura").setInputFiles({ name: "original-unison.musicxml", mimeType: "application/vnd.recordare.musicxml+xml", buffer: Buffer.from(unisonXml) });
  await expect(page.getByRole("heading", { name: "Unísono y manos — prueba original", exact: true })).toBeVisible();
  await variant(page, "Manos separadas");
  expect(await currentNotes(page)).toEqual([60, 64]);
  await expect(page.locator('[data-midi-note="60"][data-expected="true"]')).toHaveCount(2);
  const activate = page.getByRole("button", { name: "Activar evaluación", exact: true });
  if (await activate.isVisible()) await activate.click();
  // Keep the original chord-spread policy: change the representations within
  // one browser task/frame, rather than spending that window on test polling.
  await settings(page, "Vista");
  const before = await page.getByTestId("score-position").textContent();
  await page.evaluate(async () => {
    const midi = (window as unknown as { __cascadeMidi: { emit: (data: number[]) => void } }).__cascadeMidi;
    midi.emit([0x90, 60, 90]); midi.emit([0x80, 60, 0]);
    for (const label of ["Perspectiva", "Clásica", "Manos separadas"]) {
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent?.trim().endsWith(label));
      button!.click(); await new Promise<void>(resolveFrame => requestAnimationFrame(() => resolveFrame()));
    }
  });
  await expect(page.getByTestId("score-position")).toHaveText(before!);
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
  await emitCascadeMidi(page, [[0xb0, 64, 127], [0x80, 60, 0], [0xb0, 64, 0], [0x90, 64, 90], [0x80, 64, 0]]);
  await expect(page.getByTestId("score-position")).not.toHaveText(before!);
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("2");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
  await page.getByRole("button", { name: "Ocultar ajustes", exact: true }).click();
  const position = await page.getByTestId("score-position").textContent();
  await emitCascadeMidi(page, [[0x90, 62, 90], [0x80, 62, 0]]);
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  await expect(page.locator('[data-midi-note="62"]').first()).toHaveAttribute("data-feedback", "incorrect");
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("horizontal labels preserve spelling and a notes overlay pauses without surprise resume", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPractice(page);
  await variant(page, "Perspectiva");
  const position = await page.getByTestId("score-position").textContent();
  const before = await currentNotes(page);
  await settings(page, "Vista");
  await page.getByRole("combobox", { name: "Nombres de notas" }).selectOption("letters");
  await page.getByRole("button", { name: "Ocultar ajustes", exact: true }).click();
  await expect.poll(async () => page.getByTestId("cascade-canvas").evaluate(canvas => (canvas as CascadeCanvasElement).cascadeMetrics?.bars.some(bar => bar.label === "C4"))).toBe(true);
  expect(await currentNotes(page)).toEqual(before);
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  await page.getByLabel("Ver nombres y próximas notas de la cascada").click();
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state", "paused");
  await page.getByLabel("Ver nombres y próximas notas de la cascada").click();
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state", "paused");
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("both hand canvases follow the same rhythm transport and freeze on pause and orientation change", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPractice(page, "learning-09-nocturne");
  await variant(page, "Manos separadas");
  await settings(page, "Práctica");
  await page.getByRole("combobox", { name: "Modo de práctica", exact: true }).selectOption("rhythm");
  await page.getByRole("button", { name: "Ocultar ajustes", exact: true }).click();
  await page.getByRole("button", { name: "Iniciar ritmo", exact: true }).click();
  await expect.poll(async () => (await measurements(page))[0]?.beat ?? -10, { timeout: 15_000 }).toBeGreaterThan(.1);
  const running = await measurements(page);
  expect(Math.abs(running[0]!.beat - running[1]!.beat)).toBeLessThan(.05);
  await page.getByRole("button", { name: "Pausar ritmo", exact: true }).click();
  await expect(page.getByTestId("rhythm-practice-status")).toHaveAttribute("data-transport-state", "paused");
  await page.evaluate(() => new Promise<void>(resolveFrame => requestAnimationFrame(() => resolveFrame())));
  const stopped = (await measurements(page))[0]!.beat;
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect.poll(async () => (await measurements(page)).every(panel => Math.abs(panel.beat - stopped) < .001)).toBe(true);
  await settings(page, "Práctica");
  await page.getByRole("combobox", { name: "Velocidad", exact: true }).selectOption("75");
  await page.getByRole("button", { name: "Ocultar ajustes", exact: true }).click();
  await expect(page.getByTestId("rhythm-practice-status")).toHaveAttribute("data-transport-state", "paused");
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("a compact settings overlay preserves a partial chord through a long pause and resumes explicitly", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await openPractice(page, "learning-09-nocturne");
  await variant(page, "Manos separadas");
  await page.getByRole("button", { name: "Activar evaluación", exact: true }).click();
  const notes = await currentNotes(page);
  expect(notes.length).toBeGreaterThan(1);
  const position = await page.getByTestId("score-position").textContent();
  await emitCascadeMidi(page, [[0x90, notes[0]!, 90], [0x80, notes[0]!, 0]]);
  await settings(page, "Vista");
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state", "paused");
  await page.getByRole("button", { name: "Perspectiva", exact: true }).click();
  // Deliberately exceed the active 800 ms chord window while settings pause it.
  await page.waitForTimeout(1_250);
  await page.getByRole("button", { name: "Ocultar ajustes", exact: true }).click();
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state", "paused");
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
  await expect(page.locator(`[data-midi-note="${notes[0]}"]`).first()).toHaveAttribute("data-feedback", "correct");
  await page.getByRole("button", { name: "Activar evaluación", exact: true }).click();
  await emitCascadeMidi(page, [...notes.slice(1).map(note => [0x90, note, 90]), ...notes.slice(1).map(note => [0x80, note, 0])]);
  await expect(page.getByTestId("score-position")).not.toHaveText(position!);
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText(String(notes.length));
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("mobile score reveals the whole expected chord and cascade dragging pans only the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPractice(page, "learning-09-nocturne");
  const expectedVisible = () => page.getByTestId("virtual-keyboard-scroll").evaluate(scroll => {
    const viewport = scroll.getBoundingClientRect();
    return Array.from(scroll.querySelectorAll('[data-expected="true"]')).every(key => {
      const box = key.getBoundingClientRect(); return box.left >= viewport.left && box.right <= viewport.right;
    });
  });
  await expect.poll(expectedVisible).toBe(true);
  await page.screenshot({ path: resolve("docs/cascade-variants-evidence/mobile-score-complete-chord.png"), animations: "disabled" });
  await variant(page, "Perspectiva");
  await expect.poll(expectedVisible).toBe(true);
  const position = await page.getByTestId("score-position").textContent();
  const scroll = page.getByTestId("virtual-keyboard-scroll");
  const before = await scroll.evaluate(element => element.scrollLeft);
  const canvas = await page.getByTestId("cascade-canvas").boundingBox();
  await page.mouse.move(canvas!.x + 160, canvas!.y + 140);
  await page.mouse.down();
  await page.mouse.move(canvas!.x + 80, canvas!.y + 140, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => scroll.evaluate(element => element.scrollLeft)).toBeGreaterThan(before + 60);
  await expect.poll(async () => (await measurements(page))[0]!.maxHorizontalError).toBeLessThan(1);
  const afterMouse = await scroll.evaluate(element => element.scrollLeft);
  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: canvas!.x + 80, y: canvas!.y + 140 }] });
  for (const x of [95, 110, 125, 140]) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: canvas!.x + x, y: canvas!.y + 140 }] });
  }
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await touch.detach();
  await expect.poll(async () => scroll.evaluate(element => element.scrollLeft)).toBeLessThan(afterMouse - 40);
  await expect.poll(async () => (await measurements(page))[0]!.maxHorizontalError).toBeLessThan(1);
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("an expired partial chord returns its bars to expected without advancing or inventing errors", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPractice(page, "learning-09-nocturne");
  await variant(page, "Clásica");
  const notes = await currentNotes(page);
  const position = await page.getByTestId("score-position").textContent();
  expect(notes.length).toBeGreaterThan(1);
  await emitCascadeMidi(page, [[0x90, notes[0]!, 90], [0x80, notes[0]!, 0]]);
  await expect(page.locator(`[data-midi-note="${notes[0]}"]`)).toHaveAttribute("data-feedback", "correct");
  await expect(page.locator(`[data-midi-note="${notes[0]}"]`)).toHaveAttribute("data-feedback", "none");
  await expect.poll(async () => page.getByTestId("cascade-canvas").evaluate((canvas, note) => {
    const frame = (canvas as CascadeCanvasElement).cascadeMetrics!;
    return frame.bars.find(bar => bar.midiNumber === note && Math.abs(bar.attackY - frame.strikeY) < 1)?.status;
  }, notes[0]!)).toBe("expected");
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
});

test("touch pinch zoom remains available over music and keys without changing the musical target", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  try {
    await openPractice(page, "learning-09-nocturne");
    await variant(page, "Clásica");
    const position = await page.getByTestId("score-position").textContent();
    const notes = await currentNotes(page);
    const touch = await context.newCDPSession(page);
    const scales: { surface: string; before: number; after: number }[] = [];
    for (const surface of ["cascade-canvas", "virtual-keyboard-scroll"]) {
      await touch.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      await expect.poll(async () => page.evaluate(() => visualViewport!.scale)).toBeCloseTo(1, 2);
      const box = await page.getByTestId(surface).boundingBox();
      const x = box!.x + box!.width / 2;
      const y = box!.y + box!.height / 2;
      const before = await page.evaluate(() => visualViewport!.scale);
      const points = (distance: number) => [{ id: 0, x: x - distance, y }, { id: 1, x: x + distance, y }];
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(40) });
      for (const distance of [50, 65, 80, 95, 110]) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(distance) });
        await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => done())));
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect.poll(async () => page.evaluate(() => visualViewport!.scale)).toBeGreaterThan(before + .2);
      scales.push({ surface, before, after: await page.evaluate(() => visualViewport!.scale) });
      await expect(page.getByTestId("score-position")).toHaveText(position!);
      expect(await currentNotes(page)).toEqual(notes);
    }
    await touch.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect.poll(async () => (await measurements(page)).every(panel => panel.maxHorizontalError < 1)).toBe(true);
    await expect(page.getByTestId("score-position")).toHaveText(position!);
    expect(await currentNotes(page)).toEqual(notes);
    await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");
    await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
    expect((await cascadeMidiStatus(page)).listeners).toBe(1);
    mkdirSync(resolve("docs/cascade-variants-evidence"), { recursive: true });
    writeFileSync(resolve("docs/cascade-variants-evidence/touch-pinch-zoom.json"), JSON.stringify({ browser: "Chromium", input: "CDP touch points", scales, orientation: "820×1180 → 1180×820", positionPreserved: true, simulatedMidi: true }, null, 2));
    await touch.detach();
  } finally { await context.close(); }
});
