import {
  expect,
  test,
  type ConsoleMessage,
  type Page,
} from "@playwright/test";

interface DevScoreMidiTestApi {
  emit(data: readonly number[]): void;
}

const SCORE_TITLE = "Ejercicio de prueba — Do Re Mi";
const SCORE_TRACE_PREFIX = "[Piano Trainer][Score]";
const PREPARATION_TEXT = /Descargando la partitura|Validando la partitura|Interpretando el modelo musical|Preparando notas y acordes esperados|Cargando el motor de partitura|Preparando la partitura/;

async function installDevScoreMidiMock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    class FakeMidiInput extends EventTarget {
      readonly id = "phase4-dev-digital-piano";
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
          "piano-trainer-dev-score-midi-permission",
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
                  "piano-trainer-dev-score-midi-permission",
                ) === "granted"
                  ? "granted"
                  : "prompt",
            };
          }
          return originalQuery(descriptor);
        },
      });
    }

    const api: DevScoreMidiTestApi = {
      emit(data) {
        input.emit(data);
      },
    };
    Object.defineProperty(window, "__devScoreMidiTest", {
      configurable: true,
      value: api,
    });
  });
}

async function emitMidi(page: Page, data: readonly number[]): Promise<void> {
  await page.evaluate((packet) => {
    const api = (
      window as unknown as {
        readonly __devScoreMidiTest: DevScoreMidiTestApi;
      }
    ).__devScoreMidiTest;
    api.emit(packet);
  }, data);
}

function pianoKey(page: Page, midiNumber: number) {
  return page.locator(`[data-midi-note="${String(midiNumber)}"]`);
}

test("loads the real built-in score through next dev Strict Mode", async ({
  page,
}, testInfo) => {
  test.slow();
  const scoreTraces: string[] = [];
  const scoreErrors: string[] = [];
  const pageErrors: string[] = [];

  await installDevScoreMidiMock(page);

  page.on("console", (message: ConsoleMessage) => {
    const text = message.text();
    if (!text.includes(SCORE_TRACE_PREFIX)) {
      return;
    }
    scoreTraces.push(text);
    if (message.type() === "error") {
      scoreErrors.push(text);
    }
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");

  const workspace = page.locator("[data-score-session-state]");
  const selector = page.getByLabel("Ejercicio MusicXML");
  await expect(workspace).toHaveAttribute("data-score-session-state", "idle");
  await expect(workspace).toHaveAttribute("data-score-selection", "ninguna");
  await expect(selector).toHaveValue("");
  await expect(
    page.getByText("Selecciona una partitura para comenzar."),
  ).toBeVisible();
  await expect(page.getByText(PREPARATION_TEXT)).toHaveCount(0);
  await expect(page.getByTestId("score-renderer")).toHaveCount(0);

  const scoreResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/scores/do-re-mi.musicxml",
  );
  await selector.selectOption("do-re-mi");
  const scoreResponse = await scoreResponsePromise;
  expect(scoreResponse.status()).toBe(200);
  await expect(selector).toHaveValue("do-re-mi");

  const renderer = page.getByTestId("score-renderer");
  await expect(workspace).toHaveAttribute("data-score-session-state", "ready");
  await expect(renderer).toHaveAttribute("data-render-state", "ready", {
    timeout: 30_000,
  });
  await expect(
    page.getByRole("heading", { level: 1, name: SCORE_TITLE }),
  ).toBeVisible();
  await expect(renderer.getByRole("img")).toHaveAccessibleName(
    `Partitura: ${SCORE_TITLE}`,
  );
  await expect(
    renderer
      .locator(
        '[data-score-render-surface="active"] svg[aria-hidden="true"]',
      )
      .first(),
  ).toBeVisible();
  await expect(
    renderer.locator('[data-score-render-surface="staging"]'),
  ).toHaveCount(0);

  const expectedSummary = page.getByTestId("score-expected-summary");
  await expect(expectedSummary).toContainText("C4");
  await expect(pianoKey(page, 60)).toHaveAttribute(
    "data-expected",
    "true",
  );
  const c4EventId = await renderer.getAttribute("data-current-event-id");
  expect(c4EventId).not.toBeNull();

  await page.getByRole("button", { name: "Permitir acceso MIDI" }).click();
  const midiInput = page.getByLabel("Entrada MIDI");
  await expect(midiInput).toHaveValue("phase4-dev-digital-piano");
  await midiInput.selectOption({ label: "Digital Piano" });
  await expect(page.getByText("Piano conectado")).toBeVisible();
  await expect(page.getByTestId("practice-status")).toHaveAttribute(
    "data-practice-state",
    "active",
  );

  const correctAttempts = page.getByTestId("practice-correct-attempts");
  const incorrectAttempts = page.getByTestId("practice-incorrect-attempts");
  await expect(correctAttempts).toHaveText("0");
  await expect(incorrectAttempts).toHaveText("0");

  await emitMidi(page, [0x90, 62, 88]);
  await expect(pianoKey(page, 62)).toHaveAttribute(
    "data-physical",
    "pressed",
  );
  await expect(pianoKey(page, 62)).toHaveAttribute(
    "data-feedback",
    "incorrect",
  );
  await expect(page.getByTestId("practice-feedback")).toHaveAttribute(
    "data-feedback",
    "incorrect",
  );
  await expect(page.getByTestId("practice-feedback")).toContainText(
    "Tocaste Re (D4)",
  );
  await expect(correctAttempts).toHaveText("0");
  await expect(incorrectAttempts).toHaveText("1");
  await expect(renderer).toHaveAttribute(
    "data-current-event-id",
    c4EventId ?? "",
  );
  await expect(expectedSummary).toContainText("C4");
  await expect(page.getByTestId("score-position")).toContainText(
    "evento 1 de 5",
  );

  await emitMidi(page, [0x80, 62, 0]);
  await expect(pianoKey(page, 62)).toHaveAttribute("data-physical", "idle");
  await expect(correctAttempts).toHaveText("0");
  await expect(incorrectAttempts).toHaveText("1");
  await expect(renderer).toHaveAttribute(
    "data-current-event-id",
    c4EventId ?? "",
  );

  await emitMidi(page, [0x90, 60, 92]);
  await expect(pianoKey(page, 60)).toHaveAttribute(
    "data-feedback",
    "correct",
  );
  await expect(correctAttempts).toHaveText("1");
  await expect(incorrectAttempts).toHaveText("1");
  await expect(expectedSummary).toContainText("D4");
  await expect(page.getByTestId("score-position")).toContainText(
    "evento 2 de 5",
  );
  await expect(pianoKey(page, 60)).toHaveAttribute(
    "data-expected",
    "false",
  );
  await expect(pianoKey(page, 62)).toHaveAttribute(
    "data-expected",
    "true",
  );
  const d4EventId = await renderer.getAttribute("data-current-event-id");
  expect(d4EventId).not.toBeNull();
  expect(d4EventId).not.toBe(c4EventId);

  await emitMidi(page, [0x80, 60, 0]);
  await page.waitForTimeout(400);
  await expect(renderer).toHaveAttribute(
    "data-current-event-id",
    d4EventId ?? "",
  );
  await expect(page.getByTestId("score-position")).toContainText(
    "evento 2 de 5",
  );
  await expect(correctAttempts).toHaveText("1");
  await expect(incorrectAttempts).toHaveText("1");

  await expect(page.getByText(PREPARATION_TEXT)).toHaveCount(0);
  await expect(page.locator("[data-score-error-kind]")).toHaveCount(0);
  await expect(renderer.getByRole("alert")).toHaveCount(0);

  const requiredTraces = [
    "fetching · stage",
    "validating · stage",
    "parsing · stage",
    "preparing · stage",
    "ready · domain:committed",
    "renderer-loading · dynamic-import-complete",
    "rendering · osmd-load-complete",
    "rendering · osmd-render-complete",
    "ready · view-render-committed",
  ];
  for (const trace of requiredTraces) {
    expect(
      scoreTraces.some((message) => message.includes(trace)),
      `Missing development score trace: ${trace}`,
    ).toBe(true);
  }
  expect(scoreErrors).toEqual([]);
  expect(pageErrors).toEqual([]);

  await page.screenshot({
    path: testInfo.outputPath("score-dev-ready.png"),
    fullPage: true,
  });
});
