import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {chromium,expect,test,type BrowserContext} from "@playwright/test";
import {writeLiveAudioFixture,installLiveAudioDiagnostics,readLiveAudioMetrics,timingSummary,observeBrowserHeap,type LiveAudioMetrics} from "./helpers/live-audio";
import {installCascadeMidi,cascadeMidiStatus,emitCascadeMidi} from "./helpers/cascade-midi";
import {showPracticeSettings,closePracticeOptions} from "./helpers/navigation";

test.describe.configure({timeout:90_000});
async function startNativeTrace(context:BrowserContext) {
  try {await context.tracing.start({screenshots:true,snapshots:true});}
  catch(error) {if(!(error instanceof Error)||!error.message.includes("already started"))throw error;}
}
test("real getUserMedia → Worklet → Worker → acoustic evaluator, privacy and source changes",async({baseURL},info)=>{
 const dir=mkdtempSync(join(tmpdir(),"piano-live-audio-"));const file=join(dir,"original-fixture.wav");
 writeLiveAudioFixture(file,[{at:5,notes:[60]},{at:8,notes:[62]},{at:11,notes:[64]},{at:18,notes:[61]},{at:22,notes:[60]},{at:26,notes:[62]},{at:30,notes:[64]}]);
 const browser=await chromium.launch({args:["--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream",`--use-file-for-fake-audio-capture=${file}%noloop`]});
 try {
  const context=await browser.newContext({viewport:{width:1366,height:768}}),page=await context.newPage();
  await installCascadeMidi(page);await installLiveAudioDiagnostics(page);await startNativeTrace(context);const errors:string[]=[],uploads:string[]=[],workers:string[]=[];
  page.on("pageerror",e=>errors.push(e.message));page.on("worker",w=>workers.push(w.url()));
  page.on("request",request=>{if(request.method()!=="GET"&&request.method()!=="HEAD"&&!request.url().includes("/__next"))uploads.push(new URL(request.url()).pathname);});
  let capturedMetrics:LiveAudioMetrics|null=null;
  try {
  await page.goto(baseURL??"http://127.0.0.1:3200");
  await page.getByRole("button",{name:"Biblioteca",exact:true}).click();
  await page.getByText("Ejercicios técnicos anteriores · práctica libre",{exact:true}).click();
  await page.getByRole("button",{name:"Ejercicio de prueba — Do Re Mi",exact:true}).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
  const position=await page.getByTestId("score-position").textContent();
  await page.getByLabel("Entrada musical",{exact:true}).selectOption("microphone");
  await expect(page.getByRole("button",{name:"Activar micrófono",exact:true})).toBeVisible();
  expect(workers).toEqual([]);
  await page.getByRole("button",{name:"Activar micrófono",exact:true}).click();
  await expect(page.locator('[data-microphone-status]')).toHaveAttribute("data-microphone-calibration","ready",{timeout:20_000});
  expect(workers.filter(url=>url.includes("live-pitch-worker"))).toHaveLength(1);
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  await page.getByRole("button",{name:"Activar evaluación",exact:true}).click();
  await expect(page.locator('[data-midi-note="61"]').first()).toHaveAttribute("data-feedback","incorrect",{timeout:12_000});
  await expect(page.getByTestId("score-position")).toHaveText(position!);
  await expect(page.locator('[data-midi-note="61"]').first()).toHaveAttribute("data-pressed","false");
  mkdirSync("docs/live-input-evidence",{recursive:true});await page.screenshot({path:"docs/live-input-evidence/microphone-score-1366x768.png"});
  await expect(page.getByTestId("score-position")).not.toHaveText(position!,{timeout:10_000});
  await page.getByRole("button",{name:"Cascada",exact:true}).click();await page.getByRole("button",{name:"Girar 180°",exact:true}).click();
  const second=await page.getByTestId("score-position").textContent();await expect(page.getByTestId("score-position")).not.toHaveText(second!,{timeout:8_000});
  await page.getByRole("button",{name:"Pausar evaluación",exact:true}).click();const paused=await page.getByTestId("score-position").textContent();
  await page.screenshot({path:"docs/live-input-evidence/microphone-cascade-180-1366x768.png"});
  await expect(page.getByRole("button",{name:"■ Detener micrófono",exact:true})).toBeVisible();
  await showPracticeSettings(page,"Práctica");await page.getByRole("button",{name:"Escuchar ejemplo",exact:true}).click();await closePracticeOptions(page);
  await page.waitForTimeout(5000);await expect(page.getByTestId("score-position")).toHaveText(paused!);
  await page.getByLabel("Entrada musical",{exact:true}).selectOption("midi");
  await expect(page.getByTestId("score-position")).toHaveText(paused!);expect((await cascadeMidiStatus(page)).listeners).toBe(1);
  const tracksStopped=await page.locator('[data-microphone-status]').count();expect(tracksStopped).toBe(0);
  await page.getByRole("button",{name:"Activar evaluación",exact:true}).click();await emitCascadeMidi(page,[[0x90,64,90]]);
  await expect(page.getByTestId("score-position")).not.toHaveText(paused!);
  capturedMetrics=await readLiveAudioMetrics(page);
  expect(capturedMetrics.maxInFlight).toBeLessThanOrEqual(1);expect(capturedMetrics.workletDropped).toBe(0);expect(capturedMetrics.tracks).toEqual(["ended"]);
  await page.getByLabel("Entrada musical",{exact:true}).selectOption("microphone");await page.reload();await page.getByRole("button",{name:"Biblioteca",exact:true}).click();
  expect(workers.filter(url=>url.includes("live-pitch-worker"))).toHaveLength(1);
  expect(errors).toEqual([]);expect(uploads).toEqual([]);
  expect((await readLiveAudioMetrics(page)).captureRequests).toBe(0);
  const metrics=capturedMetrics;
  const report={environment:{runtime:info.config.metadata.runtime??"unspecified",browser:browser.version(),platform:process.platform,arch:process.arch,viewport:{width:1366,height:768}},metrics,processing:timingSummary(metrics.processingMs),render:timingSummary(metrics.renders.map(r=>r.workerToUiMs)),captureToUi:timingSummary(metrics.renders.map(r=>r.captureToUiMs)),capture:"Chromium fake audio device using original PCM; actual getUserMedia, AudioWorklet, Worker and production DSP; no physical microphone claim",workers,uploads,errors,simulatedMidi:await cascadeMidiStatus(page)};
  writeFileSync(resolve("docs/live-input-evidence/browser-pipeline.json"),JSON.stringify(report,null,2));await info.attach("pipeline",{body:JSON.stringify(report),contentType:"application/json"});
  } finally {
    const metrics=capturedMetrics??await readLiveAudioMetrics(page).catch(()=>null);mkdirSync("docs/live-input-evidence",{recursive:true});
    if(metrics)writeFileSync(resolve("docs/live-input-evidence/browser-last-run.json"),JSON.stringify({errors,metrics,processing:timingSummary(metrics.processingMs),render:timingSummary(metrics.renders.map(r=>r.workerToUiMs)),captureToUi:timingSummary(metrics.renders.map(r=>r.captureToUiMs))},null,2));
    await context.tracing.stop({path:info.outputPath("native-context-trace.zip")});
  }
 } finally {await browser.close();rmSync(dir,{recursive:true,force:true});}
});

test("real acoustic partial chord survives view and orientation changes, then a repeated triad completes once",async({baseURL},info)=>{
 const dir=mkdtempSync(join(tmpdir(),"piano-live-chord-"));const file=join(dir,"original-chords.wav");
 writeLiveAudioFixture(file,[{at:5,notes:[60]},{at:8,notes:[62]},{at:11,notes:[64]},{at:18,notes:[60]},{at:18.6,notes:[64,67]},{at:24,notes:[60,64,67]}],32);
 const browser=await chromium.launch({args:["--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream",`--use-file-for-fake-audio-capture=${file}%noloop`]});
 const context=await browser.newContext({viewport:{width:1280,height:720}}),page=await context.newPage();
 try {
  await installCascadeMidi(page,"dark");await installLiveAudioDiagnostics(page);await startNativeTrace(context);
  await page.goto(baseURL??"http://127.0.0.1:3200");await page.getByRole("button",{name:"Biblioteca",exact:true}).click();await page.getByText("Ejercicios técnicos anteriores · práctica libre",{exact:true}).click();await page.getByRole("button",{name:"Ejercicio de prueba — Do Mi Sol",exact:true}).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");
  await page.getByLabel("Entrada musical",{exact:true}).selectOption("microphone");await page.getByRole("button",{name:"Activar micrófono",exact:true}).click();
  await expect(page.locator('[data-microphone-status]')).toHaveAttribute("data-microphone-calibration","ready",{timeout:20_000});await page.getByRole("button",{name:"Activar evaluación",exact:true}).click();
  const position=await page.getByTestId("score-position").textContent();
  await expect(page.getByTestId("practice-feedback")).toContainText("falta",{timeout:12_000});await expect(page.getByTestId("score-position")).toHaveText(position!);
  await page.getByRole("button",{name:"Cascada",exact:true}).click();await page.getByRole("button",{name:"Girar 180°",exact:true}).click();
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","completed",{timeout:4000});
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("3");await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
  await expect(page.getByRole("button",{name:"■ Detener micrófono",exact:true})).toBeVisible();
  mkdirSync("docs/live-input-evidence",{recursive:true});await page.screenshot({path:"docs/live-input-evidence/microphone-triad-cascade-180-dark-1280x720.png"});
  await page.getByRole("button",{name:"Practicar de nuevo",exact:true}).click();
  await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","completed",{timeout:8000});
  await expect(page.getByTestId("practice-correct-attempts")).toHaveText("3");await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
  const metrics=await readLiveAudioMetrics(page);expect(metrics.workerCount).toBe(1);expect(metrics.captureRequests).toBe(1);expect(metrics.workletDropped).toBe(0);expect(metrics.maxInFlight).toBeLessThanOrEqual(1);
  await page.getByLabel("Entrada musical",{exact:true}).selectOption("midi");await page.getByRole("button",{name:"Practicar de nuevo",exact:true}).click();
  const activateMidi=page.getByRole("button",{name:"Activar evaluación",exact:true});if(await activateMidi.isVisible())await activateMidi.click();
  await emitCascadeMidi(page,[[0x90,60,90]]);
  await expect(page.getByTestId("practice-feedback")).toContainText("falta");await page.getByLabel("Entrada musical",{exact:true}).selectOption("microphone");
  await expect(page.getByRole("button",{name:"Activar micrófono",exact:true})).toBeVisible();await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","paused");
  expect((await readLiveAudioMetrics(page)).tracks).toEqual(["ended"]);expect((await cascadeMidiStatus(page)).listeners).toBe(1);
 } finally {
  try {
  const metrics=await readLiveAudioMetrics(page).catch(()=>null);if(metrics)writeFileSync(resolve("docs/live-input-evidence/browser-chords.json"),JSON.stringify({environment:{runtime:info.config.metadata.runtime??"unspecified",browser:browser.version(),platform:process.platform,arch:process.arch,viewport:{width:1280,height:720}},capture:"Generated original PCM through real browser capture and DSP. MIDI packets only simulated after source change.",metrics,processing:timingSummary(metrics.processingMs),render:timingSummary(metrics.renders.map(r=>r.workerToUiMs)),captureToUi:timingSummary(metrics.renders.map(r=>r.captureToUiMs))},null,2));
  await context.tracing.stop({path:info.outputPath("native-context-trace.zip")});
  } finally {await browser.close();rmSync(dir,{recursive:true,force:true});}
 }
});

test("other-hand accompaniment pauses microphone attempts, cancels native sound and preserves the capture",async({baseURL},info)=>{
 const dir=mkdtempSync(join(tmpdir(),"piano-live-accompaniment-")),file=join(dir,"original-accompaniment-input.wav");
 // Independent PCM simulates room pickup during playback, then a fresh performer attack.
 // No pitches, detector results or MIDI packets are injected into the acoustic evaluator.
 writeLiveAudioFixture(file,[{at:5,notes:[60]},{at:8,notes:[62]},{at:11,notes:[64]},{at:16,notes:[48]},{at:17,notes:[50]},{at:18,notes:[52]},{at:18.7,notes:[60]},{at:24,notes:[60]}],28);
 const browser=await chromium.launch({args:["--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream",`--use-file-for-fake-audio-capture=${file}%noloop`]});
 const context=await browser.newContext({viewport:{width:1366,height:768}}),page=await context.newPage();
 context.setDefaultTimeout(10_000);page.setDefaultNavigationTimeout(15_000);
 let heapObserver:Awaited<ReturnType<typeof observeBrowserHeap>>|undefined;
 try {
  await installCascadeMidi(page);await installLiveAudioDiagnostics(page);await startNativeTrace(context);
  await page.addInitScript(()=>{
    const started:{midi:number;at:number}[]=[],active=new Set<OscillatorNode>();let stopped=0;
    const original=AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator=function(){
      const node=original.call(this),start=node.start.bind(node),stop=node.stop.bind(node);
      node.start=(when?:number)=>{start(when);started.push({midi:Math.round(69+12*Math.log2(node.frequency.value/440)),at:performance.now()});active.add(node);};
      node.stop=(when?:number)=>{stop(when);stopped++;};
      node.addEventListener("ended",()=>active.delete(node));return node;
    };
    Object.defineProperty(window,"__accompanimentOutput",{value:()=>({started:[...started],active:active.size,stopped})});
  });
  const output=()=>page.evaluate(()=>(window as typeof window & {__accompanimentOutput:()=>{started:{midi:number;at:number}[];active:number;stopped:number}}).__accompanimentOutput());
  await page.goto(baseURL??"http://127.0.0.1:3100");heapObserver=await observeBrowserHeap(page);await page.getByRole("button",{name:"Biblioteca",exact:true}).click();
  await page.getByLabel("Buscar canción",{exact:true}).fill("learning-01-five-notes");
  await page.locator('[data-testid="learning-song-card"][data-song-id="learning-01-five-notes"]').getByRole("button",{name:"Practicar",exact:true}).click();
  await expect(page.getByTestId("score-renderer")).toHaveAttribute("data-render-state","ready");await page.getByRole("radio",{name:"Derecha",exact:true}).check();
  await page.getByLabel("Entrada musical",{exact:true}).selectOption("microphone");await page.getByRole("button",{name:"Activar micrófono",exact:true}).click();
  await expect(page.locator('[data-microphone-status]')).toHaveAttribute("data-microphone-calibration","ready",{timeout:20_000});
  await page.getByRole("button",{name:"Activar evaluación",exact:true}).click();const position=await page.getByTestId("score-position").textContent();
  await showPracticeSettings(page,"Práctica");await page.getByRole("combobox",{name:"Velocidad",exact:true}).selectOption("100");await page.getByRole("button",{name:"Escuchar la otra mano",exact:true}).click();
  await expect(page.getByRole("button",{name:"Detener acompañamiento",exact:true})).toBeVisible();await expect(page.getByTestId("practice-status")).toHaveAttribute("data-practice-state","paused");
  await expect.poll(async()=> (await readLiveAudioMetrics(page)).attacks.some(attack=>attack.midi===52),{timeout:12_000}).toBe(true);
  const whilePlaying=await readLiveAudioMetrics(page),sound=await output();
  expect(whilePlaying.attacks.filter(attack=>[48,50,52].includes(attack.midi)).map(attack=>attack.midi)).toEqual([48,50,52]);
  expect(sound.started.length).toBeGreaterThan(0);expect(sound.started.every(note=>note.midi<60)).toBe(true);expect(sound.active).toBeGreaterThan(0);
  await expect(page.getByTestId("score-position")).toHaveText(position!);await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");
  const cancelledAt=await page.evaluate(()=>performance.now());await page.getByRole("button",{name:"Detener acompañamiento",exact:true}).click();
  await expect(page.getByRole("button",{name:"Escuchar ejemplo",exact:true})).toBeVisible();await expect.poll(async()=> (await output()).active).toBe(0);
  const startsAfterCancellation=(await output()).started.length;
  await closePracticeOptions(page);await expect(page.getByRole("button",{name:"■ Detener micrófono",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Activar evaluación",exact:true}).click();const resumedAt=await page.evaluate(()=>performance.now());
  await expect.poll(async()=> (await readLiveAudioMetrics(page)).attacks.some(attack=>attack.midi===60&&attack.audioTime>17),{timeout:4000}).toBe(true);
  await expect(page.getByTestId("score-position")).toHaveText(position!);await expect(page.getByTestId("practice-correct-attempts")).toHaveText("0");
  await expect(page.getByTestId("score-position")).not.toHaveText(position!,{timeout:8000});await expect(page.getByTestId("practice-correct-attempts")).toHaveText("1");
  await expect(page.getByTestId("practice-incorrect-attempts")).toHaveText("0");expect((await output()).started).toHaveLength(startsAfterCancellation);
  const metrics=await readLiveAudioMetrics(page);expect(metrics.workerCount).toBe(1);expect(metrics.captureRequests).toBe(1);expect(metrics.workletDropped).toBe(0);
  await page.getByRole("button",{name:"■ Detener micrófono",exact:true}).click();expect((await readLiveAudioMetrics(page)).tracks).toEqual(["ended"]);
  const finalOutput=await output(),memory=await heapObserver.stop();expect(memory.samplingFailures).toBe(0);
  const report={memory,environment:{runtime:info.config.metadata.runtime??"unspecified",browser:browser.version()},scope:"Real capture, Worklet, Worker, detector and native synthesizer. Original PCM simulates acoustic room pickup; no physical speaker/microphone loopback claim.",playedNotes:sound.started.map(note=>note.midi),detectedDuringPlayback:whilePlaying.attacks.filter(attack=>attack.audioTime>15).map(attack=>({midi:attack.midi,audioTime:attack.audioTime})),cancelledAt,resumedAt,startsAfterCancellation,finalOutput:{started:finalOutput.started,active:finalOutput.active,stopped:finalOutput.stopped},attemptsAfterFreshAttack:1,errors:0,workerCount:metrics.workerCount,captureRequests:metrics.captureRequests,droppedBlocks:metrics.workletDropped};
  mkdirSync("docs/live-input-evidence",{recursive:true});writeFileSync(resolve("docs/live-input-evidence/browser-accompaniment.json"),JSON.stringify(report,null,2));await info.attach("accompaniment",{body:JSON.stringify(report),contentType:"application/json"});
 } finally {
  try {await heapObserver?.stop();await context.tracing.stop({path:info.outputPath("native-context-trace.zip")});}
  finally {await browser.close();rmSync(dir,{recursive:true,force:true});}
 }
});
