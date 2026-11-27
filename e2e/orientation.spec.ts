import {tmpdir} from "node:os";
import {writeLiveAudioFixture} from "./helpers/live-audio";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";
import type { CascadeCanvasElement } from "../src/features/cascade/ui/cascade-view";
import { cascadeMidiStatus, emitCascadeMidi, expectedCascadeNotes, installCascadeMidi } from "./helpers/cascade-midi";
import { closePracticeOptions, showPracticeSettings } from "./helpers/navigation";

test.describe.configure({timeout:120_000});
const evidence=resolve("docs/orientation-evidence");
async function open(page:Page,theme:"light"|"dark"="light") {
 await installCascadeMidi(page,theme);await page.goto("/");
 await page.getByLabel("Buscar canción").fill("learning-09-nocturne");
 await page.locator('[data-song-id="learning-09-nocturne"]').getByRole("button",{name:"Practicar",exact:true}).click();
 await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
 await expect.poll(async()=>(await cascadeMidiStatus(page)).listeners).toBe(1);
}
async function rotate(page:Page,on:boolean) {
 const button=page.getByRole("button",{name:on?"Girar 180°":"Volver a posición normal",exact:true});
 await button.click();
 await expect(page.locator("html")).toHaveAttribute("data-piano-rotation",on?"180":"0");
 await expect(page.getByRole("button",{name:on?"Volver a posición normal":"Girar 180°",exact:true})).toBeVisible();
}
async function variant(page:Page,name:"Partitura"|"Clásica"|"Perspectiva"|"Manos separadas") {
 if(name==="Partitura")await page.getByRole("button",{name,exact:true}).click();
 else {await showPracticeSettings(page,"Vista");await page.getByRole("button",{name,exact:true}).click();await closePracticeOptions(page);}
}
async function measure(page:Page) {
 return page.evaluate(()=>{
  const turned=document.documentElement.dataset.pianoRotation==="180";
  const boxes=(selector:string)=>Array.from(document.querySelectorAll(selector)).map(el=>el.getBoundingClientRect().toJSON());
  const errors=Array.from(document.querySelectorAll('[data-cascade-hand]')).flatMap(panel=>{
   const canvas=panel.querySelector('canvas') as CascadeCanvasElement|null;
   const frame=canvas?.cascadeMetrics;if(!canvas||!frame)return [];
   const bounds=canvas.getBoundingClientRect();
   return frame.bars.map(bar=>{
    const key=panel.querySelector(`[data-midi-note="${bar.midiNumber}"]`)!.getBoundingClientRect();
    return Math.abs(key.left+key.width/2-(turned?bounds.right-bar.centerX:bounds.left+bar.centerX));
   });
  });
  return {rotation:turned?180:0,music:boxes('[data-score-scroll],canvas[data-testid="cascade-canvas"]'),keys:boxes('[data-testid="virtual-keyboard-scroll"]'),controls:boxes('[aria-label="Controles de práctica"]'),alignmentError:Math.max(0,...errors),bars:errors.length,pageWidth:document.documentElement.scrollWidth};
 });
}
for(const [width,height] of [[1366,768],[1280,720],[820,1180],[390,844]] as const)for(const theme of ["light","dark"] as const){
 test(`orientation real layout ${width}x${height} ${theme}`,async({page},info)=>{
  await page.setViewportSize({width,height});await open(page,theme);
  const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
  const reports=[];mkdirSync(evidence,{recursive:true});
  for(const name of ["Partitura","Clásica","Perspectiva","Manos separadas"] as const){
   await variant(page,name);
   for(const rotation of [0,180] as const){
    if(rotation===180)await rotate(page,true);
    if(name!=="Partitura")await expect.poll(async()=>{const m=await measure(page);return m.bars>0&&m.alignmentError<1;}).toBe(true);
    const measured=await measure(page);
    for(const box of [...measured.music,...measured.keys,...measured.controls]){expect(box.top).toBeGreaterThanOrEqual(-1);expect(box.bottom).toBeLessThanOrEqual(height+1);expect(box.left).toBeGreaterThanOrEqual(-1);expect(box.right).toBeLessThanOrEqual(width+1);}
    for(const music of measured.music)for(const keys of measured.keys)expect(Math.min(music.bottom,keys.bottom)-Math.max(music.top,keys.top)).toBeLessThanOrEqual(1);
    expect(measured.pageWidth).toBeLessThanOrEqual(width);
    reports.push({name,...measured});
    if(theme==="light"||width===1280)await page.screenshot({path:resolve(evidence,`${name}-${width}x${height}-${theme}-${rotation}.png`),animations:"disabled"});
   }
   await rotate(page,false);
  }
  expect(errors).toEqual([]);expect((await cascadeMidiStatus(page)).listeners).toBe(1);
  writeFileSync(resolve(evidence,`geometry-${width}x${height}-${theme}.json`),JSON.stringify({simulatedMidi:true,reports},null,2));
  await info.attach("geometry",{body:JSON.stringify(reports),contentType:"application/json"});
 });
}

test("rotation retains a partial chord, one MIDI listener and result through every view",async({page})=>{
 await page.setViewportSize({width:1366,height:768});await open(page);
 if(await page.getByRole("button",{name:"Activar evaluación",exact:true}).isVisible())await page.getByRole("button",{name:"Activar evaluación",exact:true}).click();
 const before=await expectedCascadeNotes(page);expect(before.length).toBeGreaterThan(1);
 const position=await page.getByTestId("score-position").textContent();
 await emitCascadeMidi(page,[[0x90,before[0]!,80]]);
 await page.getByRole("button",{name:"Pausar evaluación",exact:true}).click();
 for(const view of ["Partitura","Clásica","Perspectiva","Manos separadas"] as const){
  await variant(page,view);await rotate(page,true);
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  await expect(page.locator(`[data-midi-note="${before[0]}"]`).first()).toHaveAttribute("data-feedback","correct");
  expect(await expectedCascadeNotes(page)).toEqual(before);
  expect((await cascadeMidiStatus(page)).listeners).toBe(1);await rotate(page,false);
 }
 await page.getByRole("button",{name:"Activar evaluación",exact:true}).click();
 await emitCascadeMidi(page,before.slice(1).map(note=>[0x90,note,80]));
 await expect(page.getByTestId("score-position")).not.toHaveText(position!);
 await page.getByRole("button",{name:"Pausar evaluación",exact:true}).click();
 await rotate(page,true);await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","paused");
 await page.reload();await expect(page.locator("html")).toHaveAttribute("data-piano-rotation","180");
 expect(await page.evaluate(()=>localStorage.getItem("piano-trainer.rotation.v1"))).toBe("180");
});

test("rotated score follows real progress, supports manual pan, divider and fullscreen",async({page})=>{
 await page.setViewportSize({width:1366,height:768});await open(page);await rotate(page,true);
 if(await page.getByRole("button",{name:"Activar evaluación",exact:true}).isVisible())await page.getByRole("button",{name:"Activar evaluación",exact:true}).click();
 for(let i=0;i<28;i++){
  const notes=await expectedCascadeNotes(page),position=await page.getByTestId("score-position").textContent();
  await emitCascadeMidi(page,notes.flatMap(note=>[[0x80,note,0],[0x90,note,90]]));
  await expect(page.getByTestId("score-position")).not.toHaveText(position!);
 }
 const scroller=page.locator('[data-score-scroll]');
 await expect.poll(()=>scroller.evaluate(el=>el.scrollLeft)).toBeGreaterThan(300);
 const advancedPosition=await page.getByTestId("score-position").textContent();
 await showPracticeSettings(page,"Vista");await page.getByLabel("Zoom del pentagrama",{exact:true}).selectOption("120");await closePracticeOptions(page);
 await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
 await page.setViewportSize({width:1280,height:720});await expect(page.getByTestId("score-position")).toHaveText(advancedPosition!);
 const keyboardBefore=await page.getByTestId("virtual-keyboard-scroll").boundingBox();
 const music=await scroller.boundingBox();
 await page.mouse.move(music!.x+music!.width*.5,music!.y+music!.height*.6);await page.mouse.down();await page.mouse.move(music!.x+music!.width*.5+120,music!.y+music!.height*.6,{steps:6});await page.mouse.up();
 await expect(page.getByRole("button",{name:"Seguir práctica",exact:true})).toBeVisible();
 const explored=await scroller.evaluate(el=>el.scrollLeft);
 await rotate(page,false);await rotate(page,true);
 expect(await scroller.evaluate(el=>el.scrollLeft)).toBe(explored);
 await page.getByRole("button",{name:"Seguir práctica",exact:true}).click();
 await expect.poll(async()=>scroller.evaluate(el=>{
  const cursor=el.querySelector('[data-practice-cursor]')?.getBoundingClientRect(),box=el.getBoundingClientRect();
  return !!cursor&&cursor.left>=box.left&&cursor.right<=box.right;
 })).toBe(true);
 expect(await page.getByTestId("virtual-keyboard-scroll").boundingBox()).toEqual(keyboardBefore);
 const divider=page.getByRole("separator",{name:"Altura del teclado"});
 const value=Number(await divider.getAttribute("aria-valuenow")),box=await divider.boundingBox();
 await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.down();await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2+20,{steps:5});await page.mouse.up();
 await expect(divider).toHaveAttribute("aria-valuenow",String(value+20));
 await divider.focus();await page.keyboard.press("ArrowDown");await expect(divider).toHaveAttribute("aria-valuenow",String(value+10));
 await page.getByRole("button",{name:"Concentración",exact:true}).click();await rotate(page,false);await rotate(page,true);
 await page.getByRole("button",{name:"Salir de concentración",exact:true}).click();
 await showPracticeSettings(page,"Vista");await page.getByRole("complementary",{name:"Ajustes de práctica"}).getByRole("button",{name:"Pantalla completa",exact:true}).click();await closePracticeOptions(page);
 await expect.poll(()=>page.evaluate(()=>Boolean(document.fullscreenElement))).toBe(true);
 await rotate(page,false);await rotate(page,true);await page.evaluate(()=>document.exitFullscreen());
 expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("rotation keeps long library pages and native fields reachable with persisted preference",async({page})=>{
 await installCascadeMidi(page);await page.goto("/");
 await rotate(page,true);
 const scroller=page.locator('[data-orientation-scroll]');
 const before=await scroller.evaluate(el=>el.scrollTop);
 await page.mouse.move(600,350);await page.mouse.wheel(0,600);
 await expect.poll(()=>scroller.evaluate(el=>el.scrollTop)).toBeGreaterThan(before);
 await page.getByRole("button",{name:"Siguiente",exact:true}).click();
 await page.getByLabel("Buscar canción").fill("Estrellita");await expect(page.getByLabel("Buscar canción")).toHaveValue("Estrellita");
 await page.reload();await expect(page.locator("html")).toHaveAttribute("data-piano-rotation","180");
 await rotate(page,false);await expect(page.locator("html")).toHaveAttribute("data-piano-rotation","0");
});

test("mobile native touch and access inputs remain usable in the rotated shell",async({browser,baseURL})=>{
 const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const page=await context.newPage();
 try {
  await page.goto(`${baseURL}/`);
  await rotate(page,true);
  const scroller=page.locator('[data-orientation-scroll]');
  const cdp=await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:190,y:300}]});
  for(let y=320;y<=620;y+=20)await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:190,y}]});
  await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await expect.poll(()=>scroller.evaluate(el=>el.scrollTop)).toBeGreaterThan(80);
  await page.goto(`${baseURL}/access`);
  await expect(page.locator("html")).toHaveAttribute("data-piano-rotation","180");
  await page.getByLabel("Contraseña").fill("synthetic-local-test");
  await expect(page.getByLabel("Contraseña")).toHaveValue("synthetic-local-test");
  const field=await page.getByLabel("Contraseña").boundingBox();
  expect(field!.x).toBeGreaterThanOrEqual(0);expect(field!.y).toBeGreaterThanOrEqual(0);
  expect(field!.y+field!.height).toBeLessThan(844);
  await page.keyboard.press("Tab");await expect(page.getByRole("button",{name:"Entrar",exact:true})).toBeFocused();
  await rotate(page,false);await expect(page.getByLabel("Contraseña")).toHaveValue("synthetic-local-test");
 }finally{await context.close();}
});


for(const theme of ["light","dark"] as const)test(`rotated microphone controls retain room for all music views ${theme}`,async({baseURL},info)=>{
 const dir=mkdtempSync(join(tmpdir(),"piano-orientation-audio-")),file=join(dir,"synthetic-silence.wav");
 writeLiveAudioFixture(file,[],120);
 const browser=await chromium.launch({args:["--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream",`--use-file-for-fake-audio-capture=${file}%noloop`]});
 try {
  const context=await browser.newContext({viewport:{width:1366,height:768},...(baseURL?{baseURL}:{})}),page=await context.newPage();
  await open(page,theme);await page.getByLabel("Entrada musical",{exact:true}).selectOption("microphone");
  const reports=[];
  for(const [width,height] of [[1366,768],[1280,720],[820,1180],[390,844]] as const){
   await page.setViewportSize({width,height});
   for(const rotation of [0,180]){
    if(rotation===180)await rotate(page,true);
    const m=await measure(page);for(const box of [...m.music,...m.keys,...m.controls])expect(box.bottom).toBeLessThanOrEqual(height+1);
    reports.push({active:false,width,height,...m});
   }
   await rotate(page,false);
  }
  await page.getByRole("button",{name:"Activar micrófono",exact:true}).click();
  await expect(page.getByRole("button",{name:"■ Detener micrófono",exact:true})).toHaveAttribute("data-capture-active","true");
  for(const [width,height] of [[1366,768],[1280,720],[820,1180],[390,844]] as const){
   await page.setViewportSize({width,height});
   for(const name of ["Partitura","Clásica","Perspectiva","Manos separadas"] as const){
    await variant(page,name);
    for(const rotation of [0,180]){
     if(rotation===180)await rotate(page,true);
     if(name!=="Partitura")await expect.poll(async()=>{const m=await measure(page);return m.bars>0&&m.alignmentError<1;}).toBe(true);
     const m=await measure(page);
     for(const box of [...m.music,...m.keys,...m.controls]){expect(box.top).toBeGreaterThanOrEqual(-1);expect(box.bottom).toBeLessThanOrEqual(height+1);}
     for(const music of m.music)for(const key of m.keys)expect(Math.min(music.bottom,key.bottom)-Math.max(music.top,key.top)).toBeLessThanOrEqual(1);
     try {
      await expect(page.getByRole("button",{name:"■ Detener micrófono",exact:true}),JSON.stringify({name,rotation,width,status:await page.locator("[data-microphone-status]").textContent(),source:await page.getByLabel("Entrada musical",{exact:true}).inputValue()})).toHaveAttribute("data-capture-active","true");
     } catch (error) {
      await info.attach("capture-failure-state",{body:JSON.stringify({name,rotation,width,status:await page.locator("[data-microphone-status]").textContent(),source:await page.getByLabel("Entrada musical",{exact:true}).inputValue()}),contentType:"application/json"});
      throw error;
     }
     reports.push({active:true,width,height,name,...m});
     if(width===1280||width===390){mkdirSync(evidence,{recursive:true});await page.screenshot({path:resolve(evidence,`microphone-${name}-${width}x${height}-${theme}-${rotation}.png`),animations:"disabled"});}
    }
    await rotate(page,false);
   }
  }
  await info.attach("microphone-geometry",{body:JSON.stringify(reports),contentType:"application/json"});
  writeFileSync(resolve(evidence,`geometry-microphone-${theme}.json`),JSON.stringify({audio:"Synthetic silence supplied through Chromium real capture",reports},null,2));
 }finally{await browser.close();rmSync(dir,{recursive:true,force:true});}
});


test("cascade pan stays aligned with the real keyboard after rotating and resizing",async({page})=>{
 await page.setViewportSize({width:1366,height:768});await open(page);await variant(page,"Clásica");await rotate(page,true);
 const keyboard=page.getByTestId("virtual-keyboard-scroll"),canvas=page.getByTestId("cascade-canvas");
 const before=await keyboard.evaluate(el=>el.scrollLeft),box=await canvas.boundingBox();
 await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.down();await page.mouse.move(box!.x+box!.width/2+90,box!.y+box!.height/2,{steps:6});await page.mouse.up();
 await expect.poll(()=>keyboard.evaluate(el=>el.scrollLeft)).toBeGreaterThan(before+70);
 await expect.poll(async()=>{const m=await measure(page);return m.bars>0&&m.alignmentError<1;}).toBe(true);
 const panned=await keyboard.evaluate(el=>el.scrollLeft);await page.mouse.wheel(-50,0);
 await expect.poll(()=>keyboard.evaluate(el=>el.scrollLeft)).toBeLessThan(panned-30);
 await page.setViewportSize({width:1280,height:720});
 await expect.poll(async()=>{const m=await measure(page);return m.bars>0&&m.alignmentError<1;}).toBe(true);
 await rotate(page,false);await expect.poll(async()=>{const m=await measure(page);return m.bars>0&&m.alignmentError<1;}).toBe(true);
});

test("rotated native sliders, hand choice and fragment selects keep their logical meaning",async({page})=>{
 await page.setViewportSize({width:1366,height:768});await open(page);await rotate(page,true);
 await showPracticeSettings(page,"Teclado");
 const slider=page.getByRole("slider",{name:"Tamaño del teclado",exact:true}),bounds=await slider.boundingBox();
 await page.mouse.click(bounds!.x+bounds!.width*.25,bounds!.y+bounds!.height/2);
 expect(Number(await slider.inputValue())).toBeGreaterThanOrEqual(1.25);
 await page.getByLabel("Rango visible del teclado",{exact:true}).selectOption("full");
 expect(await page.locator('[data-midi-note]').count()).toBe(88);
 await showPracticeSettings(page,"Práctica");
 await page.getByLabel("Inicio del fragmento",{exact:true}).selectOption("2");
 const selectedMeasure=await page.getByLabel("Inicio del fragmento",{exact:true}).locator("option:checked").textContent();
 await page.getByLabel("Final del fragmento",{exact:true}).selectOption("3");
 await closePracticeOptions(page);
 await expect(page.getByTestId("score-position")).toContainText(`Compás ${selectedMeasure}`);
 await page.getByRole("radio",{name:"Derecha",exact:true}).check();
 await expect(page.getByRole("radio",{name:"Derecha",exact:true})).toBeChecked();
 const notes=await expectedCascadeNotes(page),position=await page.getByTestId("score-position").textContent();
 await rotate(page,false);expect(await expectedCascadeNotes(page)).toEqual(notes);await expect(page.getByTestId("score-position")).toHaveText(position!);
 await showPracticeSettings(page,"Teclado");const normal=await slider.boundingBox();
 await page.mouse.click(normal!.x+normal!.width*.25,normal!.y+normal!.height/2);
 expect(Number(await slider.inputValue())).toBeLessThanOrEqual(1);
 expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});
