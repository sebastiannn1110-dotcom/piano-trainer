import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

interface ScoreMidiTestApi {
  emit(data: readonly number[]): void;
}

const DEFAULT_SCORE_TITLE = "Ejercicio de prueba — Do Re Mi";
const CHORD_SCORE_TITLE = "Ejercicio de prueba — Do Mi Sol";
const GRAND_STAFF_TITLE = "Gran pentagrama — Manos separadas";

async function installScoreMidiMock(page: Page): Promise<void> {
  await page.addInitScript(() => {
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

async function emitMidi(page: Page, data: readonly number[]): Promise<void> {
  await page.evaluate((packet) => {
    const api = (
      window as unknown as { readonly __scoreMidiTest: ScoreMidiTestApi }
    ).__scoreMidiTest;
    api.emit(packet);
  }, data);
}

function pianoKey(page: Page, midiNumber: number) {
  return page.locator(`[data-midi-note="${String(midiNumber)}"]`);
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
  const selector = page.getByLabel("Ejercicio MusicXML");
  await selector.selectOption(id);
  await expect(selector).toHaveValue(id);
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

test("opens the OSMD score, navigates expectations, and keeps MIDI reflection non-evaluative", async ({
  page,
}) => {
  test.slow();
  await installScoreMidiMock(page);
  await page.goto("/");

  const selector = page.getByLabel("Ejercicio MusicXML");
  await expect(selector).toHaveValue("");
  await expect(selector.locator("option")).toHaveText([
    "Elige una partitura",
    DEFAULT_SCORE_TITLE,
    CHORD_SCORE_TITLE,
  ]);
  await expect(page.locator('[data-score-session-state="idle"]')).toBeVisible();
  await expect(
    page.getByText("Selecciona una partitura para comenzar."),
  ).toBeVisible();
  await expect(
    page.getByText("Preparando MusicXML y modelo musical..."),
  ).toHaveCount(0);
  await expect(page.getByTestId("score-renderer")).toHaveCount(0);

  await selector.selectOption("do-re-mi");
  await expect(page.getByTestId("score-expected-summary")).toContainText("C4");
  await expect(
    page.getByRole("heading", { level: 1, name: DEFAULT_SCORE_TITLE }),
  ).toBeVisible();
  await expectReadyScore(page, DEFAULT_SCORE_TITLE);

  const renderer = page.getByTestId("score-renderer");
  const expectedSummary = page.getByTestId("score-expected-summary");
  await expect(expectedSummary).toContainText("C4");
  await expect(
    renderer.locator('[data-score-expected="true"]'),
  ).toHaveCount(1);
  await expect(pianoKey(page, 60)).toHaveAttribute("data-expected", "true");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-feedback", "none");
  await expect(pianoKey(page, 62)).toHaveAttribute("data-expected", "false");
  const c4EventId = await renderer.getAttribute("data-current-event-id");
  expect(c4EventId).not.toBeNull();

  await page
    .getByRole("button", { name: "Siguiente nota o acorde" })
    .click();
  await expect(page.getByTestId("score-position")).toContainText("pulso 2");
  await expect(expectedSummary).toContainText("D4");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-expected", "false");
  await expect(pianoKey(page, 62)).toHaveAttribute("data-expected", "true");
  const d4EventId = await renderer.getAttribute("data-current-event-id");
  expect(d4EventId).not.toBeNull();
  expect(d4EventId).not.toBe(c4EventId);

  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();
  await expect(page.getByText("Piano conectado")).toBeVisible();
  await emitMidi(page, [0x90, 60, 88]);

  await expect(pianoKey(page, 60)).toHaveAttribute("data-physical", "pressed");
  await expect(pianoKey(page, 60)).toHaveAttribute("data-feedback", "none");
  await expect(pianoKey(page, 62)).toHaveAttribute("data-expected", "true");
  await expect(pianoKey(page, 62)).toHaveAttribute("data-feedback", "none");
  await expect(renderer).toHaveAttribute("data-current-event-id", d4EventId ?? "");
  await expect(expectedSummary).toContainText("D4");
  await expect(page.getByTestId("score-position")).toContainText("evento 2 de 5");
  await emitMidi(page, [0x80, 60, 0]);

  const scoreOnly = page.getByRole("radio", {
    name: "Pentagrama",
    exact: true,
  });
  const scoreAndKeyboard = page.getByRole("radio", {
    name: "Pentagrama + teclado",
  });
  await scoreOnly.click();
  await expect(scoreOnly).toBeChecked();
  await expect(
    page.getByRole("heading", { name: "Teclado virtual" }),
  ).toHaveCount(0);
  await expect(renderer.locator("svg").first()).toBeVisible();

  await scoreAndKeyboard.click();
  await expect(scoreAndKeyboard).toBeChecked();
  await expect(
    page.getByRole("heading", { name: "Teclado virtual" }),
  ).toBeVisible();
  await expect(pianoKey(page, 62)).toHaveAttribute("data-expected", "true");

  await page.getByLabel("Zoom del pentagrama").selectOption("120");
  await expect(page.getByLabel("Zoom del pentagrama")).toHaveValue("120");
  await waitForSavedScoreZoom(page, 120);
  await page.reload();

  await expect(page.getByLabel("Zoom del pentagrama")).toHaveValue("120");
  await expect(page.getByLabel("Ejercicio MusicXML")).toHaveValue("");
  await selectBuiltInScore(page, "do-re-mi", DEFAULT_SCORE_TITLE);
  await expect(scoreAndKeyboard).toBeChecked();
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
    "C4 + E4 + G4",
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

  await page
    .getByLabel("Archivo MusicXML")
    .setInputFiles("public/scores/grand-staff.musicxml");
  await expectReadyScore(page, GRAND_STAFF_TITLE);
  await expect(page.getByLabel("Ejercicio MusicXML")).toHaveValue("imported");
  await expect(page.getByTestId("score-expected-summary")).toContainText("C3");
  await expect(page.getByTestId("score-expected-summary")).toContainText("C5");
  await expect(pianoKey(page, 48)).toHaveAttribute("data-expected", "true");
  await expect(pianoKey(page, 72)).toHaveAttribute("data-expected", "true");

  await page.getByRole("radio", { name: "Derecha" }).click();
  await expect(page.getByRole("radio", { name: "Derecha" })).toBeChecked();
  await expect(page.getByTestId("score-expected-summary")).toContainText("C5");
  await expect(page.getByTestId("score-expected-summary")).not.toContainText(
    "C3",
  );
  await expect(pianoKey(page, 48)).toHaveAttribute("data-expected", "false");
  await expect(pianoKey(page, 72)).toHaveAttribute("data-expected", "true");
  await expect(
    renderer.locator('[data-score-expected="true"]'),
  ).toHaveCount(1);

  await page.getByRole("radio", { name: "Izquierda" }).click();
  await expect(page.getByRole("radio", { name: "Izquierda" })).toBeChecked();
  await expect(page.getByTestId("score-expected-summary")).toContainText("C3");
  await expect(page.getByTestId("score-expected-summary")).not.toContainText(
    "C5",
  );
  await expect(pianoKey(page, 48)).toHaveAttribute("data-expected", "true");
  await expect(pianoKey(page, 72)).toHaveAttribute("data-expected", "false");

  await page.getByRole("radio", { name: "Ambas" }).click();
  await expect(page.getByTestId("score-expected-summary")).toContainText("C3");
  await expect(page.getByTestId("score-expected-summary")).toContainText("C5");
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

  await page.getByLabel("Archivo MusicXML").setInputFiles({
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
