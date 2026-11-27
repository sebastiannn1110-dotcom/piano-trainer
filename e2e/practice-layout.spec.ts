import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { installCascadeMidi, cascadeMidiStatus } from "./helpers/cascade-midi";
import { navigateArea, showPracticeSettings, closePracticeOptions } from "./helpers/navigation";
import type { CascadeCanvasElement } from "../src/features/cascade/ui/cascade-view";

test.describe.configure({timeout:120_000});
const sizes = [[1304,590],[1280,600],[1280,720],[1366,768],[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[600,900],[390,844],[844,390]] as const;
async function open(page: Page, theme: "light" | "dark") {
  await installCascadeMidi(page,theme); await page.goto("/");
  await page.getByLabel("Buscar canción").fill("learning-09-nocturne");
  await page.locator('[data-song-id="learning-09-nocturne"]').getByRole("button",{name:"Practicar",exact:true}).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
}
async function clippedMusic(page: Page) {
  return page.locator('[data-score-expected="true"], [data-practice-cursor]').evaluateAll(elements => elements.flatMap(element => {
    const rect = element.getBoundingClientRect();
    const failures: string[] = [];
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor), clip = ancestor.getBoundingClientRect();
      if (/(hidden|clip|auto|scroll)/.test(style.overflowX) && (rect.left < clip.left-1 || rect.right > clip.right+1)) failures.push("horizontal:"+ancestor.tagName);
      if (/(hidden|clip|auto|scroll)/.test(style.overflowY) && (rect.top < clip.top-1 || rect.bottom > clip.bottom+1)) failures.push("vertical:"+ancestor.tagName);
    }
    return failures;
  }));
}
async function measure(page: Page) {
  return page.evaluate(() => {
    const boxes = (selector: string) => Array.from(document.querySelectorAll(selector)).map(el => el.getBoundingClientRect().toJSON());
    return {music:boxes('[data-score-scroll], [data-testid="cascade-canvas"]'),keys:boxes('[data-testid="virtual-keyboard-scroll"]'), controls:boxes('[aria-label="Controles de práctica"]'),pageWidth:document.documentElement.scrollWidth,viewport:{width:innerWidth,height:innerHeight}};
  });
}
for (const [width,height] of sizes) for (const theme of ["light","dark"] as const) {
 test(`readable music and reachable controls ${width}x${height} ${theme}`,async ({page},info) => {
  await page.setViewportSize({width,height}); await open(page,theme);
  const errors:string[]=[];page.on("pageerror", error => errors.push(error.message));
  const evidence=resolve("docs/practice-2026-evidence");mkdirSync(evidence,{recursive:true});
  const reports=[];
  for (const [view,label] of [["score","Partitura"],["classic","Clásica"],["perspective","Perspectiva"],["hands","Manos separadas"]] as const) {
    if(view === "score") await page.getByRole("button",{name:label,exact:true}).click();
    else {await showPracticeSettings(page,"Vista");await page.getByRole("button",{name:label,exact:true}).click();await closePracticeOptions(page);}
    if(view === "score") {
      await expect.poll(() => clippedMusic(page)).toEqual([]);
      const noteBoxes=await page.locator('[data-score-expected="true"]').evaluateAll(notes => notes.map(note=>note.getBoundingClientRect().y));
      expect(noteBoxes.length).toBeGreaterThanOrEqual(2);
      expect(Math.max(...noteBoxes)-Math.min(...noteBoxes)).toBeGreaterThan(50); // Real treble AND bass noteheads/stems.
    } else {
      await expect.poll(() => page.getByTestId("cascade-canvas").evaluateAll(nodes=>nodes.every(node=>(node as CascadeCanvasElement).cascadeMetrics?.bars.some(bar=>bar.status==="expected")))).toBe(true);
    }
    await page.waitForTimeout(100);
    const closed=await measure(page);
    expect(closed.pageWidth).toBeLessThanOrEqual(width);
    for (const box of [...closed.music,...closed.keys,...closed.controls]) {expect(box.y).toBeGreaterThanOrEqual(0);expect(box.bottom).toBeLessThanOrEqual(height+1);expect(box.width).toBeGreaterThan(0);}
    expect(Math.min(...closed.music.map(box=>box.height))).toBeGreaterThanOrEqual(height<450 ? 110 : 180);
    expect(Math.min(...closed.keys.map(box=>box.height))).toBeGreaterThanOrEqual(80);
    const capture=theme==="light" && [1304,1366,768,820,390].includes(width);
    if(capture) await page.screenshot({path:resolve(evidence,`after-${view}-${width}x${height}-closed.png`)});
    await showPracticeSettings(page,"Vista");
    const panel=page.getByRole("complementary",{name:"Ajustes de práctica"});await expect(panel).toBeVisible();
    const openBoxes=await measure(page);
    const overlay=width<1100 || height<480;
    if(!overlay) expect(closed.music.reduce((sum,box)=>sum+box.width,0)).toBeGreaterThan(openBoxes.music.reduce((sum,box)=>sum+box.width,0)+250);
    else await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","paused");
    await page.getByRole("button",{name:"Restablecer vista",exact:true}).scrollIntoViewIfNeeded();
    const resetBox=await page.getByRole("button",{name:"Restablecer vista",exact:true}).boundingBox();expect(resetBox!.y+resetBox!.height).toBeLessThanOrEqual(height+1);
    if(capture) await page.screenshot({path:resolve(evidence,`after-${view}-${width}x${height}-open.png`)});
    await closePracticeOptions(page);
    await page.getByRole("button",{name:"Concentración",exact:true}).click();
    const focus=await measure(page);
    const musicalTop=Math.min(...focus.music.map(box=>box.y));const musicalBottom=Math.max(...focus.keys.map(box=>box.bottom));
    expect((musicalBottom-musicalTop)/height).toBeGreaterThanOrEqual(height<450 ? .70 : .80);
    await expect(page.getByRole("button",{name:"Salir de concentración",exact:true})).toBeVisible();
    await page.getByRole("button",{name:"Salir de concentración",exact:true}).click();
    reports.push({view,closed,open:openBoxes,focus});
  }
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);expect(errors).toEqual([]);
  writeFileSync(resolve(evidence,`geometry-${width}x${height}-${theme}.json`),JSON.stringify({simulatedMidi:true,reports,errors},null,2));
  await info.attach("geometry",{body:JSON.stringify(reports),contentType:"application/json"});
 });
}

test("an imported hand correction keeps the source revision and MIDI connection", async ({page}) => {
  await page.setViewportSize({width:1366,height:768});
  await installCascadeMidi(page);await page.goto("/");
  await navigateArea(page,"Crear partitura");
  await page.getByLabel("Archivo de partitura").setInputFiles("public/scores/grand-staff.musicxml");
  await page.getByRole("button",{name:"Guardar y revisar partitura",exact:true}).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
  await page.getByRole("button",{name:"He revisado las notas",exact:true}).click();
  await showPracticeSettings(page,"Avanzado");
  await page.getByText("Corregir asignación de manos",{exact:true}).click();
  await page.getByRole("combobox",{name:/Mano de Do.*C5.*pentagrama 1/}).selectOption("left");
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","paused");
  await page.getByRole("button",{name:"Guardar asignación",exact:true}).click();
  await expect(page.getByText(/Pendiente de revisión:/)).toBeVisible();
  await closePracticeOptions(page);
  await page.getByRole("radio",{name:"Izquierda",exact:true}).check();
  await expect.poll(() => page.locator('[data-midi-note][data-expected="true"]').evaluateAll(keys=>keys.map(key=>Number(key.getAttribute("data-midi-note"))).sort((a,b)=>a-b))).toEqual([48,72]);
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);
  const stored=await page.evaluate(async () => {
    const request=indexedDB.open("piano-trainer");
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    try {return await new Promise<unknown[]>((resolve,reject)=>{const get=db.transaction("settings").objectStore("settings").getAll();get.onsuccess=()=>resolve(get.result.filter((item:{key:string})=>item.key.startsWith("learning.v1.imported.")));get.onerror=()=>reject(get.error);});} finally {db.close();}
  });
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({value:{versions:[{xml:expect.not.stringContaining("piano-trainer:hand:left"),progress:expect.arrayContaining([expect.objectContaining({hand:"both",scoreVersion:expect.any(String)})])}],xml:expect.stringContaining("piano-trainer:hand:left"),pendingReview:true}});
});


test("a long imported title leaves the music and keyboard reachable", async ({page}) => {
  const title = "Estudio personal para ambas manos: una melodía muy larga entre jardines, puentes y campanas al atardecer";
  const xml = readFileSync("public/scores/grand-staff.musicxml", "utf8").replace(/<work-title>[^<]*<\/work-title>/, `<work-title>${title}</work-title>`).replace(/<movement-title>[^<]*<\/movement-title>/, `<movement-title>${title}</movement-title>`);
  await installCascadeMidi(page); await page.goto("/");
  await navigateArea(page, "Crear partitura");
  await page.getByLabel("Archivo de partitura").setInputFiles({name:"titulo-largo.musicxml",mimeType:"application/xml",buffer:Buffer.from(xml)});
  await page.getByRole("button",{name:"Guardar y revisar partitura",exact:true}).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
  await page.getByRole("button",{name:"He revisado las notas",exact:true}).click();
  await expect(page.getByRole("heading",{name:title,exact:true})).toBeVisible();
  for (const [width,height] of [[1366,768],[390,844]] as const) {
    await page.setViewportSize({width,height});
    for (const view of ["Partitura","Cascada"]) {
      await page.getByRole("button",{name:view,exact:true}).click();
      const boxes=await measure(page);
      expect(boxes.pageWidth).toBeLessThanOrEqual(width);
      for (const box of [...boxes.keys,...boxes.music,...boxes.controls]) {
        expect(box.y).toBeGreaterThanOrEqual(0); expect(box.bottom).toBeLessThanOrEqual(height+1);
      }
      await expect(page.getByRole("button",{name:"Mostrar ajustes",exact:true})).toBeVisible();
    }
  }
});
