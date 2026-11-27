import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

for (const width of [1280, 390]) {
  for (const area of ["Aprender", "Biblioteca"] as const) {
    test(`${area}: filtros y contraste accesibles a ${width}px en ambos temas`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 720 });
      await page.goto("/");
      await expect(page.getByTestId("learning-song-card")).toHaveCount(20);
      if (area === "Biblioteca") {
        await page.getByRole("navigation", { name: "Navegación principal" })
          .getByRole("button", { name: area, exact: true }).click();
      }
      const search = page.getByLabel("Buscar canción", { exact: true });
      await search.fill("learning-09-nocturne");
      await expect(page.getByTestId("learning-song-card")).toHaveCount(1);
      await search.fill("");
      await expect(page.getByTestId("learning-song-card")).toHaveCount(20);
      await expect(page.getByText("100 de 100 piezas de la ruta", { exact: true })).toBeVisible();

      for (const theme of ["light", "dark"] as const) {
        const themeButton = page.getByRole("button", {
          name: theme === "dark" ? "Activar modo oscuro" : "Activar modo claro",
          exact: true,
        });
        if (await themeButton.count()) await themeButton.click();
        const accessibility = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa"]).analyze();
        expect(accessibility.violations).toEqual([]);
        const geometry = await page.getByRole("region", { name: "Encontrar una canción" })
          .evaluate(element => ({
            width: innerWidth,
            contentWidth: document.documentElement.scrollWidth,
            controls: [...element.querySelectorAll("input,select")].map(control => {
              const bounds = control.getBoundingClientRect();
              return { left: bounds.left, right: bounds.right };
            }),
          }));
        expect(geometry.contentWidth).toBeLessThanOrEqual(width);
        expect(geometry.controls.every(control => control.left >= 0 && control.right <= geometry.width)).toBe(true);
      }
    });
  }
}
