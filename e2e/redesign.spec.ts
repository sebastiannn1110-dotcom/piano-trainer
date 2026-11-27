import { navigateArea, showPracticeSettings, closePracticeOptions } from "./helpers/navigation";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// These tests simulate MIDI packets only. OSMD, its SVG, IndexedDB, scrolling,
// the musical controllers and the browser layout are the production code.
interface RedesignMidiApi {
  emit(data: readonly number[]): void;
  status(): { connection: string; listeners: number; opens: number };
}
const FIRST = "learning-01-five-notes";
const NOCTURNE = "learning-09-nocturne";
const evidenceDirectory = resolve(process.cwd(), "docs/redesign-evidence");

test.describe.configure({ timeout: 90_000 });

async function installMidi(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript(({ selectedTheme }) => {
    localStorage.setItem("piano-trainer.theme", selectedTheme);
    class Input extends EventTarget {
      readonly id = "redesign-nux";
      readonly name = "Digital Piano";
      readonly manufacturer = "DREAM S.A.S.";
      readonly type = "input";
      state = "connected";
      connection = "closed";
      opens = 0;
      readonly listeners = new Set<EventListenerOrEventListenerObject>();
      override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
        if (type === "midimessage" && listener) this.listeners.add(listener);
        super.addEventListener(type, listener, options);
      }
      override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
        if (type === "midimessage" && listener) this.listeners.delete(listener);
        super.removeEventListener(type, listener, options);
      }
      async open() { this.opens++; this.connection = "open"; }
      async close() { this.connection = "closed"; }
      emit(data: readonly number[]) {
        if (this.connection !== "open") return;
        const event = new Event("midimessage");
        Object.defineProperty(event, "data", { value: Uint8Array.from(data) });
        this.dispatchEvent(event);
      }
    }
    class Access extends EventTarget {
      readonly inputs: Map<string, Input>;
      constructor(input: Input) { super(); this.inputs = new Map([[input.id, input]]); }
    }
    const input = new Input();
    const access = new Access(input);
    Object.defineProperty(navigator, "requestMIDIAccess", { configurable: true, value: async (options: { sysex?: boolean }) => {
      if (options.sysex !== false) throw new Error("El test conserva SysEx desactivado.");
      return access;
    } });
    const query = navigator.permissions.query.bind(navigator.permissions);
    Object.defineProperty(navigator.permissions, "query", { configurable: true, value: async (descriptor: PermissionDescriptor) => descriptor.name === ("midi" as PermissionName) ? { state: "granted" } : query(descriptor) });
    const api: RedesignMidiApi = { emit: data => input.emit(data), status: () => ({ connection: input.connection, listeners: input.listeners.size, opens: input.opens }) };
    Object.defineProperty(window, "__redesignMidi", { value: api });
  }, { selectedTheme: theme });
}

async function midiStatus(page: Page) {
  return page.evaluate(() => (window as typeof window & { __redesignMidi: RedesignMidiApi }).__redesignMidi.status());
}
async function emit(page: Page, packets: readonly (readonly number[])[]) {
  await page.evaluate(data => {
    const midi = (window as typeof window & { __redesignMidi: RedesignMidiApi }).__redesignMidi;
    for (const packet of data) midi.emit(packet);
  }, packets);
}
async function boot(page: Page, theme: "light" | "dark" = "light") {
  await installMidi(page, theme);
  await page.goto("/");
  await expect(page.getByTestId("learning-song-card")).toHaveCount(20);
  await expect.poll(async () => (await midiStatus(page)).listeners).toBe(1);
}
async function openSong(page: Page, id = FIRST) {
  if (!(await page.getByTestId("learning-song-card").count())) await navigateArea(page, "Aprender");
  await page.getByLabel("Buscar canción").fill(id);
  await page.locator(`[data-testid="learning-song-card"][data-song-id="${id}"]`).getByRole("button", { name: "Practicar", exact: true }).click();
  await expect(page.locator(`[data-score-selection="${id}"]`)).toHaveAttribute("data-score-session-state", "ready");
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready", { timeout: 20_000 });
  await expect(page.locator('[data-score-render-surface="active"] svg')).toBeVisible();
  await expect(page.locator('[data-midi-note][data-expected="true"]')).not.toHaveCount(0);
}
async function expectedNotes(page: Page): Promise<number[]> {
  return page.locator('[data-midi-note][data-expected="true"]').evaluateAll(keys => keys.map(key => Number(key.getAttribute("data-midi-note"))).sort((a, b) => a - b));
}
async function playCurrent(page: Page) {
  const previous = await page.getByTestId("score-renderer").getAttribute("data-current-event-id");
  const notes = await expectedNotes(page);
  expect(notes.length).toBeGreaterThan(0);
  await emit(page, [...notes.map(note => [0x90, note, 80]), ...notes.map(note => [0x80, note, 0])]);
  return previous;
}
async function playAndAdvance(page: Page) {
  const previous = await playCurrent(page);
  await expect.poll(() => page.getByTestId("score-renderer").getAttribute("data-current-event-id")).not.toBe(previous);
}
async function bounding(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}
async function expectCursorInside(page: Page) {
  await expect.poll(async () => {
    const frame = await bounding(page.locator("[data-score-scroll]"));
    const cursor = await bounding(page.locator('[data-score-render-surface="active"] [data-practice-cursor]'));
    return cursor.x >= frame.x - 1 && cursor.x + cursor.width <= frame.x + frame.width + 1 && cursor.y >= frame.y - 1 && cursor.y + cursor.height <= frame.y + frame.height + 1;
  }, { timeout: 5_000 }).toBe(true);
}
async function geometry(page: Page) {
  const score = await bounding(page.locator("[data-score-scroll]"));
  const keyboard = await bounding(page.getByTestId("virtual-keyboard-panel"));
  const keys = await bounding(page.getByTestId("virtual-keyboard"));
  const controls = await bounding(page.locator('[aria-label="Controles de práctica"]'));
  const handControl = page.getByRole("group", { name: "Foco de manos" });
  const hands = await handControl.isVisible() ? await bounding(handControl) : null;
  if (!hands) await expect(page.getByRole("button", {name:"Mostrar ajustes",exact:true})).toBeVisible();
  const viewport = page.viewportSize()!;
  expect(score.height).toBeGreaterThan(viewport.width >= 1000 ? 170 : 100);
  expect(keys.height).toBeGreaterThanOrEqual(70);
  for (const [label, box] of Object.entries({ score, keyboard, controls, ...(hands ? { hands } : {}) })) {
    expect(box.y, `${label}: upper viewport bound`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, `${label}: lower viewport bound`).toBeLessThanOrEqual(viewport.height + 1);
    expect(box.x, `${label}: left viewport bound`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${label}: right viewport bound`).toBeLessThanOrEqual(viewport.width + 1);
  }
  expect(controls.y + controls.height).toBeLessThanOrEqual(score.y);
  expect(score.y + score.height).toBeLessThanOrEqual(keyboard.y);
  expect(keys.y + keys.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width + 1);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator("[data-midi-note]")).toHaveCount(88);
  await expectCursorInside(page);
  return { viewport, score, keyboard, keys, controls, hands };
}
async function settings(page: Page) {
  return page.evaluate(async () => new Promise<Array<{ key: string; value: Record<string, unknown> }>>((resolvePromise, reject) => {
    const request = indexedDB.open("piano-trainer");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const tx = database.transaction("settings", "readonly");
      const read = tx.objectStore("settings").getAll();
      read.onsuccess = () => resolvePromise(read.result);
      read.onerror = () => reject(read.error);
      tx.oncomplete = () => database.close();
    };
  }));
}

for (const viewport of [{ width: 1366, height: 768 }, { width: 1280, height: 720 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
  for (const theme of ["light", "dark"] as const) {
    test(`notation, piano and controls fit ${viewport.width}×${viewport.height} in ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await boot(page, theme);
      await openSong(page);
      const boxes = await geometry(page);
      // Black keys retain their placement between neighboring white keys.
      const c = await bounding(page.locator('[data-midi-note="60"]'));
      const cs = await bounding(page.locator('[data-midi-note="61"]'));
      const d = await bounding(page.locator('[data-midi-note="62"]'));
      expect(cs.x).toBeGreaterThan(c.x);
      expect(cs.x).toBeLessThan(d.x);
      expect(cs.x + cs.width).toBeGreaterThan(d.x);
      expect(cs.y).toBe(c.y);
      expect(cs.height).toBeLessThan(c.height);
      mkdirSync(evidenceDirectory, { recursive: true });
      const name = `practice-${viewport.width}x${viewport.height}-${theme}`;
      const path = resolve(evidenceDirectory, `${name}.png`);
      await page.screenshot({ path, fullPage: false, animations: "disabled" });
      writeFileSync(resolve(evidenceDirectory, `${name}.json`), JSON.stringify({ ...boxes, simulatedMidi: true }, null, 2));
      await testInfo.attach(name, { path, contentType: "image/png" });
    });
  }
}

test("all 100 local MusicXML files render offline from the internet and remain unique after reload/theme changes", async ({ page }) => {
  test.setTimeout(360_000);
  const externalRequests: string[] = [];
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) { externalRequests.push(url.origin); return route.abort(); }
    return route.continue();
  });
  await boot(page);
  const songIds = readdirSync(resolve(process.cwd(), "public/scores/learning")).filter(name => name.endsWith(".musicxml")).map(name => name.replace(".musicxml", "")).sort();
  expect(songIds).toHaveLength(100);
  for (const id of songIds) {
    await openSong(page, id);
    await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-notation-view", "horizontal");
    expect(await page.locator('[data-score-render-surface="active"] svg path').count()).toBeGreaterThan(20);
    const expected = await expectedNotes(page);
    expect(expected.every(note => note >= 21 && note <= 108)).toBe(true);
    expect(await page.locator('[data-score-expected="true"]').count()).toBeGreaterThanOrEqual(expected.length);
    await expect(page.getByText(/no pudieron vincularse/)).toHaveCount(0);
  }
  await navigateArea(page, "Aprender");
  await page.getByRole("button", { name: "Activar modo oscuro" }).click();
  await page.reload();
  await expect(page.getByTestId("learning-song-card")).toHaveCount(20);
  const actual: (string|null)[] = [];
  for(let index=0;index<5;index++) {
    actual.push(...await page.getByTestId("learning-song-card").evaluateAll(cards => cards.map(card => card.getAttribute("data-song-id"))));
    if(index<4) await page.getByRole("navigation",{name:"Páginas del recorrido"}).getByRole("button",{name:"Siguiente",exact:true}).click();
  }
  expect(new Set(actual).size).toBe(100);
  expect(actual.sort()).toEqual(songIds);
  expect(externalRequests).toEqual([]);
  expect((await settings(page)).filter(record => record.key.startsWith("learning.v1.imported.learning-"))).toHaveLength(0);
  expect((await midiStatus(page)).listeners).toBe(1);
});

test("real musical progress follows a long score; partial chords, errors, exploration and resize preserve position", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await boot(page);
  await openSong(page, NOCTURNE);
  const firstId = await page.getByTestId("score-renderer").getAttribute("data-current-event-id");
  const firstNotes = await expectedNotes(page);
  expect(firstNotes.length).toBeGreaterThan(1);
  await emit(page, [[0x90, firstNotes[0]!, 80], [0x80, firstNotes[0]!, 0], [0xB0, 64, 127], [0xB0, 64, 0], [0x90, 22, 80], [0x80, 22, 0]]);
  expect(await page.getByTestId("score-renderer").getAttribute("data-current-event-id")).toBe(firstId);
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("1");
  await emit(page, [...firstNotes.slice(1).map(note => [0x90, note, 80]), ...firstNotes.slice(1).map(note => [0x80, note, 0])]);
  await expect.poll(() => page.getByTestId("score-renderer").getAttribute("data-current-event-id")).not.toBe(firstId);
  const keyboardBefore = await bounding(page.getByTestId("virtual-keyboard-panel"));
  await page.locator('[data-score-render-surface="active"] svg').evaluate(svg => svg.setAttribute("data-stable-during-midi", "yes"));
  for (let index = 0; index < 26; index++) await playAndAdvance(page);
  await expect.poll(() => page.locator("[data-score-scroll]").evaluate(el => el.scrollLeft)).toBeGreaterThan(300);
  await expectCursorInside(page);
  expect(await bounding(page.getByTestId("virtual-keyboard-panel"))).toEqual(keyboardBefore);
  await expect(page.locator('[data-score-render-surface="active"] svg')).toHaveAttribute("data-stable-during-midi", "yes");
  const currentId = await page.getByTestId("score-renderer").getAttribute("data-current-event-id");
  await showPracticeSettings(page, "Vista");
  await page.getByRole("combobox", { name: "Zoom del pentagrama" }).selectOption("120");
  await closePracticeOptions(page);
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-current-event-id", currentId!);
  await expectCursorInside(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expectCursorInside(page);
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-current-event-id", currentId!);
  const frame = await bounding(page.locator("[data-score-scroll]"));
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.mouse.wheel(-1400, 0);
  await expect(page.locator("[data-score-scroll]")).toHaveAttribute("data-score-following", "false");
  const manualPosition = await page.locator("[data-score-scroll]").evaluate(el => el.scrollLeft);
  await playAndAdvance(page);
  expect(await page.locator("[data-score-scroll]").evaluate(el => el.scrollLeft)).toBe(manualPosition);
  await page.getByRole("button", { name: "Seguir práctica", exact: true }).click();
  await expectCursorInside(page);
  const restored = await page.getByTestId("score-renderer").getAttribute("data-current-event-id");
  await showPracticeSettings(page, "Vista");
  await page.getByRole("combobox", { name: "Distribución de la partitura" }).selectOption("systems");
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-current-event-id", restored!);
  await page.getByRole("combobox", { name: "Distribución de la partitura" }).selectOption("horizontal");
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  try {
    await expectCursorInside(page);
  } catch (error) {
    console.error("OSMD restoration geometry", await page.locator("[data-score-scroll]").evaluate(viewport => {
      const cursor = viewport.querySelector<HTMLElement>("[data-practice-cursor]");
      const svg = viewport.querySelector("svg");
      return { viewport: viewport.getBoundingClientRect().toJSON(), cursor: cursor?.getBoundingClientRect().toJSON(), cursorStyle: cursor?.getAttribute("style"), following: viewport.getAttribute("data-score-following"), scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop, clientWidth: viewport.clientWidth, clientHeight: viewport.clientHeight, scrollWidth: viewport.scrollWidth, scrollHeight: viewport.scrollHeight, svg: svg?.getBoundingClientRect().toJSON() };
    }));
    throw error;
  }
  expect((await midiStatus(page)).listeners).toBe(1);
  const path = resolve(evidenceDirectory, "following-real-osmd.png");
  mkdirSync(evidenceDirectory, { recursive: true });
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach("seguimiento con MIDI simulado", { path, contentType: "image/png" });
});

for (const theme of ["light", "dark"] as const) {
  test(`hands, retained red feedback, sustain and example isolation in ${theme}`, async ({ page }) => {
    await boot(page, theme);
    await openSong(page, "learning-02-ode");
    await expect.poll(() => expectedNotes(page)).toEqual([48, 64]);
    const both = await expectedNotes(page);
    await page.getByRole("radio", { name: "Izquierda", exact: true }).check();
    // Keyboard presentation is published once per animation frame; wait for
    // the actual written pitches before comparing hands, not a stale frame.
    await expect.poll(() => expectedNotes(page)).toEqual([48]);
    const left = await expectedNotes(page);
    await page.getByRole("radio", { name: "Derecha", exact: true }).check();
    await expect.poll(() => expectedNotes(page)).toEqual([64]);
    const right = await expectedNotes(page);
    expect([...new Set([...left, ...right])].sort((a, b) => a - b)).toEqual(both);
    expect(left).not.toEqual(right);
    await page.getByRole("radio", { name: "Ambas", exact: true }).check();
    await expect.poll(() => expectedNotes(page)).toEqual(both);
    for (const wrong of [61, 65]) {
      const observation = await page.evaluate(async note => {
        const midi = (window as typeof window & { __redesignMidi: RedesignMidiApi }).__redesignMidi;
        midi.emit([0x90, note, 80]);
        midi.emit([0xB0, 64, 127]);
        midi.emit([0x80, note, 0]);
        await new Promise<void>(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame())));
        const key = document.querySelector<HTMLElement>(`[data-midi-note="${note}"]`)!;
        return { feedback: key.dataset.feedback, physical: key.dataset.physical, sustained: key.dataset.sustained, color: getComputedStyle(key).backgroundColor, marker: key.textContent };
      }, wrong);
      expect(observation.feedback).toBe("incorrect");
      expect(observation.physical).toBe("sustained");
      expect(observation.sustained).toBe("true");
      expect(observation.marker).toContain("×");
      expect(observation.marker).toContain("S");
      const channels = observation.color.match(/[\d.]+/g)!.map(Number);
      expect(channels[0]!).toBeGreaterThan(channels[1]! * 1.2);
      expect(channels[0]!).toBeGreaterThan(channels[2]! * 1.2);
      await emit(page, [[0xB0, 64, 0]]);
    }
    await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("2");
    expect(await expectedNotes(page)).toEqual(both);
    await showPracticeSettings(page, "Práctica");
    await page.getByRole("button", { name: "Escuchar ejemplo", exact: true }).click();
    await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state", "paused");
    await page.waitForTimeout(300);
    await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("2");
    await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");
    expect((await midiStatus(page)).listeners).toBe(1);
  });
}

test("fragment repetition keeps honest pass history and reload resumes the saved hand, position and speed", async ({ page }) => {
  await boot(page);
  await openSong(page);
  await showPracticeSettings(page, "Práctica");
  await page.getByRole("combobox", { name: "Fragmento de práctica" }).selectOption("0-1");
  await page.getByRole("checkbox", { name: "Repetir fragmento", exact: true }).check();
  await closePracticeOptions(page);
  const firstId = await page.getByTestId("score-renderer").getAttribute("data-current-event-id");
  let steps = 0;
  do {
    await playAndAdvance(page);
    steps++;
    expect(steps).toBeLessThan(30);
  } while (await page.getByTestId("score-renderer").getAttribute("data-current-event-id") !== firstId);
  await expect.poll(async () => (await settings(page)).filter(record => record.key.startsWith("learning.v1.history.") && record.value.completed === true).length).toBe(1);
  await page.getByRole("radio", { name: "Derecha", exact: true }).check();
  await showPracticeSettings(page, "Práctica");
  await page.getByRole("combobox", { name: "Velocidad", exact: true }).selectOption("75");
  await playAndAdvance(page);
  const savedId = await page.getByTestId("score-renderer").getAttribute("data-current-event-id");
  await expect.poll(async () => (await settings(page)).find(record => record.key === `learning.v1.checkpoint.${FIRST}.right`)?.value.speedPercent).toBe(75);
  await page.reload();
  await page.getByRole("button", { name: "Continuar donde iba", exact: true }).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(page.getByRole("radio", { name: "Derecha", exact: true })).toBeChecked();
  await showPracticeSettings(page, "Práctica");
  await expect(page.getByRole("combobox", { name: "Velocidad", exact: true })).toHaveValue("75");
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-current-event-id", savedId!);
  await showPracticeSettings(page, "Práctica");
  await expect(page.getByRole("combobox", { name: "Fragmento de práctica" })).toHaveValue("0-1");
  expect((await midiStatus(page)).listeners).toBe(1);
});

test("an immediate hand switch and restart preserve the preceding attempts before the storage debounce", async ({ page }, testInfo) => {
  await boot(page);
  await openSong(page);
  await page.getByRole("radio", { name: "Derecha", exact: true }).check();
  const right = await expectedNotes(page);
  // All packets and the hand change happen in one browser task, before the
  // 180 ms persistence debounce and the separate green-feedback advance timer.
  await page.evaluate(notes => {
    const midi = (window as typeof window & { __redesignMidi: RedesignMidiApi }).__redesignMidi;
    midi.emit([0x90, 22, 80]); midi.emit([0x80, 22, 0]);
    for (const note of notes) midi.emit([0x90, note, 80]);
    for (const note of notes) midi.emit([0x80, note, 0]);
    document.querySelector<HTMLInputElement>('input[type="radio"][value="left"]')!.click();
  }, right);
  await expect(page.getByRole("radio", { name: "Izquierda", exact: true })).toBeChecked();
  await expect.poll(async () => {
    const checkpoint = (await settings(page)).find(record => record.key === `learning.v1.checkpoint.${FIRST}.right`)?.value;
    return checkpoint ? { completedEvents: checkpoint.completedEvents, errors: checkpoint.errors } : null;
  }).toEqual({ completedEvents: 1, errors: 1 });

  await showPracticeSettings(page, "Práctica");
  const left = await expectedNotes(page);
  expect(left.length).toBeGreaterThan(0);
  await page.evaluate(notes => {
    const midi = (window as typeof window & { __redesignMidi: RedesignMidiApi }).__redesignMidi;
    midi.emit([0x90, 22, 80]); midi.emit([0x80, 22, 0]);
    for (const note of notes) midi.emit([0x90, note, 80]);
    for (const note of notes) midi.emit([0x80, note, 0]);
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === "Reiniciar ejercicio")!.click();
  }, left);
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");
  try {
    await expect.poll(async () => (await settings(page)).filter(record => record.key.startsWith(`learning.v1.history.${FIRST}.`) && record.value.completedEvents === 1 && record.value.errors === 1).map(record => record.value.hand).sort()).toEqual(["left", "right"]);
  } catch (cause) {
    await testInfo.attach("storage-diagnostic", { body: JSON.stringify(await settings(page), null, 2), contentType: "application/json" });
    throw cause;
  }
  await expect.poll(async () => (await settings(page)).find(record => record.key === `learning.v1.checkpoint.${FIRST}.left`)?.value.completedEvents).toBe(0);
  expect((await midiStatus(page)).listeners).toBe(1);
});

for (const extension of ["pdf", "mxl"]) {
  test(`a previously converted ${extension.toUpperCase()} reopens its stored MusicXML and resumes without reconversion`, async ({ page }) => {
    await boot(page);
    const id = `imported-normalized-${extension}`;
    const xml = readFileSync(resolve(process.cwd(), "public/scores/grand-staff.musicxml"), "utf8");
    const conversions: string[] = [];
    await page.route("**/api/scores/convert", route => { conversions.push(route.request().url()); return route.abort(); });
    // This is a saved, already converted fixture; the test does not claim to
    // execute OMR or turn arbitrary PDF bytes into a validated score.
    await page.evaluate(async ({ songId, originalExtension, musicXml }) => new Promise<void>((resolvePromise, reject) => {
      const request = indexedDB.open("piano-trainer");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("settings", "readwrite");
        const now = Date.now();
        const store = tx.objectStore("settings");
        store.put({ key: `learning.v1.imported.${songId}`, value: {
          id: songId, title: `Partitura conservada ${originalExtension}`, xml: musicXml,
          sourceName: `original-del-usuario.${originalExtension}`, pendingReview: false,
          createdAt: now, updatedAt: now, noteCount: 6, measureCount: 2, durationSeconds: 6, versions: [],
        }, updatedAt: now, schemaVersion: 2 });
        store.put({ key: `learning.v1.checkpoint.${songId}.right`, value: {
          songId, hand: "right", measure: 0, eventIndex: 1, tempo: 54, speedPercent: 75,
          completedEvents: 1, totalEvents: 3, accuracy: 1, errors: 0, mode: "learning",
          runId: "previous-visit", completed: false, at: now,
        }, updatedAt: now, schemaVersion: 2 });
        tx.oncomplete = () => { db.close(); resolvePromise(); };
        tx.onerror = () => reject(tx.error);
      };
    }), { songId: id, originalExtension: extension, musicXml: xml });
    await navigateArea(page, "Biblioteca");
    await page.locator(`[data-imported-song="${id}"]`).getByRole("button", { name: "Practicar", exact: true }).click();
    await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
    await expect(page.getByRole("radio", { name: "Derecha", exact: true })).toBeChecked();
    await showPracticeSettings(page, "Práctica");
  await expect(page.getByRole("combobox", { name: "Velocidad", exact: true })).toHaveValue("75");
    await expect.poll(() => expectedNotes(page)).toEqual([74]); // Re5, second written attack.
    expect(conversions).toEqual([]);
    expect((await settings(page)).find(record => record.key === `learning.v1.imported.${id}`)?.value.sourceName).toBe(`original-del-usuario.${extension}`);
    expect((await midiStatus(page)).listeners).toBe(1);
  });
}

test("personal objective stays pending until an actual user import, retaining identity and unrelated data", async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => new Promise<void>((resolvePromise, reject) => {
    const request = indexedDB.open("piano-trainer");
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("settings", "readwrite");
      tx.objectStore("settings").put({ key: "pre-redesign-custom-setting", value: { preserve: true, handCorrection: "left" }, updatedAt: 1, schemaVersion: 1 });
      tx.oncomplete = () => { db.close(); resolvePromise(); };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  }));
  await navigateArea(page, "Biblioteca");
  await page.getByRole("navigation", { name: "Filtrar biblioteca" }).getByRole("button", { name: "Objetivos personales", exact: true }).click();
  const target = page.getByTestId("personal-target-card");
  await expect(target).toContainText("Pendiente de importar tu partitura");
  await expect(target.getByRole("button", { name: "Practicar", exact: true })).toHaveCount(0);
  await target.getByRole("button", { name: "Importar mi partitura", exact: true }).click();
  // Synthetic fixture tests association/review only; it is not the La La Land work.
  const xml = readFileSync(resolve(process.cwd(), "public/scores/do-re-mi.musicxml"), "utf8");
  await page.getByLabel("Archivo de partitura", { exact: true }).setInputFiles({ name: "fixture-del-usuario.musicxml", mimeType: "application/xml", buffer: Buffer.from(xml) });
  await page.getByRole("button", { name: "Guardar y revisar partitura", exact: true }).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state", "ready");
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state", "paused");
  await page.getByRole("button", { name: "He revisado las notas", exact: true }).click();
  await navigateArea(page, "Biblioteca");
  await expect(page.getByTestId("personal-target-card")).toHaveCount(1);
  await expect(page.getByTestId("personal-target-card")).toContainText("Tu partitura está importada y revisada");
  await page.reload();
  const records = await settings(page);
  expect(records.find(record => record.key === "pre-redesign-custom-setting")?.value).toEqual({ preserve: true, handCorrection: "left" });
  const imports = records.filter(record => record.key === "learning.v1.imported.personal-mia-sebastian");
  expect(imports).toHaveLength(1);
  expect(imports[0]?.value.xml).toBe(xml);
  expect(imports[0]?.value.pendingReview).toBe(false);
});
