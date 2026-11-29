import {mkdirSync} from "node:fs";
import {test,expect,type Page} from "@playwright/test";
import {bootCascade,emitCascadeMidi} from "./helpers/cascade-midi";
import {openTechnicalPractice,showPracticeSettings} from "./helpers/navigation";
async function open(page:Page,theme:"light"|"dark"="light"){
 await bootCascade(page,theme);await openTechnicalPractice(page);await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
}

test("preparation, visual pulse and metronome remain independent in all combinations",async({page})=>{
 test.setTimeout(90000);await open(page);
 for(const seconds of [0,3])for(const sound of [false,true])for(const visual of [false,true]){
  await showPracticeSettings(page,"Práctica");
  await page.getByLabel("Cuenta atrás en segundos",{exact:true}).selectOption(String(seconds));
  await page.getByRole("checkbox",{name:"Metrónomo",exact:true}).setChecked(sound);
  await page.getByRole("checkbox",{name:"Contador visual",exact:true}).setChecked(visual);
  await page.getByRole("button",{name:"Empezar",exact:true}).click();
  if(seconds)await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","preparing");
  await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","running");
  if(visual)await expect(page.getByTestId("attempt-state")).toContainText("Pulso");else await expect(page.getByTestId("attempt-state")).not.toContainText("Pulso");
  await showPracticeSettings(page,"Práctica");
  await expect(page.getByRole("checkbox",{name:"Metrónomo",exact:true})).toBeChecked({checked:sound});
  await page.getByRole("button",{name:"Finalizar pasada",exact:true}).click();
 }
});
test("preparation is cancellable, prestart MIDI is ignored, and pauses preserve one attempt",async({page})=>{
 await open(page);const initial=await page.getByTestId("score-position").textContent();
 await emitCascadeMidi(page,[[0x90,60,90],[0x80,60,0]]);await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");
 await page.getByRole("button",{name:"Empezar",exact:true}).click();await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","preparing");
 await emitCascadeMidi(page,[[0x90,60,90],[0x80,60,0]]);await page.getByRole("button",{name:"Cancelar preparación"}).click();
 await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","ready");await expect(page.getByTestId("score-position")).toHaveText(initial!);
 await page.getByRole("button",{name:"Empezar",exact:true}).click();await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","running");
 await expect(page.getByTestId("attempt-state")).toContainText("¡Ya!");
 await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");await emitCascadeMidi(page,[[0x90,60,90],[0x80,60,0]]);await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
 await page.getByRole("button",{name:"Pausar",exact:true}).click();const text=await page.getByTestId("attempt-state").textContent();await page.waitForTimeout(1100);await expect(page.getByTestId("attempt-state")).toHaveText(text!);
 await page.getByRole("button",{name:"Reanudar",exact:true}).click();await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","running");await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
});
for(const [name,width,height,theme,rotate] of [["laptop",1366,768,"light",false],["compact",1280,720,"dark",false],["ipad-portrait",768,1024,"light",false],["ipad-landscape",1024,768,"dark",true],["mobile",390,844,"light",false]] as const){
 test(`practice, progress and local chat ${name}`,async({page})=>{
  test.setTimeout(90000);await page.setViewportSize({width,height});let posts=0;
  await page.route("**/api/feedback",route=>{if(route.request().method()==="POST")posts++;return route.fulfill({json:{configured:false,model:"unconfigured",limits:{timeoutMs:30000}}});});
  await open(page,theme);if(rotate)await page.getByRole("button",{name:"Girar 180°"}).click();
  await page.getByRole("button",{name:"Empezar",exact:true}).click();await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","running");
  await emitCascadeMidi(page,[[0x90,62,90],[0x80,62,0],[0x90,60,90],[0x80,60,0]]);await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
  const geometry=await page.locator('[data-score-scroll]').evaluate(el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:innerWidth,height:innerHeight};});
  expect(geometry.left).toBeGreaterThanOrEqual(-1);expect(geometry.right).toBeLessThanOrEqual(width+1);expect(geometry.top).toBeGreaterThanOrEqual(-1);expect(geometry.bottom).toBeLessThanOrEqual(height+1);
  mkdirSync("docs/practice-evidence",{recursive:true});await page.screenshot({path:`docs/practice-evidence/${name}-practice.png`});
  await showPracticeSettings(page,"Práctica");await page.getByRole("button",{name:"Finalizar pasada"}).click();await page.getByRole("button",{name:"Ocultar ajustes",exact:true}).click();
  await expect(page.getByRole("button",{name:/^Profesor de piano.*Resumen disponible/})).toBeVisible();await page.getByRole("button",{name:/^Profesor de piano/}).click();
  await expect(page.getByRole("dialog",{name:"Tu profesor de piano"})).toBeVisible();await page.getByRole("button",{name:"¿Qué debo mejorar?",exact:true}).click();await expect(page.getByLabel("Tu pregunta",{exact:true})).toHaveValue("¿Qué debo mejorar?");
  await expect(page.getByRole("button",{name:"Enviar al profesor IA"})).toBeDisabled();expect(posts).toBe(0);await page.screenshot({path:`docs/practice-evidence/${name}-chat.png`});
  await page.getByRole("button",{name:"Cerrar historial y feedback"}).click();await expect(page.getByRole("button",{name:"Profesor de piano",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Volver a Biblioteca"}).click();await page.getByRole("navigation",{name:"Navegación principal"}).getByRole("button",{name:"Progreso",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Progreso",exact:true})).toBeVisible();await expect(page.getByText("2 / 2 ataques y omisiones evaluadas")).not.toBeVisible();
  await expect(page.getByText("1 / 2 ataques y omisiones evaluadas")).toBeVisible();await page.screenshot({path:`docs/practice-evidence/${name}-progress.png`,fullPage:true});expect(posts).toBe(0);
 });
}
