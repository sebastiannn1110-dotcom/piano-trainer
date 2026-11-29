import {mkdirSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {expect,test,type Page} from "@playwright/test";
import {bootCascade,emitCascadeMidi,expectedCascadeNotes,cascadeMidiStatus} from "./helpers/cascade-midi";
import {openTechnicalPractice,showPracticeSettings,closePracticeOptions} from "./helpers/navigation";
import {feedbackLimitations} from "../src/features/feedback/domain/feedback-validation";
import type {FeedbackRequest,FeedbackResult} from "../src/features/feedback/domain/feedback-contract";
const output=resolve("docs/feedback-evidence");
test.describe.configure({timeout:90_000});
function fakeResult(request:FeedbackRequest):FeedbackResult {
 const snapshot=request.snapshot,evidence=snapshot.attempts.flatMap(item=>item.evidence),first=evidence[0]!,correct=evidence.find(item=>item.kind==="completed"),difficulty=evidence.find(item=>item.kind==="incorrect")??first;
 return {schemaVersion:1,requestId:request.requestId,snapshotId:snapshot.id,fingerprint:snapshot.fingerprint,model:"respuesta-simulada-sin-API",createdAt:Date.now(),attempts:snapshot.attempts.map(item=>({id:item.id,revision:item.revision,scoreVersion:item.scoreVersion})),report:{summary:{type:"observation",text:"El registro contiene ataques evaluados.",dimension:"notes",evidenceIds:[first.id]},strengths:correct?[{type:"observation",text:"Completaste objetivos de notas.",dimension:"notes",evidenceIds:[correct.id]}]:[],priorities:[{type:"suggestion",text:"Repite el fragmento con calma antes de continuar.",dimension:"notes",evidenceIds:[difficulty.id]}],exercise:{text:"Localiza las notas esperadas y repite el fragmento despacio.",minutes:3,evidenceIds:[difficulty.id]},comparison:null,limitations:feedbackLimitations(snapshot),practiceEvidenceIds:difficulty.measure===null?[]:[difficulty.id]}};
}
async function installFeedback(page:Page,{configured=true,delay=false,failure=false}:{configured?:boolean;delay?:boolean;failure?:boolean}={}){
 const requests:FeedbackRequest[]=[];let release:()=>void=()=>{};const gate=new Promise<void>(resolve=>{release=resolve;});let external=0;
 await page.route("https://api.openai.com/**",async route=>{external++;await route.abort();});
 await page.route("**/api/feedback",async route=>{
  if(route.request().method()==="GET"){await route.fulfill({json:{configured,model:"respuesta-simulada-sin-API",limits:{inputBytes:65536,outputTokens:2000,timeoutMs:30000,requestsPerMinute:3,requestsPerHour:10,concurrency:1}}});return;}
  const request=route.request().postDataJSON() as FeedbackRequest;requests.push(request);if(delay)await gate;
  await route.fulfill(failure?{status:429,json:{code:"QUOTA",message:"synthetic provider detail not for display"}}:{json:fakeResult(request)});
 });
 return{requests,release,external:()=>external};
}
async function open(page:Page,title="Ejercicio de prueba — Do Re Mi",theme:"light"|"dark"="light"){
 await bootCascade(page,theme);await openTechnicalPractice(page,title);await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
 const start=page.getByRole("button",{name:"Empezar",exact:true});if(await start.isVisible())await start.click();await expect(page.getByTestId("attempt-state")).toHaveAttribute("data-phase","running");
}
async function panel(page:Page){const chat=page.getByRole("button",{name:/^Profesor de piano/});if(await chat.isVisible())await chat.click();else await page.getByRole("button",{name:"Historial y feedback",exact:true}).click();await expect(page.getByRole("dialog",{name:"Tu profesor de piano"})).toBeVisible();}
async function close(page:Page){await page.getByRole("button",{name:"Cerrar historial y feedback",exact:true}).click();}
async function attack(page:Page,notes:number[]){await emitCascadeMidi(page,[...notes.map(note=>[0x90,note,100]),...notes.map(note=>[0x80,note,0])]);}

test("no automatic AI: completion, colors, rotation, reload, history; explicit click is deduplicated and saved",async({page})=>{
 const api=await installFeedback(page,{delay:true});await open(page);await panel(page);
 await expect(page.getByRole("button",{name:"Enviar al profesor IA",exact:true})).toBeDisabled();await close(page);
 await attack(page,[62]);
 for(let index=0;index<30;index++){
  if(await page.getByTestId("practice-status").getAttribute("data-practice-state")==="completed")break;
  const before=await page.getByTestId("score-position").textContent();await attack(page,await expectedCascadeNotes(page));
  await expect(async()=>{const completed=await page.getByTestId("practice-status").getAttribute("data-practice-state")==="completed";expect(completed||await page.getByTestId("score-position").textContent()!==before).toBe(true);}).toPass({timeout:6000});
 }
 await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","completed");
 await page.getByRole("button",{name:"Colores por nota",exact:true}).click();await page.getByRole("button",{name:"Girar 180°",exact:true}).click();await page.getByRole("button",{name:"Volver a posición normal",exact:true}).click();
 await panel(page);await expect(page.getByLabel("Resumen local seleccionado")).toContainText("Completado");expect(api.requests).toHaveLength(0);await close(page);await page.reload();
 await panel(page);await expect(page.getByLabel("Resumen local seleccionado")).toContainText("Ejercicio de prueba — Do Re Mi");expect(api.requests).toHaveLength(0);
 const ask=page.getByRole("button",{name:"Enviar al profesor IA",exact:true});await expect(ask).toBeEnabled();await ask.evaluate(button=>{(button as HTMLButtonElement).click();(button as HTMLButtonElement).click();});
 await expect.poll(()=>api.requests.length).toBe(1);await expect(ask).toBeDisabled();api.release();await expect(page.getByTestId("saved-ai-feedback")).toBeVisible();
 const request=api.requests[0]!;expect(request.snapshot.attempts).toHaveLength(1);expect(request.snapshot.attempts[0]!.metrics.errorAttacks).toBe(1);expect(request.snapshot.attempts[0]!.metrics.rhythmScore).toBeNull();expect(JSON.stringify(request)).not.toContain("<score-partwise");expect(JSON.stringify(request)).not.toContain("events\":");
 await close(page);await page.reload();await panel(page);await page.getByRole("button",{name:"Ver feedback",exact:true}).first().click();await expect(page.getByTestId("saved-ai-feedback")).toBeVisible();expect(api.requests).toHaveLength(1);
 await page.getByRole("button",{name:"Generar otro feedback",exact:true}).click();await expect.poll(()=>api.requests.length).toBe(2);await expect(page.getByRole("status").filter({hasText:"Analizando tu interpretación"})).toHaveCount(0);
 expect(api.requests[1]!.requestId).not.toBe(api.requests[0]!.requestId);expect(api.external()).toBe(0);
 mkdirSync(output,{recursive:true});writeFileSync(resolve(output,"explicit-requests.json"),JSON.stringify({provider:"mock-only",automaticPosts:0,explicitPosts:api.requests.length,externalRequests:api.external(),attempts:request.snapshot.attempts.map(a=>({id:a.id,revision:a.revision,metrics:a.metrics}))},null,2));
});

test("a late response stays with its original attempt after changing song, and the real route accepts its contract without a key",async({page,request})=>{
 const api=await installFeedback(page,{delay:true});await open(page);await attack(page,[60]);await panel(page);await expect(page.getByRole("button",{name:"Enviar al profesor IA",exact:true})).toBeEnabled();await page.getByRole("button",{name:"Enviar al profesor IA",exact:true}).click();await expect.poll(()=>api.requests.length).toBe(1);const original=api.requests[0]!;
 const real=await request.post("/api/feedback",{headers:{"Content-Type":"application/json","X-Piano-Feedback":"1"},data:original});expect(real.status()).toBe(503);expect((await real.json()).code).toBe("NOT_CONFIGURED");
 await close(page);await page.getByRole("button",{name:"Volver a Biblioteca",exact:true}).click();await openTechnicalPractice(page,"Ejercicio de prueba — Do Mi Sol");const before=await page.getByTestId("score-position").textContent();api.release();await page.waitForTimeout(100);await expect(page.getByTestId("score-position")).toHaveText(before!);
 await panel(page);const originalRow=page.locator(`[data-attempt-id="${original.snapshot.attempts[0]!.id}"] input`);await originalRow.check();await page.getByRole("button",{name:"Ver feedback",exact:true}).first().click();await expect(page.getByTestId("saved-ai-feedback")).toContainText(original.snapshot.attempts[0]!.title);expect(api.requests).toHaveLength(1);
 await expect(page.getByRole("heading",{level:1})).toHaveText("Ejercicio de prueba — Do Mi Sol");
 await page.getByRole("button",{name:"Practicar este fragmento · compás 1",exact:true}).click();
 await expect(page.getByRole("dialog")).toHaveCount(0);await expect(page.getByRole("heading",{level:1})).toHaveText(original.snapshot.attempts[0]!.title);await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","paused");expect(api.requests).toHaveLength(1);
});

test("opening history and toggling colors preserves an in-progress chord and MIDI listener",async({page})=>{
 const api=await installFeedback(page);await open(page,"Ejercicio de prueba — Do Mi Sol");const before=await page.getByTestId("score-position").textContent();await attack(page,[60]);
 await page.getByRole("button",{name:/^Profesor de piano/}).click();await page.getByRole("button",{name:"Cerrar historial y feedback",exact:true}).click();
 await expect(page.getByTestId("score-position")).toHaveText(before!);await expect(page.locator('[data-midi-note="60"]').first()).toHaveAttribute("data-feedback","correct");
 await attack(page,[64,67]);await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","completed");await expect(page.getByTestId("practice-correct-attempts")).toHaveText("3");expect((await cascadeMidiStatus(page)).listeners).toBe(1);expect(api.requests).toHaveLength(0);
});

test("a failed response after closing stays visible and retries only by another click",async({page})=>{
 const api=await installFeedback(page,{delay:true,failure:true});await open(page);await attack(page,[60]);await panel(page);
 await page.getByRole("button",{name:"Enviar al profesor IA",exact:true}).click();await expect.poll(()=>api.requests.length).toBe(1);await close(page);api.release();await panel(page);
 await expect(page.getByRole("alert").filter({hasText:"No hay cuota disponible"})).toBeVisible();expect(api.requests).toHaveLength(1);await expect(page.getByRole("dialog")).not.toContainText("synthetic provider detail");
 await page.getByRole("button",{name:"Enviar al profesor IA",exact:true}).click();await expect.poll(()=>api.requests.length).toBe(2);expect(api.requests[1]!.requestId).not.toBe(api.requests[0]!.requestId);
});

for(const [width,height,theme] of [[1366,768,"light"],[1280,720,"dark"],[820,1180,"light"],[390,844,"dark"]] as const)test(`feedback panel and local summary remain usable ${width}x${height} normal and rotated`,async({page})=>{
 const api=await installFeedback(page);await page.setViewportSize({width,height});await open(page,"Ejercicio de prueba — Do Re Mi",theme);await attack(page,[62]);await attack(page,[60]);await panel(page);await expect(page.getByRole("button",{name:"Enviar al profesor IA",exact:true})).toBeEnabled();await page.getByRole("button",{name:"Enviar al profesor IA",exact:true}).click();await expect(page.getByTestId("saved-ai-feedback")).toBeVisible();
 mkdirSync(output,{recursive:true});
 for(const turn of [0,180]){
  if(turn){await close(page);await page.getByRole("button",{name:"Girar 180°",exact:true}).click();await panel(page);await page.getByRole("button",{name:"Ver feedback",exact:true}).first().click();}
  const box=await page.getByRole("dialog").boundingBox();expect(box).not.toBeNull();expect(box!.x).toBeGreaterThanOrEqual(-1);expect(box!.y).toBeGreaterThanOrEqual(-1);expect(box!.x+box!.width).toBeLessThanOrEqual(width+1);expect(box!.y+box!.height).toBeLessThanOrEqual(height+1);
  if(width===1366&&turn===0){await page.getByTestId("saved-ai-feedback").getByRole("heading",{name:/^Feedback de /}).scrollIntoViewIfNeeded();await page.screenshot({path:resolve(output,"feedback-summary-1366.png")});}
  await page.getByRole("button",{name:"Generar otro feedback",exact:true}).scrollIntoViewIfNeeded();await expect(page.getByRole("button",{name:"Generar otro feedback",exact:true})).toBeVisible();
  await page.screenshot({path:resolve(output,`feedback-${width}-${theme}-${turn}.png`)});
 }
 expect(api.requests).toHaveLength(1);expect(api.external()).toBe(0);
 await page.keyboard.press("Escape");await expect(page.getByRole("dialog")).toHaveCount(0);
 await showPracticeSettings(page,"Vista");await closePracticeOptions(page);
});
