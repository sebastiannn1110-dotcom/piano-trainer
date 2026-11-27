import { expect, type Page } from "@playwright/test";

export async function navigateArea(page: Page, name: "Aprender" | "Biblioteca" | "Crear partitura" | "Ajustes") {
  const navigation = page.getByRole("navigation", {name:"Navegación principal"});
  if (!await navigation.isVisible()) {
    const leaveFocus = page.getByRole("button", {name:"Salir de concentración",exact:true});
    if (await leaveFocus.isVisible()) await leaveFocus.click();
    await page.getByRole("button", {name:"Volver a Biblioteca",exact:true}).click();
  }
  await navigation.getByRole("button", {name,exact:true}).click();
}
export async function openTechnicalPractice(page: Page, title = "Ejercicio de prueba — Do Re Mi") {
  await navigateArea(page, "Biblioteca");
  const summary = page.getByText("Ejercicios técnicos anteriores · práctica libre", {exact:true});
  if (!await summary.evaluate(element=>element.closest("details")?.open)) await summary.click();
  await page.getByRole("button", {name:title,exact:true}).click();
  await expect(page.getByRole("heading", {level:1,name:title,exact:true})).toBeVisible();
}
export async function showPracticeSettings(page: Page, tab: "Práctica" | "Vista" | "Teclado" | "Avanzado") {
  const show = page.getByRole("button", {name:"Mostrar ajustes",exact:true});
  if (await show.isVisible()) await show.click();
  await page.getByRole("tab", {name:tab,exact:true}).click();
}
export async function openPracticeOptions(page: Page, includeImport = false) {
  await showPracticeSettings(page, "Avanzado");
  if(includeImport) {
    const summary=page.getByText("Elegir ejercicio o importar", {exact:true});
    if (!await summary.evaluate(element=>element.closest("details")?.open)) await summary.click();
  }
}
export async function closePracticeOptions(page: Page) {
  const close=page.getByRole("button", {name:"Ocultar ajustes",exact:true});
  if(await close.isVisible()) await close.click();
}
export async function returnToPractice(page: Page) {
  await page.getByRole("button", {name:"Volver a la práctica",exact:true}).click();
  const activate=page.getByRole("button", {name:"Activar evaluación",exact:true});
  if(await activate.isVisible()) await activate.click();
}
