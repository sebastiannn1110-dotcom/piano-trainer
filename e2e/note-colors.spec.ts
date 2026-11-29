import {mkdirSync,writeFileSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {expect,test,type Page} from "@playwright/test";
import {bootCascade,emitCascadeMidi,cascadeMidiStatus,expectedCascadeNotes} from "./helpers/cascade-midi";
import {openTechnicalPractice,showPracticeSettings,closePracticeOptions,openPracticeOptions} from "./helpers/navigation";
import type {CascadeCanvasElement} from "../src/features/cascade/ui/cascade-view";
const evidence=resolve(process.env.PIANO_NOTE_COLOR_EVIDENCE_DIR ?? "docs/note-color-evidence");
test.describe.configure({timeout:90_000});
test.beforeEach(async({page})=>{page.setDefaultTimeout(12_000);});
async function open(page:Page,theme:"light"|"dark"="light",title="Ejercicio de prueba — Do Re Mi"){
 await bootCascade(page,theme);await openTechnicalPractice(page,title);
 await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
}
async function enable(page:Page){const button=page.getByRole("button",{name:"Colores por nota",exact:true});if(await button.getAttribute("aria-pressed")==="false")await button.click();}
async function resume(page:Page){const button=page.getByRole("button",{name:/^(Empezar|Reanudar)$/});if(await button.isVisible())await button.click();await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","running");}
async function view(page:Page,name:"Partitura"|"Clásica"|"Perspectiva"|"Manos separadas"){
 if(name==="Partitura"){await page.getByRole("button",{name,exact:true}).click();await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");}
 else{await showPracticeSettings(page,"Vista");await page.getByRole("button",{name,exact:true}).click();await closePracticeOptions(page);await expect.poll(()=>page.getByTestId("cascade-canvas").first().evaluate(canvas=>(canvas as CascadeCanvasElement).cascadeMetrics?.visibleBars??0)).toBeGreaterThan(0);}
}
async function colorSettings(page:Page){await showPracticeSettings(page,"Vista");}

test("palette stays opt-in, colors real heads, preserves session and survives reload with custom values",async({page})=>{
 await open(page);await expect(page.getByRole("button",{name:"Colores por nota",exact:true})).toHaveAttribute("aria-pressed","false");
 const before=await page.getByTestId("score-position").textContent();
 const initial=await page.getByTestId("score-renderer").locator("svg").first().elementHandle();
 await enable(page);
 await expect(page.locator('[data-score-domain-note][data-note-color-step="C"]').first()).toHaveAttribute("data-note-color","#3B82F6");
 await expect(page.locator('[data-score-domain-note][data-note-color-step="D"]').first()).toHaveAttribute("data-note-color","#22C55E");
 expect(await initial?.evaluate(node=>node.isConnected)).toBe(true);
 await expect(page.getByTestId("score-position")).toHaveText(before!);
 await colorSettings(page);
 await page.getByLabel("Color de Do",{exact:true}).evaluate((element)=>{const input=element as HTMLInputElement;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"#123456");input.dispatchEvent(new Event("input",{bubbles:true}));});
 await expect(page.getByLabel("Color de Do",{exact:true})).toHaveValue("#123456");
 await closePracticeOptions(page);
 await expect(page.locator('[data-midi-note="60"]').first()).toHaveAttribute("data-note-color","#123456");
 await page.reload();await openTechnicalPractice(page);await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
 await expect(page.getByRole("button",{name:"Colores por nota",exact:true})).toHaveAttribute("aria-pressed","true");
 await expect(page.locator('[data-midi-note="60"]').first()).toHaveAttribute("data-note-color","#123456");
 await colorSettings(page);await page.getByRole("button",{name:"Restaurar mi paleta",exact:true}).click();await closePracticeOptions(page);
 await expect(page.locator('[data-midi-note="60"]').first()).toHaveAttribute("data-note-color","#3B82F6");
 const expected=await expectedCascadeNotes(page);
 await colorSettings(page);await page.getByLabel("Nombres de notas",{exact:true}).selectOption("letters");await page.getByLabel("Zoom del pentagrama",{exact:true}).selectOption("140");await closePracticeOptions(page);
 await page.setViewportSize({width:1280,height:720});await page.getByRole("button",{name:"Activar modo oscuro",exact:true}).click();
 await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
 await expect(page.locator('[data-score-domain-note][data-note-color-step="C"]').first()).toHaveAttribute("data-note-color","#3B82F6");
 await expect(page.locator('[data-midi-note="60"]').first()).toHaveAttribute("data-note-color","#3B82F6");
 expect(await expectedCascadeNotes(page)).toEqual(expected);await expect(page.getByTestId("score-position")).toHaveText(before!);
 await page.getByRole("button",{name:"Colores por nota",exact:true}).click();
 await expect(page.locator('[data-midi-note="60"]').first()).toHaveAttribute("data-note-colors","false");
 expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

for(const theme of ["light","dark"] as const)test(`green Re wrong remains explicit after release; sustain and activity modes ${theme}`,async({page})=>{
 await page.setViewportSize({width:1366,height:768});await open(page,theme);await enable(page);await resume(page);
 const before=await page.getByTestId("score-position").textContent();
 await emitCascadeMidi(page,[[0x90,62,90],[0x80,62,0]]);
 const re=page.locator('[data-midi-note="62"]').first();
 await expect(re).toHaveAttribute("data-note-color","#22C55E");await expect(re).toHaveAttribute("data-pressed","false");await expect(re).toHaveAttribute("data-feedback","incorrect");
 expect(await re.textContent()).toContain("×");expect(await re.evaluate(el=>getComputedStyle(el).outlineColor)).toBe("rgb(207, 35, 59)");
 await expect(page.getByTestId("score-position")).toHaveText(before!);
 mkdirSync(evidence,{recursive:true});await page.screenshot({path:resolve(evidence,`green-re-error-${theme}.png`)});
 await emitCascadeMidi(page,[[0xb0,64,127],[0x90,60,90],[0x80,60,0]]);
 const key=page.locator('[data-midi-note="60"]').first();await expect(key).toHaveAttribute("data-pressed","false");await expect(key).toHaveAttribute("data-sustained","true");expect(await key.textContent()).toContain("S");
 await emitCascadeMidi(page,[[0xb0,64,0]]);await expect(key).toHaveAttribute("data-sustained","false");
 await colorSettings(page);await page.getByLabel("Modo de colores por nota",{exact:true}).selectOption("activity");await closePracticeOptions(page);
 await expect(key).toHaveAttribute("data-note-fill","false");await emitCascadeMidi(page,[[0x90,60,90]]);await expect(key).toHaveAttribute("data-note-fill","true");await expect(key).toHaveAttribute("data-note-color-active","true");
 await emitCascadeMidi(page,[[0x80,60,0]]);await expect(key).toHaveAttribute("data-note-color-active","false");await expect(key).toHaveAttribute("data-note-fill","false");
});

for(const [width,height,theme] of [[1366,768,"light"],[1280,720,"dark"],[820,1180,"light"],[390,844,"dark"]] as const)test(`real palette geometry across views and 180 ${width}x${height} ${theme}`,async({page})=>{
 await page.setViewportSize({width,height});await bootCascade(page,theme);
 await page.getByLabel("Buscar canción").fill("learning-09-nocturne");await page.locator('[data-song-id="learning-09-nocturne"]').getByRole("button",{name:"Practicar",exact:true}).click();
 await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");await enable(page);
 const reports=[];mkdirSync(evidence,{recursive:true});
 for(const name of ["Partitura","Clásica","Perspectiva","Manos separadas"] as const){
  await view(page,name);
  for(const rotated of [false,true]){
   if(rotated)await page.getByRole("button",{name:"Girar 180°",exact:true}).click();
   const measureGeometry=()=>page.evaluate(selectedView=>{
    const turned=document.documentElement.dataset.pianoRotation==="180";
    const music=Array.from(document.querySelectorAll('[data-score-scroll],[data-testid="cascade-canvas"]')).map(el=>el.getBoundingClientRect().toJSON());
    const keys=Array.from(document.querySelectorAll('[data-testid="virtual-keyboard-scroll"]')).map(el=>el.getBoundingClientRect().toJSON());
    const errors=Array.from(document.querySelectorAll('[data-cascade-hand]')).flatMap(panel=>{const canvas=panel.querySelector('canvas') as CascadeCanvasElement|null;const rect=canvas?.getBoundingClientRect();if(!canvas?.cascadeMetrics||!rect)return[];return canvas.cascadeMetrics.bars.map(bar=>{const key=panel.querySelector(`[data-midi-note="${bar.midiNumber}"]`)!.getBoundingClientRect();return Math.abs(key.left+key.width/2-(turned?rect.right-bar.centerX:rect.left+bar.centerX));});});
    const bars=Array.from(document.querySelectorAll('canvas[data-testid="cascade-canvas"]')).flatMap(el=>(el as CascadeCanvasElement).cascadeMetrics?.bars.map(bar=>({note:bar.midiNumber,color:bar.noteColor}))??[]);
    const canvases=Array.from(document.querySelectorAll('canvas[data-testid="cascade-canvas"]')) as CascadeCanvasElement[];
    const currentDrawing=selectedView==="Partitura" || canvases.length>0 && canvases.every(canvas=>canvas.cascadeMetrics && canvas.cascadeMetrics.visibleBars>0 && canvas.cascadeMetrics.variant===(selectedView==="Perspectiva"?"perspective":"classic"));
    return{music,keys,bars,currentDrawing,alignment:Math.max(0,...errors),pageWidth:document.documentElement.scrollWidth};
   },name);
   let geometry=await measureGeometry();
   const observedAlignment=[geometry.alignment];
   // Closing settings changes the viewport before ResizeObserver and the next
   // canvas frame run. Wait for the real drawing to match the current keys;
   // existing bars alone may still describe the preceding, narrower layout.
   if(name!=="Partitura")await expect.poll(async()=>{
    geometry=await measureGeometry();observedAlignment.push(geometry.alignment);
    return geometry.currentDrawing?geometry.alignment:Number.POSITIVE_INFINITY;
   },{timeout:5_000,intervals:[16,32,64,100]}).toBeLessThan(1);
   for(const box of [...geometry.music,...geometry.keys]){expect(box.left).toBeGreaterThanOrEqual(-1);expect(box.right).toBeLessThanOrEqual(width+1);expect(box.top).toBeGreaterThanOrEqual(-1);expect(box.bottom).toBeLessThanOrEqual(height+1);}
   for(const a of geometry.music)for(const b of geometry.keys)expect(Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)).toBeLessThanOrEqual(1);
   expect(geometry.alignment).toBeLessThan(1);expect(geometry.pageWidth).toBeLessThanOrEqual(width);
   if(name!=="Partitura")for(const bar of geometry.bars){const colors:Record<number,string>={0:"#3B82F6",2:"#22C55E",4:"#D946EF",5:"#D7F02A",7:"#F97316",9:"#F9A8D4",11:"#FDE68A"};expect(bar.color).toBe(colors[bar.note%12]);}
   reports.push({name,rotated,...geometry,observedAlignment});
   if((name==="Partitura" || name==="Clásica")&&(width===1366||width===1280)||name==="Manos separadas"&&width===390&&rotated)await page.screenshot({path:resolve(evidence,`${name}-${width}-${theme}-${rotated?180:0}.png`),animations:"disabled"});
  }
  await page.getByRole("button",{name:"Volver a posición normal",exact:true}).click();
 }
 writeFileSync(resolve(evidence,`geometry-${width}-${theme}.json`),JSON.stringify({simulatedMidi:true,reports},null,2));
});

test("written accidentals keep C sharp and D flat distinct on OSMD and the same physical key",async({page})=>{
 await open(page);await enable(page);await openPracticeOptions(page,true);await page.getByLabel("Archivo de partitura").setInputFiles({name:"accidentals.musicxml",mimeType:"application/xml",buffer:readFileSync("public/scores/accidentals.musicxml")});await closePracticeOptions(page);
 await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
 const heads=await page.locator('[data-score-domain-note]').evaluateAll(nodes=>nodes.map(el=>({step:el.getAttribute('data-note-color-step'),color:el.getAttribute('data-note-color')})));
 expect(heads.some(h=>h.step==="C"&&h.color==="#3B82F6")).toBe(true);expect(heads.some(h=>h.step==="D"&&h.color==="#22C55E")).toBe(true);
 const key=page.locator('[data-midi-note="61"]').first();
 await expect(key).toHaveAttribute("data-note-color","#3B82F6");
 await resume(page);await emitCascadeMidi(page,[[0x90,61,90],[0x80,61,0]]);
 await expect(key).toHaveAttribute("data-note-color","#22C55E");

});


test("changing the palette during a partial chord preserves the target and accepted attacks",async({page})=>{
 await open(page,"light","Ejercicio de prueba — Do Mi Sol");await resume(page);
 const before=await page.getByTestId("score-position").textContent();
 const notes=await expectedCascadeNotes(page);expect(notes).toEqual([60,64,67]);
 await emitCascadeMidi(page,[[0x90,60,90]]);await expect(page.locator('[data-midi-note="60"]').first()).toHaveAttribute("data-feedback","correct");
 await enable(page);
 await expect(page.getByTestId("score-position")).toHaveText(before!);
 await expect(page.locator('[data-midi-note="60"]').first()).toHaveAttribute("data-feedback","correct");
 await emitCascadeMidi(page,[[0x90,64,90],[0x90,67,90],[0x80,60,0],[0x80,64,0],[0x80,67,0]]);
 await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","completed");
 await expect(page.getByTestId("practice-correct-attempts")).toHaveText("3");
 expect((await cascadeMidiStatus(page)).listeners).toBe(1);
});

test("fast held attacks remain attached to their written occurrences before the next frame",async({page})=>{
 await open(page);await enable(page);await resume(page);
 await emitCascadeMidi(page,[[0x90,60,90],[0x90,62,90]]);
 await expect(page.locator('[data-score-domain-note][data-note-color-step="C"][data-note-color-active="true"]')).toHaveCount(1);
 await expect(page.locator('[data-score-domain-note][data-note-color-step="D"][data-note-color-active="true"]')).toHaveCount(1);
 await view(page,"Clásica");
 await expect.poll(()=>page.getByTestId("cascade-canvas").evaluate(canvas=>(canvas as CascadeCanvasElement).cascadeMetrics?.bars.filter(bar=>bar.midiNumber===62&&bar.active).length??0)).toBe(1);
 await expect.poll(()=>page.getByTestId("cascade-canvas").evaluate(canvas=>(canvas as CascadeCanvasElement).cascadeMetrics?.bars.filter(bar=>bar.status==="upcoming"&&bar.active).length??0)).toBe(0);
 await view(page,"Partitura");
 await expect(page.locator('[data-score-domain-note][data-note-color-step="C"][data-note-color-active="true"]')).toHaveCount(1);
 await emitCascadeMidi(page,[[0x80,60,0],[0x80,62,0]]);
 await expect(page.locator('[data-score-domain-note][data-note-color-active="true"]')).toHaveCount(0);
});
