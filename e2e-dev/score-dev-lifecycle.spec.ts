import { expect, test, type ConsoleMessage } from "@playwright/test";

const SCORE_TITLE = "Ejercicio de prueba — Do Re Mi";
const SCORE_TRACE_PREFIX = "[Piano Trainer][Score]";
const PREPARATION_TEXT = /Descargando la partitura|Validando la partitura|Interpretando el modelo musical|Preparando notas y acordes esperados|Cargando el motor de partitura|Preparando la partitura/;

test("loads the real built-in score through next dev Strict Mode", async ({
  page,
}, testInfo) => {
  test.slow();
  const scoreTraces: string[] = [];
  const scoreErrors: string[] = [];
  const pageErrors: string[] = [];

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
  await expect(page.locator('[data-midi-note="60"]')).toHaveAttribute(
    "data-expected",
    "true",
  );

  await page
    .getByRole("button", { name: "Siguiente nota o acorde" })
    .click();
  await expect(expectedSummary).toContainText("D4");
  await expect(page.locator('[data-midi-note="60"]')).toHaveAttribute(
    "data-expected",
    "false",
  );
  await expect(page.locator('[data-midi-note="62"]')).toHaveAttribute(
    "data-expected",
    "true",
  );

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
