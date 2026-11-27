import { showPracticeSettings, closePracticeOptions, navigateArea, openPracticeOptions, openTechnicalPractice, returnToPractice } from "./helpers/navigation";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

interface ScoreMidiTestApi {
  emit(data: readonly number[]): void;
  advance(milliseconds: number): void;
  snapshot(): {
    readonly now: number;
    readonly audioContextCount: number;
    readonly audioResumeCount: number;
    readonly audioFrequencies: readonly number[];
  };
}

interface AttackObservation {
  readonly keyPhysical: string | null;
  readonly keyFeedback: string | null;
  readonly keyBackgroundColor: string | null;
  readonly releasedKeyPhysical: string | null;
  readonly releasedKeyFeedback: string | null;
  readonly releasedKeyRole: string | null;
  readonly releasedKeyAccessibleName: string | null;
  readonly releasedKeyBackgroundColor: string | null;
  readonly releasedKeyDarkBackgroundColor: string | null;
  readonly practiceFeedback: string | null;
  readonly practiceText: string;
  readonly positionText: string;
  readonly scoreCorrectCount: number;
}

interface ChordObservation {
  readonly practiceFeedback: string | null;
  readonly practiceText: string;
  readonly positionText: string;
  readonly scoreCorrectCount: number;
  readonly keyFeedback: Readonly<Record<string, string | null>>;
}

const DEFAULT_SCORE_TITLE = "Ejercicio de prueba — Do Re Mi";
const CHORD_SCORE_TITLE = "Ejercicio de prueba — Do Mi Sol";
const GRAND_STAFF_TITLE = "Gran pentagrama — Manos separadas";

async function installScoreMidiMock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let monotonicNow = 10_000;
    let audioContextCount = 0;
    let audioResumeCount = 0;
    const audioFrequencies: number[] = [];
    Object.defineProperty(performance, "now", {
      configurable: true,
      value: () => monotonicNow,
    });

    class FakeAudioParam {
      constructor(private readonly capture?: (value: number) => void) {}

      setValueAtTime(value: number): this {
        this.capture?.(value);
        return this;
      }

      linearRampToValueAtTime(): this {
        return this;
      }

      exponentialRampToValueAtTime(): this {
        return this;
      }
    }

    class FakeOscillator {
      readonly frequency = new FakeAudioParam((value) => {
        audioFrequencies.push(value);
      });
      type: OscillatorType = "sine";
      onended: (() => void) | null = null;

      connect(): undefined {
        return undefined;
      }

      disconnect(): void {}
      start(): void {}
      stop(): void {}
    }

    class FakeGain {
      readonly gain = new FakeAudioParam();

      connect(): undefined {
        return undefined;
      }

      disconnect(): void {}
    }

    class FakeAudioContext {
      readonly destination = {};
      state = "suspended";

      constructor() {
        audioContextCount += 1;
      }

      get currentTime(): number {
        return monotonicNow / 1_000;
      }

      createOscillator(): FakeOscillator {
        return new FakeOscillator();
      }

      createGain(): FakeGain {
        return new FakeGain();
      }

      async resume(): Promise<void> {
        audioResumeCount += 1;
        this.state = "running";
      }

      async close(): Promise<void> {
        this.state = "closed";
      }
    }

    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      value: FakeAudioContext,
    });

    class FakeMidiInput extends EventTarget {
      readonly id = "score-digital-piano";
      readonly name = "Digital Piano";
      readonly manufacturer = "DREAM S.A.S.";
      state: "connected" | "disconnected" = "connected";
      connection: "open" | "closed" | "pending" = "closed";

      async open(): Promise<void> {
        this.connection = "open";
      }

      async close(): Promise<void> {
        this.connection = "closed";
      }

      emit(data: readonly number[]): void {
        if (this.state !== "connected" || this.connection !== "open") {
          return;
        }
        const event = new Event("midimessage");
        Object.defineProperty(event, "data", {
          configurable: false,
          enumerable: true,
          value: Uint8Array.from(data),
        });
        Object.defineProperty(event, "timeStamp", {
          configurable: true,
          value: monotonicNow,
        });
        this.dispatchEvent(event);
      }
    }

    class FakeMidiAccess extends EventTarget {
      readonly inputs: Map<string, FakeMidiInput>;

      constructor(input: FakeMidiInput) {
        super();
        this.inputs = new Map([[input.id, input]]);
      }
    }

    const input = new FakeMidiInput();
    const access = new FakeMidiAccess(input);
    Object.defineProperty(globalThis, "isSecureContext", {
      configurable: true,
      value: true,
    });
    Object.defineProperty(navigator, "requestMIDIAccess", {
      configurable: true,
      value: async (options: { readonly sysex?: boolean }) => {
        if (options.sysex !== false) {
          throw new DOMException("SysEx must remain disabled", "SecurityError");
        }
        window.sessionStorage.setItem(
          "piano-trainer-score-midi-permission",
          "granted",
        );
        return access;
      },
    });

    if (navigator.permissions !== undefined) {
      const originalQuery = navigator.permissions.query.bind(
        navigator.permissions,
      );
      Object.defineProperty(navigator.permissions, "query", {
        configurable: true,
        value: async (
          descriptor: PermissionDescriptor & { readonly sysex?: boolean },
        ) => {
          if (descriptor.name === ("midi" as PermissionName)) {
            return {
              state:
                window.sessionStorage.getItem(
                  "piano-trainer-score-midi-permission",
                ) === "granted"
                  ? "granted"
                  : "prompt",
            };
          }
          return originalQuery(descriptor);
        },
      });
    }

    const api: ScoreMidiTestApi = {
      emit(data) {
        input.emit(data);
      },
      advance(milliseconds) {
        monotonicNow += milliseconds;
      },
      snapshot() {
        return {
          now: monotonicNow,
          audioContextCount,
          audioResumeCount,
          audioFrequencies: [...audioFrequencies],
        };
      },
    };
    Object.defineProperty(window, "__scoreMidiTest", {
      configurable: true,
      value: api,
    });
  });
}

async function installUnsupportedMidi(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "isSecureContext", {
      configurable: true,
      value: true,
    });
    Object.defineProperty(navigator, "requestMIDIAccess", {
      configurable: true,
      value: undefined,
    });
  });
}

async function emitAttackAndObserve(
  page: Page,
  midiNumber: number,
  velocity = 80,
): Promise<AttackObservation> {
  return page.evaluate(
    async ({ note, attackVelocity }) => {
      const api = (
        window as unknown as { readonly __scoreMidiTest: ScoreMidiTestApi }
      ).__scoreMidiTest;
      const settleUi = () =>
        new Promise<void>((resolve) => {
          window.setTimeout(() => requestAnimationFrame(() => resolve()), 0);
        });
      api.emit([0x90, note, attackVelocity]);
      await settleUi();

      const key = document.querySelector<HTMLElement>(
        `[data-midi-note="${String(note)}"]`,
      );
      const feedback = document.querySelector<HTMLElement>(
        '[data-testid="practice-feedback"]',
      );
      const observation = {
        keyPhysical: key?.dataset.physical ?? null,
        keyFeedback: key?.dataset.feedback ?? null,
        keyBackgroundColor:
          key === null ? null : globalThis.getComputedStyle(key).backgroundColor,
        practiceFeedback: feedback?.dataset.feedback ?? null,
        practiceText: feedback?.textContent ?? "",
        positionText:
          document.querySelector<HTMLElement>('[data-testid="score-position"]')
            ?.textContent ?? "",
        scoreCorrectCount: document.querySelectorAll(
          '[data-score-correct="true"]',
        ).length,
      };

      api.emit([0x80, note, 0]);
      await settleUi();
      const releasedKey = document.querySelector<HTMLElement>(
        `[data-midi-note="${String(note)}"]`,
      );
      const releasedKeyBackgroundColor =
        releasedKey === null
          ? null
          : globalThis.getComputedStyle(releasedKey).backgroundColor;
      const previousTheme = document.documentElement.dataset.theme;
      document.documentElement.dataset.theme = "dark";
      const releasedKeyDarkBackgroundColor =
        releasedKey === null
          ? null
          : globalThis.getComputedStyle(releasedKey).backgroundColor;
      if (previousTheme === undefined) {
        delete document.documentElement.dataset.theme;
      } else {
        document.documentElement.dataset.theme = previousTheme;
      }

      return {
        ...observation,
        releasedKeyPhysical: releasedKey?.dataset.physical ?? null,
        releasedKeyFeedback: releasedKey?.dataset.feedback ?? null,
        releasedKeyRole: releasedKey?.getAttribute("role") ?? null,
        releasedKeyAccessibleName:
          releasedKey?.getAttribute("aria-label") ?? null,
        releasedKeyBackgroundColor,
        releasedKeyDarkBackgroundColor,
      };
    },
    { note: midiNumber, attackVelocity: velocity },
  );
}

async function emitScoreMidi(page: Page, data: readonly number[]): Promise<void> {
  await page.evaluate((packet) => {
    const api = (
      window as unknown as { readonly __scoreMidiTest: ScoreMidiTestApi }
    ).__scoreMidiTest;
    api.emit(packet);
  }, data);
}

async function advanceRhythmTime(page: Page, milliseconds: number): Promise<void> {
  await page.evaluate((amount) => {
    const api = (
      window as unknown as { readonly __scoreMidiTest: ScoreMidiTestApi }
    ).__scoreMidiTest;
    api.advance(amount);
  }, milliseconds);
  // The production controller deliberately uses one low-cadence wake loop;
  // musical time itself comes from the fake monotonic source above.
  await page.waitForTimeout(75);
}

async function scoreMidiSnapshot(page: Page) {
  return page.evaluate(() => {
    const api = (
      window as unknown as { readonly __scoreMidiTest: ScoreMidiTestApi }
    ).__scoreMidiTest;
    return api.snapshot();
  });
}

async function performChordPracticeSequence(
  page: Page,
): Promise<{
  readonly cPartial: ChordObservation;
  readonly extraF: ChordObservation;
  readonly complete: ChordObservation;
}> {
  return page.evaluate(async () => {
    const api = (
      window as unknown as { readonly __scoreMidiTest: ScoreMidiTestApi }
    ).__scoreMidiTest;
    const settleUi = () =>
      new Promise<void>((resolve) => {
        window.setTimeout(() => requestAnimationFrame(() => resolve()), 0);
      });
    const observe = (): ChordObservation => {
      const keyFeedback = Object.fromEntries(
        [60, 64, 65, 67].map((note) => [
          String(note),
          document
            .querySelector<HTMLElement>(`[data-midi-note="${String(note)}"]`)
            ?.getAttribute("data-feedback") ?? null,
        ]),
      );
      const feedback = document.querySelector<HTMLElement>(
        '[data-testid="practice-feedback"]',
      );
      return {
        practiceFeedback: feedback?.dataset.feedback ?? null,
        practiceText: feedback?.textContent ?? "",
        positionText:
          document.querySelector<HTMLElement>('[data-testid="score-position"]')
            ?.textContent ?? "",
        scoreCorrectCount: document.querySelectorAll(
          '[data-score-correct="true"]',
        ).length,
        keyFeedback,
      };
    };
    const attack = async (note: number) => {
      api.emit([0x90, note, 82]);
      await settleUi();
      const observation = observe();
      api.emit([0x80, note, 0]);
      return observation;
    };

    const cPartial = await attack(60);
    const extraF = await attack(65);
    // Finish the remaining chord attacks in one browser task. The preceding
    // observations already prove partial and extra-note UI, while keeping E-G
    // together avoids spending the real 800 ms learning chord window on test polling.
    api.emit([0x90, 64, 82]);
    api.emit([0x80, 64, 0]);
    const complete = await attack(67);
    return { cPartial, extraF, complete };
  });
}

function pianoKey(page: Page, midiNumber: number) {
  return page.locator(`[data-midi-note="${String(midiNumber)}"]`);
}

function practiceMetric(page: Page, label: string) {
  return page
    .getByTestId("practice-status")
    .locator("dl > div")
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator("dd");
}

async function waitForHydratedWorkspace(page: Page): Promise<void> {
  // The score controls are present in the server-rendered HTML before their
  // React handlers are attached. A MIDI status transition is the observable
  // signal that client hydration and the first workspace effect have run.
  await expect(
    page.getByText("Comprobando este navegador", { exact: true }),
  ).toHaveCount(0);
}

async function connectScoreMidi(page: Page): Promise<void> {
  await navigateArea(page, "Ajustes");
  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();
  await expect(page.getByRole("region", {name:"Conexión"}).getByText("Piano conectado", {exact:true})).toBeVisible();
  await returnToPractice(page);
  await expect(page.getByTestId("practice-status")).toContainText(
    "Evaluación activa",
  );
}

async function expectReadyScore(page: Page, title: string): Promise<void> {
  const renderer = page.getByTestId("score-renderer");
  await expect(renderer).toHaveAttribute("data-render-state", "ready", {
    timeout: 20_000,
  });
  await expect(renderer.getByRole("img")).toHaveAccessibleName(
    `Partitura: ${title}`,
  );
  await expect(
    renderer.locator('[data-score-render-surface="staging"]'),
  ).toHaveCount(0);
  await expect(
    renderer
      .locator(
        '[data-score-render-surface="active"] svg[aria-hidden="true"]',
      )
      .first(),
  ).toBeVisible();
}

async function selectBuiltInScore(
  page: Page,
  id: "do-re-mi" | "do-mi-sol",
  title: string,
): Promise<void> {
  await waitForHydratedWorkspace(page);
  await openTechnicalPractice(page, title);
  await expect(page.locator("[data-score-selection]")).toHaveAttribute("data-score-selection", id);
  await expectReadyScore(page, title);
}

async function waitForSavedScoreZoom(page: Page, zoom: number): Promise<void> {
  await page.waitForFunction(async (expectedZoom) => {
    return new Promise<boolean>((resolve) => {
      const request = indexedDB.open("piano-trainer");
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("settings")) {
          database.close();
          resolve(false);
          return;
        }
        const transaction = database.transaction("settings", "readonly");
        const getRequest = transaction
          .objectStore("settings")
          .get("score.practice.preferences");
        getRequest.onerror = () => resolve(false);
        getRequest.onsuccess = () => {
          const savedZoom = (
            getRequest.result as
              | { readonly value?: { readonly zoom?: number } }
              | undefined
          )?.value?.zoom;
          database.close();
          resolve(savedZoom === expectedZoom);
        };
      };
    });
  }, zoom);
}

test("opens the OSMD score, preserves manual navigation, and rejects a wrong MIDI attack", async ({
  page,
}) => {
  test.slow();
  await installScoreMidiMock(page);
  await page.goto("/");

  await expect(page.getByRole("navigation", {name:"Navegación principal"})).toBeVisible();
  await expect(page.locator('[data-score-session-state="idle"]')).toBeVisible();
  await expect(page.getByTestId("score-renderer")).toHaveCount(0);
  await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do4");
  await expect(
    page.getByRole("heading", { level: 1, name: DEFAULT_SCORE_TITLE }),
  ).toBeVisible();
  await expectReadyScore(page, DEFAULT_SCORE_TITLE);

  const renderer = page.getByTestId("score-renderer");
  const expectedSummary = page.getByTestId("score-expected-summary");
  await expect(expectedSummary).toContainText("Do4");
  await expect(
    renderer.locator('[data-score-expected="true"]'),
  ).toHaveCount(1);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-expected", "true");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-feedback", "none");
  await expect(pianoKey(page, 62)).toHaveAttribute("data-expected", "false");
  const c4EventId = await renderer.getAttribute("data-current-event-id");
  expect(c4EventId).not.toBeNull();

  await openPracticeOptions(page);
  await page
    .getByRole("button", { name: "Siguiente nota o acorde" })
    .click();
  await expect(page.getByTestId("score-position")).toContainText("pulso 2");
  await expect(expectedSummary).toContainText("Re4");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-expected", "false");
  await expect(pianoKey(page, 62)).toHaveAttribute("data-expected", "true");
  const d4EventId = await renderer.getAttribute("data-current-event-id");
  expect(d4EventId).not.toBeNull();
  expect(d4EventId).not.toBe(c4EventId);

  await closePracticeOptions(page);
  await connectScoreMidi(page);
  const wrongC = await emitAttackAndObserve(page, 60, 88);

  expect(wrongC).toMatchObject({
    keyPhysical: "pressed",
    keyFeedback: "incorrect",
    practiceFeedback: "incorrect",
  });
  expect(wrongC.practiceText).toContain("Tocaste Do (C4)");
  expect(wrongC.positionText).toContain("evento 2 de 5");
  expect(wrongC.scoreCorrectCount).toBe(0);
  await expect(pianoKey(page, 60)).toHaveAttribute(
    "data-feedback",
    "incorrect",
  );
  await expect(pianoKey(page, 62)).toHaveAttribute("data-expected", "true");
  await expect(pianoKey(page, 62)).toHaveAttribute("data-feedback", "none");
  await expect(renderer).toHaveAttribute("data-current-event-id", d4EventId ?? "");
  await expect(expectedSummary).toContainText("Re4");
  await expect(page.getByTestId("score-position")).toContainText("evento 2 de 5");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("1");

  await showPracticeSettings(page, "Vista");
  await page.getByRole("tabpanel", {name:"Vista",exact:true}).getByLabel("Distribución de la partitura").selectOption("systems");
  await expect(page.getByTestId("virtual-keyboard")).toBeVisible();
  await expect(renderer.locator("svg").first()).toBeVisible();
  await expect(renderer).toHaveAttribute("data-current-event-id", d4EventId ?? "");
  await page.getByRole("tabpanel", {name:"Vista",exact:true}).getByLabel("Distribución de la partitura").selectOption("horizontal");
  await expect(page.getByTestId("virtual-keyboard")).toBeVisible();
  await expect(pianoKey(page, 62)).toHaveAttribute("data-expected", "true");

  await page.getByLabel("Zoom del pentagrama").selectOption("120");
  await expect(page.getByLabel("Zoom del pentagrama")).toHaveValue("120");
  await waitForSavedScoreZoom(page, 120);
  await page.reload();

  await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);
  await showPracticeSettings(page, "Vista");
  await expect(page.getByLabel("Zoom del pentagrama")).toHaveValue("120");
  await expect(page.getByTestId("virtual-keyboard")).toBeVisible();
});

test("processes five fast attacks in one browser task without a green blind interval", async ({ page }) => {
  await installScoreMidiMock(page);
  await page.goto("/");
  await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);
  await connectScoreMidi(page);
  await page.evaluate(() => {
    const api = (window as unknown as { __scoreMidiTest: ScoreMidiTestApi }).__scoreMidiTest;
    for (const note of [60, 62, 64, 65, 67]) {
      api.emit([0x90, note, 80]);
      api.emit([0x90, note, 80]);
      api.emit([0x80, note, 0]);
      api.advance(20);
    }
  });
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("5");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state", "completed");
});

for (const theme of ["light", "dark"] as const) {
  test(`shows released black/out-of-range keys and notation errors in ${theme}`, async ({ page }, testInfo) => {
    await page.clock.install();
    await installScoreMidiMock(page);
    await page.goto("/");
    await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);
    await connectScoreMidi(page);
    await page.clock.pauseAt(new Date(Date.now() + 60_000));
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    for (const note of [61, 108]) {
      await page.evaluate((midi) => {
        const api = (window as unknown as { __scoreMidiTest: ScoreMidiTestApi }).__scoreMidiTest;
        api.emit([0x90, midi, 80]);
        api.emit([0x80, midi, 0]);
      }, note);
      await page.clock.runFor(60);
      const key = pianoKey(page, note);
      await expect(key).toHaveAttribute("data-feedback", "incorrect");
      await expect(key).toHaveAttribute("data-physical", "idle");
      await expect(key).toHaveCSS("background-color", "rgb(196, 55, 69)");
      const visible = await key.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const region = document.querySelector('[data-testid="virtual-keyboard-scroll"]')!.getBoundingClientRect();
        return bounds.left >= region.left && bounds.right <= region.right;
      });
      expect(visible).toBe(true);
      await expect(page.getByTestId("score-position")).toContainText("evento 1 de 5");
      await page.getByTestId("virtual-keyboard-scroll").scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`released-${note}-${theme}.png`) });
      await page.clock.runFor(500);
    }
    await showPracticeSettings(page, "Vista");
    await page.getByRole("tabpanel", {name:"Vista",exact:true}).getByLabel("Distribución de la partitura").selectOption("systems");
    await page.evaluate(() => {
      const api = (window as unknown as { __scoreMidiTest: ScoreMidiTestApi }).__scoreMidiTest;
      api.emit([0x90, 62, 80]);
      api.emit([0x80, 62, 0]);
    });
    await page.clock.runFor(60);
    await expect(page.getByTestId("virtual-keyboard")).toBeVisible();
    // Compact practice presents one shared, visible feedback line.
    const indicator = page.getByTestId("practice-feedback");
    const scoreIndicator = page.getByTestId("score-incorrect-indicator");
    await expect(indicator).toBeVisible();
    await expect(indicator).toContainText("Tocaste Re (D4) · se esperaba Do (C4)");
    await indicator.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`score-only-${theme}.png`) });
    await page.clock.runFor(439);
    await expect(indicator).toBeVisible();
    await expect(indicator).toContainText("Tocaste Re (D4) · se esperaba Do (C4)");
    await page.clock.runFor(2);
    await expect(scoreIndicator).toHaveCount(0);
    await expect(indicator).not.toContainText("Tocaste Re (D4)");
  });
}

test("evaluates wrong and correct notes, pauses safely, restarts, and completes the exercise", async ({
  page,
}) => {
  test.slow();
  await installScoreMidiMock(page);
  await page.goto("/");
  await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);
  await connectScoreMidi(page);

  const expectedSummary = page.getByTestId("score-expected-summary");
  await expect(expectedSummary).toContainText("Do4");
  await expect(page.getByTestId("practice-feedback")).toContainText(
    "Toca Do (C4)",
  );

  const wrongD = await emitAttackAndObserve(page, 62, 72);
  expect(wrongD).toMatchObject({
    keyPhysical: "pressed",
    keyFeedback: "incorrect",
    keyBackgroundColor: "rgb(196, 55, 69)",
    practiceFeedback: "incorrect",
  });
  expect(wrongD.practiceText).toContain("Tocaste Re (D4)");
  expect(wrongD.practiceText).toContain("se esperaba Do (C4)");
  expect(wrongD.positionText).toContain("evento 1 de 5");
  expect(wrongD).toMatchObject({
    releasedKeyPhysical: "idle",
    releasedKeyFeedback: "incorrect",
    releasedKeyRole: "img",
    releasedKeyBackgroundColor: "rgb(196, 55, 69)",
    releasedKeyDarkBackgroundColor: "rgb(196, 55, 69)",
  });
  expect(wrongD.releasedKeyAccessibleName).toMatch(
    /Re \(D4\).*incorrecta/i,
  );
  await expect(pianoKey(page, 60)).toHaveAttribute("data-expected", "true");
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("1");
  await page.waitForTimeout(550);
  await expect(pianoKey(page, 62)).toHaveAttribute("data-feedback", "none");

  const correctC = await emitAttackAndObserve(page, 60, 76);
  expect(correctC).toMatchObject({
    keyPhysical: "pressed",
    keyFeedback: "correct",
    practiceFeedback: "correct",
  });
  expect(correctC.practiceText).toContain("Correcta: Do (C4)");
  expect(correctC.scoreCorrectCount).toBeGreaterThanOrEqual(1);
  await expect(expectedSummary).toContainText("Re4");
  await expect(page.getByTestId("score-position")).toContainText("evento 2 de 5");
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");

  await page.getByRole("button", { name: "Pausar evaluación" }).click();
  await expect(page.getByTestId("practice-status")).toHaveAttribute(
    "data-practice-state",
    "paused",
  );
  const pausedD = await emitAttackAndObserve(page, 62, 78);
  expect(pausedD).toMatchObject({
    keyPhysical: "pressed",
    keyFeedback: "none",
  });
  expect(pausedD.practiceText).toContain("En pausa · Re (D4)");
  expect(pausedD.positionText).toContain("evento 2 de 5");
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("1");

  await showPracticeSettings(page, "Práctica");
  await page.getByRole("button", { name: "Reiniciar ejercicio" }).click();
  await closePracticeOptions(page);
  await expect(expectedSummary).toContainText("Do4");
  await expect(page.getByTestId("score-position")).toContainText("evento 1 de 5");
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
  await expect(practiceMetric(page, "Eventos")).toHaveText("0 / 5");
  await page.getByRole("button", { name: "Activar evaluación" }).click();

  const exercise = [
    { midi: 60, current: "Do4", next: "Re4" },
    { midi: 62, current: "Re4", next: "Mi4" },
    { midi: 64, current: "Mi4", next: "Fa4" },
    { midi: 65, current: "Fa4", next: "Sol4" },
    { midi: 67, current: "Sol4", next: null },
  ] as const;

  for (const [index, note] of exercise.entries()) {
    await expect(expectedSummary).toContainText(note.current);
    const observation = await emitAttackAndObserve(page, note.midi, 80 + index);
    expect(observation.keyFeedback).toBe("correct");
    expect(observation.practiceFeedback).toBe("correct");
    expect(observation.scoreCorrectCount).toBeGreaterThanOrEqual(1);
    if (note.next !== null) {
      await expect(expectedSummary).toContainText(note.next);
      await expect(page.getByTestId("score-position")).toContainText(
        `evento ${String(index + 2)} de 5`,
      );
    }
  }

  await expect(page.getByTestId("practice-status")).toHaveAttribute(
    "data-practice-state",
    "completed",
  );
  await expect(page.getByTestId("practice-feedback")).toContainText(
    "Ejercicio completado",
  );
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("5");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
  await expect(practiceMetric(page, "Eventos")).toHaveText("5 / 5");
  await expect(page.getByTestId("practice-accuracy")).toContainText("100");
  await expect(pianoKey(page, 67)).toHaveAttribute("data-feedback", "correct");
});

test("keeps chord progress through an extra note, completes once, and passes Axe with feedback", async ({
  page,
}) => {
  test.slow();
  await installScoreMidiMock(page);
  await page.goto("/");
  await selectBuiltInScore(page, "do-mi-sol", CHORD_SCORE_TITLE);
  await connectScoreMidi(page);

  const observations = await performChordPracticeSequence(page);
  expect(observations.cPartial).toMatchObject({
    practiceFeedback: "partial",
    keyFeedback: {
      "60": "correct",
      "64": "none",
      "65": "none",
      "67": "none",
    },
  });
  expect(observations.cPartial.practiceText).toContain("falta Mi (E4) + Sol (G4)");
  expect(observations.cPartial.positionText).toContain("evento 1 de 1");
  expect(observations.cPartial.scoreCorrectCount).toBeGreaterThanOrEqual(1);

  expect(observations.extraF).toMatchObject({
    practiceFeedback: "incorrect",
    keyFeedback: {
      "60": "correct",
      "64": "none",
      "65": "incorrect",
      "67": "none",
    },
  });
  expect(observations.extraF.practiceText).toContain("Tocaste Fa (F4)");
  expect(observations.extraF.positionText).toContain("evento 1 de 1");

  expect(observations.complete).toMatchObject({
    practiceFeedback: "correct",
    keyFeedback: {
      "60": "correct",
      "64": "correct",
      "65": "incorrect",
      "67": "correct",
    },
  });
  expect(observations.complete.practiceText).toContain(
    "Correcta: Do (C4) + Mi (E4) + Sol (G4)",
  );
  expect(observations.complete.scoreCorrectCount).toBeGreaterThanOrEqual(3);

  await expect(page.getByTestId("practice-status")).toHaveAttribute(
    "data-practice-state",
    "completed",
  );
  await expect(page.getByTestId("practice-feedback")).toContainText(
    "Ejercicio completado",
  );
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("3");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("1");
  await expect(practiceMetric(page, "Extras")).toHaveText("1");
  await expect(practiceMetric(page, "Eventos")).toHaveText("1 / 1");
  await expect(page.getByTestId("practice-accuracy")).toContainText("75");
  for (const midiNumber of [60, 64, 67]) {
    await expect(pianoKey(page, midiNumber)).toHaveAttribute(
      "data-feedback",
      "correct",
    );
  }
  await expect(
    page.getByTestId("score-renderer").locator('[data-score-correct="true"]'),
  ).toHaveCount(3);

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});

test("runs Rhythm from count-in to deterministic early, late and missed results", async ({
  page,
}) => {
  test.slow();
  await installScoreMidiMock(page);
  await page.goto("/");
  await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);
  await connectScoreMidi(page);

  await showPracticeSettings(page, "Práctica");
  await page.getByLabel("Modo de práctica", {exact:true}).selectOption("rhythm");
  await openPracticeOptions(page);
  const rhythm = page.getByTestId("rhythm-practice-status");
  await expect(rhythm).toBeVisible();
  await expect(page.getByTestId("practice-status")).toHaveCount(0);
  await expect(page.getByLabel("Tempo de práctica")).toContainText(
    "Tempo original 80 BPM",
  );
  await page.getByRole("button", { name: "50%" }).click();
  await expect(page.getByRole("slider", { name: "Velocidad de práctica" })).toHaveValue("50");
  await expect(page.getByLabel("Tempo de práctica")).toContainText(
    "Tempo efectivo 40 BPM",
  );
  await page.getByRole("checkbox", { name: "Metrónomo" }).check();

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await page.getByRole("button", { name: "Activar modo oscuro" }).click();
  const darkAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(darkAccessibility.violations).toEqual([]);
  await page.getByRole("button", { name: "Activar modo claro" }).click();

  await closePracticeOptions(page);
  await page.getByRole("button", { name: "Iniciar ritmo" }).click();
  await expect(rhythm).toHaveAttribute("data-transport-state", "count-in");
  await expect(rhythm).toHaveAttribute("data-count-in-remaining", "4");
  await expect(rhythm).toHaveAttribute("data-metronome-accent", "true");

  for (const remaining of [3, 2, 1]) {
    await advanceRhythmTime(page, 1_500);
    await expect(rhythm).toHaveAttribute(
      "data-count-in-remaining",
      String(remaining),
    );
  }
  await advanceRhythmTime(page, 1_500);
  await expect(rhythm).toHaveAttribute("data-transport-state", "running");
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do4");
  await expect(rhythm).toHaveAttribute("data-metronome-tick-count", "5");

  await page.getByRole("button", { name: "Pausar ritmo", exact:true }).click();
  const pausedBeat = await rhythm.getAttribute("data-musical-beat");
  await advanceRhythmTime(page, 5_000);
  await expect(rhythm).toHaveAttribute("data-transport-state", "paused");
  await expect(rhythm).toHaveAttribute(
    "data-musical-beat",
    pausedBeat ?? "0.000",
  );
  await expect(page.getByTestId("rhythm-missed-notes")).toHaveText("0");
  await page.getByRole("button", { name: "Reanudar ritmo", exact:true }).click();

  await emitScoreMidi(page, [0x90, 60, 90]);
  await expect(page.getByTestId("rhythm-feedback")).toContainText(
    "Do (C4) correcta y a tiempo",
  );

  await advanceRhythmTime(page, 1_250);
  await emitScoreMidi(page, [0x80, 60, 0]);
  await emitScoreMidi(page, [0x90, 62, 91]);
  await expect(page.getByTestId("rhythm-feedback")).toContainText(
    "Re (D4) correcta, pero anticipada 250 ms",
  );

  await advanceRhythmTime(page, 1_500);
  await emitScoreMidi(page, [0x80, 62, 0]);
  await advanceRhythmTime(page, 250);
  await emitScoreMidi(page, [0x90, 64, 92]);
  await expect(page.getByTestId("rhythm-feedback")).toContainText(
    "Mi (E4) correcta y a tiempo",
  );

  await advanceRhythmTime(page, 1_500);
  await emitScoreMidi(page, [0x80, 64, 0]);
  await advanceRhythmTime(page, 250);
  await emitScoreMidi(page, [0x90, 65, 93]);
  await expect(page.getByTestId("rhythm-feedback")).toContainText(
    "Fa (F4) correcta, pero tarde 250 ms",
  );

  await advanceRhythmTime(page, 1_500);
  await emitScoreMidi(page, [0x80, 65, 0]);
  await advanceRhythmTime(page, 101);
  await expect(page.getByTestId("rhythm-feedback")).toContainText(
    "Nota omitida: Sol (G4)",
  );
  await expect(page.getByTestId("rhythm-missed-notes")).toHaveText("1");

  await advanceRhythmTime(page, 5_649);
  await expect(rhythm).toHaveAttribute("data-transport-state", "completed");
  await page.getByText("Ver resultados de esta pasada", { exact: true }).click();
  await expect(page.getByTestId("rhythm-session-summary")).toBeVisible();
  await expect(page.getByTestId("rhythm-note-score")).toHaveText("80%");
  await expect(page.getByTestId("rhythm-timing-score")).toHaveText("60%");
  await expect(page.getByTestId("rhythm-duration-score")).toContainText(
    "76,7",
  );
  await expect(rhythm).toHaveAttribute("data-metronome-tick-count", "12");

  const mock = await scoreMidiSnapshot(page);
  expect(mock.audioContextCount).toBe(1);
  expect(mock.audioResumeCount).toBe(1);
  expect(mock.audioFrequencies).toContain(1_600);
  expect(mock.audioFrequencies).toContain(1_000);

  await page.reload();
  await navigateArea(page, "Crear partitura");
  await page.getByLabel("Ejercicio MusicXML").selectOption("do-re-mi");
  await returnToPractice(page);
  await showPracticeSettings(page, "Práctica");
  await expect(page.getByLabel("Modo de práctica", {exact:true})).toHaveValue("rhythm");
  await openPracticeOptions(page);
  await expect(page.getByRole("slider", { name: "Velocidad de práctica" })).toHaveValue("50");
});

test("renders one C-E-G event and preserves a valid grand-staff import after a bad file", async ({
  page,
}) => {
  test.slow();
  await installUnsupportedMidi(page);
  await page.goto("/");
  await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);

  await selectBuiltInScore(page, "do-mi-sol", CHORD_SCORE_TITLE);

  const renderer = page.getByTestId("score-renderer");
  await expect(page.getByTestId("score-position")).toContainText(
    "evento 1 de 1",
  );
  await expect(page.getByTestId("score-expected-summary")).toContainText(
    "Do4 + Mi4 + Sol4",
  );
  expect(
    await renderer.locator('[data-score-expected="true"]').count(),
  ).toBeGreaterThanOrEqual(1);
  await expect(
    page.locator('[data-expected="true"]'),
  ).toHaveCount(3);
  for (const midiNumber of [60, 64, 67]) {
    await expect(pianoKey(page, midiNumber)).toHaveAttribute(
      "data-expected",
      "true",
    );
  }

  await openPracticeOptions(page, true);
  await page
    .getByLabel("Archivo de partitura")
    .setInputFiles("public/scores/grand-staff.musicxml");
  await expectReadyScore(page, GRAND_STAFF_TITLE);
  await expect(page.getByLabel("Ejercicio MusicXML")).toHaveValue("imported");
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do3");
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do5");
  await expect(pianoKey(page, 48)).toHaveAttribute("data-expected", "true");
  await expect(pianoKey(page, 72)).toHaveAttribute("data-expected", "true");

  await closePracticeOptions(page);
  await page.getByRole("radio", { name: "Derecha" }).click();
  await expect(page.getByRole("radio", { name: "Derecha" })).toBeChecked();
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do5");
  await expect(page.getByTestId("score-expected-summary")).not.toContainText(
    "Do3",
  );
  await expect(pianoKey(page, 48)).toHaveAttribute("data-expected", "false");
  await expect(pianoKey(page, 72)).toHaveAttribute("data-expected", "true");
  await expect(
    renderer.locator('[data-score-expected="true"]'),
  ).toHaveCount(1);

  await page.getByRole("radio", { name: "Izquierda" }).click();
  await expect(page.getByRole("radio", { name: "Izquierda" })).toBeChecked();
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do3");
  await expect(page.getByTestId("score-expected-summary")).not.toContainText(
    "Do5",
  );
  await expect(pianoKey(page, 48)).toHaveAttribute("data-expected", "true");
  await expect(pianoKey(page, 72)).toHaveAttribute("data-expected", "false");

  await page.getByRole("radio", { name: "Ambas" }).click();
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do3");
  await expect(page.getByTestId("score-expected-summary")).toContainText("Do5");
  const eventBeforeInvalidImport = await renderer.getAttribute(
    "data-current-event-id",
  );
  const activeSurface = renderer.locator(
    '[data-score-render-surface="active"]',
  );
  await expect(activeSurface).toHaveCount(1);
  const activeSurfaceHandle = await activeSurface.elementHandle();
  if (activeSurfaceHandle === null) {
    throw new Error("The active OSMD surface disappeared before invalid import");
  }

  await openPracticeOptions(page, true);
  await page.getByLabel("Archivo de partitura").setInputFiles({
    name: "broken.musicxml",
    mimeType: "application/xml",
    buffer: Buffer.from("<score-partwise><part>"),
  });
  const importAlert = page.locator('[data-score-error-kind="import"]');
  await expect(importAlert).toBeVisible();
  await expect(importAlert).toContainText(
    "La partitura anterior se mantiene sin cambios",
  );
  await expect(
    page.getByRole("heading", { level: 1, name: GRAND_STAFF_TITLE }),
  ).toBeVisible();
  await expect(renderer).toHaveAttribute("data-render-state", "ready");
  await expect(renderer).toHaveAttribute(
    "data-current-event-id",
    eventBeforeInvalidImport ?? "",
  );
  const sameSurface = await activeSurface.evaluate(
    (current, previous) => current === previous,
    activeSurfaceHandle,
  );
  expect(sameSurface).toBe(true);
  await activeSurfaceHandle.dispose();
});

test("keeps score overflow internal at 320px and passes Axe in light and dark themes", async ({
  page,
}) => {
  test.slow();
  await page.emulateMedia({ colorScheme: "light" });
  await installUnsupportedMidi(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/");
  await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const keyboardScroll = page.getByTestId("virtual-keyboard-scroll");
  const keyboardMetrics = await keyboardScroll.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(keyboardMetrics.clientWidth).toBeGreaterThan(0);
  expect(keyboardMetrics.scrollWidth).toBeGreaterThan(
    keyboardMetrics.clientWidth,
  );
  const scoreMetrics = await page
    .getByTestId("score-renderer")
    .getByRole("img")
    .evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
  expect(scoreMetrics.clientWidth).toBeGreaterThan(0);
  expect(scoreMetrics.scrollWidth).toBeGreaterThan(scoreMetrics.clientWidth);
  await page.waitForTimeout(200);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    ),
  ).toBe(false);

  const lightAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(lightAccessibility.violations).toEqual([]);

  await page.getByRole("button", { name: "Activar modo oscuro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByTestId("score-renderer")).toHaveAttribute(
    "data-render-state",
    "ready",
  );
  const darkAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(darkAccessibility.violations).toEqual([]);
});
