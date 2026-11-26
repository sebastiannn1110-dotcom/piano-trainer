import { expect, test } from "@playwright/test";
import { navigateArea } from "../e2e/helpers/navigation";

test("HTTP acquisition failure exposes the original cause without claiming a YouTube restriction", async ({ page }) => {
  await page.goto("/");
  await navigateArea(page, "Crear partitura");
  await page.getByLabel("Enlace de la canción", { exact: true }).fill("https://youtu.be/Http403Fail");
  await page.getByRole("button", { name: "Obtener audio del enlace", exact: true }).click();
  await expect(page.getByRole("region", { name: "Crear partitura desde audio" }).getByRole("alert")).toContainText("HTTP 403 Forbidden");
  await page.getByText("Diagnóstico de importación", { exact: true }).click();
  const diagnostic = page.locator("details").filter({ has: page.getByText("Diagnóstico de importación", { exact: true }) }).locator("pre");
  await expect(diagnostic).toContainText('"errorCode": "HTTP_FORBIDDEN"');
  await expect(diagnostic).toContainText('"phase": "download"');
  await expect(diagnostic).toContainText('"httpStatus": 403');
  await expect(diagnostic).toContainText('"host": "cdn.example.org"');
  await expect(diagnostic).toContainText("Metadatos resueltos");
  await expect(diagnostic).not.toContainText("SOURCE_RESTRICTED");
  await expect(diagnostic).not.toContainText("secret");
  await expect(page.getByText("Audio disponible", { exact: true })).toHaveCount(0);
});
