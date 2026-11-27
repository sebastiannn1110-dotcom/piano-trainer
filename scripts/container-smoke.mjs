import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes, scryptSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { request as httpRequest } from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import JSZip from "jszip";

// Uses only new, isolated containers/volumes and original synthetic fixtures.
// No real passwords, user audio, browser profiles or existing volume are read.
const execute = promisify(execFile);
const docker = async (...args) => (await execute("docker", args, { maxBuffer: 8 * 1024 * 1024 })).stdout.trim();
const argumentsList=process.argv.slice(2);
const image=argumentsList.find(argument=>!argument.startsWith("--"))??"piano-trainer:local";
const cpus=Number(argumentsList.find(argument=>argument.startsWith("--cpus="))?.slice(7)??2);
const memoryGiB=Number(argumentsList.find(argument=>argument.startsWith("--memory-gib="))?.slice(13)??4);
assert.ok(Number.isFinite(cpus)&&cpus>=.5&&cpus<=16,"--cpus debe estar entre 0,5 y 16");
assert.ok(Number.isInteger(memoryGiB)&&memoryGiB>=1&&memoryGiB<=32,"--memory-gib debe estar entre 1 y 32");
const variant=`${cpus}cpu-${memoryGiB}g`;
const name = `piano-check-${Date.now()}`;
const volume = `${name}-data`;
const temporary = await mkdtemp(path.join(tmpdir(), "piano-container-check-"));
const origin = "https://piano.test";
const password = randomBytes(32).toString("hex");
const salt = randomBytes(16);
const envFile = path.join(temporary, "runtime.env");
await writeFile(envFile, `PIANO_PUBLIC_ORIGIN=${origin}\nPIANO_ACCESS_PASSWORD_HASH=scrypt:${salt.toString("hex")}:${scryptSync(password,salt,64).toString("hex")}\nPIANO_SESSION_SECRET=${randomBytes(48).toString("hex")}\n`, { mode: 0o600 });
let base;
let cookie = "";
const report = { image, testedAt: new Date().toISOString(), limits: { cpus, memoryGiB }, checks: [], resources: {} };
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function refreshBase() {
  const port=(await docker("port",name,"10000/tcp")).split(":").at(-1);
  base=`http://127.0.0.1:${port}`;
}
async function until(action, predicate, seconds = 120) {
  const deadline = Date.now() + seconds * 1000;
  let value;
  while (Date.now() < deadline) {
    try { value = await action(); if (predicate(value)) return value; } catch { /* starting */ }
    await wait(200);
  }
  throw new Error(`La condición no se cumplió en ${seconds} segundos (${JSON.stringify(value)}).`);
}
async function request(endpoint, { method = "GET", body, headers = {}, anonymous = false } = {}) {
  // Raw HTTP preserves the public Host while connecting to a random loopback
  // Docker port, just as a TLS-terminating proxy does. Node fetch may replace Host.
  return new Promise((resolve,reject)=>{
    const call=httpRequest(`${base}${endpoint}`,{method,headers:{Host:"piano.test",Origin:origin,...(anonymous?{}:{Cookie:cookie}),...headers}},incoming=>{
      const chunks=[];
      incoming.on("data",chunk=>chunks.push(chunk));
      incoming.on("error",reject);
      incoming.on("end",()=>{
        const responseHeaders=new Headers();
        for(const [key,value] of Object.entries(incoming.headers)) if(value!==undefined) responseHeaders.set(key,Array.isArray(value)?value.join(","):value);
        resolve(new Response(Buffer.concat(chunks),{status:incoming.statusCode,headers:responseHeaders}));
      });
    });
    call.setTimeout(200_000,()=>call.destroy(new Error("HTTP timeout")));
    call.on("error",reject);
    call.end(body);
  });
}
async function json(endpoint, body) {
  const response = await request(endpoint, body === undefined ? {} : { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
  const result = await response.json();
  assert.ok(response.ok, `${endpoint}: ${response.status} ${JSON.stringify(result)}`);
  return result;
}
async function metrics() {
  const output = await docker("exec", name, "node", "-e", "const fs=require('fs');const cpu=fs.readFileSync('/sys/fs/cgroup/cpu.stat','utf8').match(/usage_usec (\\d+)/)[1];console.log(JSON.stringify({memory:Number(fs.readFileSync('/sys/fs/cgroup/memory.current','utf8')),cpu:Number(cpu)}))");
  return JSON.parse(output);
}
async function measured(label, work) {
  const start = await metrics();
  const started = performance.now();
  let peak = start.memory;
  let pending = false;
  let measurementError;
  const timer = setInterval(async () => {
    if (pending) return;
    pending = true;
    try { peak = Math.max(peak, (await metrics()).memory); } catch(error){measurementError=error;} finally { pending = false; }
  }, 500);
  try { return await work(); } finally {
    clearInterval(timer);
    while (pending) await wait(20);
    const end = await metrics();
    report.resources[label] = { elapsedSeconds: +( (performance.now() - started) / 1000).toFixed(2),
      cpuSeconds: +((end.cpu - start.cpu) / 1e6).toFixed(2), sampledMemoryMiB: +(Math.max(peak, end.memory) / 2 ** 20).toFixed(1),
      method: "cgroup v2: memory.current sampled every 500ms; cpu.stat usage_usec. Includes web, worker, subprocesses and cache." };
    if(measurementError)throw measurementError;
  }
}
function wav() {
  const rate = 22050, duration = 4;
  const result = Buffer.alloc(44 + rate * duration * 2);
  result.write("RIFF"); result.writeUInt32LE(result.length - 8, 4); result.write("WAVEfmt ", 8);
  result.writeUInt32LE(16, 16); result.writeUInt16LE(1, 20); result.writeUInt16LE(1, 22);
  result.writeUInt32LE(rate, 24); result.writeUInt32LE(rate * 2, 28); result.writeUInt16LE(2, 32); result.writeUInt16LE(16, 34);
  result.write("data", 36); result.writeUInt32LE(result.length - 44, 40);
  for (let i = 0; i < rate * duration; i++) {
    let sample = 0;
    for (const [midi, onset] of [[60,.5],[62,1.5],[64,2.5]]) {
      const t = i / rate - onset;
      if (t < 0 || t > .65) continue;
      let envelope = Math.min(1,t/.008) * Math.exp(-.6*t);
      if (t > .5) envelope *= Math.exp(-40*(t-.5));
      for (let h=1;h<7;h++) sample += .2*envelope*Math.sin(2*Math.PI*440*2**((midi-69)/12)*h*t)/h**2;
    }
    result.writeInt16LE(Math.round(Math.max(-.99,Math.min(.99,sample))*32767),44+i*2);
  }
  return result;
}
async function pdf() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
    await page.setContent('<html><body style="margin:40px"><div id="score"></div></body></html>');
    await page.addScriptTag({path:"node_modules/opensheetmusicdisplay/build/opensheetmusicdisplay.min.js"});
    const xml = await readFile("public/scores/do-re-mi.musicxml", "utf8");
    await page.evaluate(async (content) => {
      const score = new window.opensheetmusicdisplay.OpenSheetMusicDisplay("score", { backend:"svg",drawTitle:false,autoResize:false });
      await score.load(content); score.render();
    }, xml);
    return await page.pdf({ format:"A4", printBackground:true });
  } finally { await browser.close(); }
}
async function browserPractice() {
  const browser = await chromium.launch({ headless: true });
  try {
    const viewport = { width: 1366, height: 768 };
    const context = await browser.newContext({ viewport });
    const separator = cookie.indexOf("=");
    await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin, httpOnly: true, secure: true, sameSite: "Strict" }]);
    // A local interception models only the HTTPS edge-to-container HTTP hop.
    // No certificates or TLS checks for external services are disabled.
    await context.route(`${origin}/**`, async route => {
      const incoming = route.request();
      const url = new URL(incoming.url());
      const response = await request(url.pathname + url.search, { method: incoming.method(), body: incoming.postDataBuffer() ?? undefined, headers: await incoming.allHeaders(), anonymous: true });
      const headers = Object.fromEntries(response.headers);
      delete headers["transfer-encoding"];
      await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push({ type: "pageerror", message: error.message }));
    page.on("console", message => { if (message.type() === "error") errors.push({ type: "console", message: message.text() }); });
    await page.goto(origin);
    await page.locator('[data-testid="learning-song-card"][data-song-id="learning-01-five-notes"]').getByRole("button", { name: "Practicar", exact: true }).click();
    await page.locator('[data-testid="score-renderer"][data-render-state="ready"]').waitFor({ timeout: 30_000 });
    // A two-hand opening exercises both separate canvases. Search the stable ID
    // so the check does not depend on the current catalogue page or ordering.
    await page.getByRole("button", { name: "Volver a Biblioteca", exact: true }).click();
    await page.getByLabel("Buscar canción", { exact: true }).fill("learning-09-nocturne");
    await page.locator('[data-testid="learning-song-card"][data-song-id="learning-09-nocturne"]').getByRole("button", { name: "Practicar", exact: true }).click();
    await page.locator('[data-testid="score-renderer"][data-render-state="ready"]').waitFor({ timeout: 30_000 });
    assert.ok(await page.getByTestId("score-renderer").locator("svg path").count() > 0, "OSMD must produce real notation");
    const initialPosition = await page.getByTestId("score-position").textContent();
    const initialNotes = await page.locator('[data-midi-note][data-expected="true"]').evaluateAll(keys => [...new Set(keys.map(key => Number(key.getAttribute("data-midi-note"))))].sort((a, b) => a - b));
    assert.ok(initialNotes.length > 1, "The fixture must begin with a two-hand objective");
    const layouts = [];
    const inside = (box, label) => {
      assert.ok(box, `${label} must exist`);
      assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1, `${label} must remain inside the viewport`);
    };
    await mkdir("docs/render-evidence", { recursive: true });
    for (const view of [
      { id: "score", label: "Partitura", panels: 1 },
      { id: "cascade", label: "Clásica", panels: 1 },
      { id: "cascade-perspective", label: "Perspectiva", panels: 1 },
      { id: "cascade-hands", label: "Manos separadas", panels: 2 },
    ]) {
      if (view.id === "score") {
        await page.getByRole("button", { name: "Partitura", exact: true }).click();
        await page.locator('[data-testid="score-renderer"][data-render-state="ready"]').waitFor({ timeout: 30_000 });
      } else {
        await page.getByRole("button", { name: "Mostrar ajustes", exact: true }).click();
        await page.getByRole("tab", { name: "Vista", exact: true }).click();
        await page.getByRole("button", { name: view.label, exact: true }).click();
        await page.getByRole("button", { name: "Ocultar ajustes", exact: true }).click();
        await page.waitForFunction(expectedPanels => {
          const panels = Array.from(document.querySelectorAll("[data-cascade-hand]"));
          return panels.length === expectedPanels && panels.every(panel => {
            const metrics = panel.querySelector("canvas")?.cascadeMetrics;
            return metrics?.frameCount > 0 && metrics.visibleBars > 0 && panel.querySelectorAll("[data-midi-note]").length === 88;
          });
        }, view.panels);
      }
      const controls = await page.locator('[aria-label="Controles de práctica"]').boundingBox();
      inside(controls, `${view.label}: controls`);
      inside(await page.getByRole("group", { name: "Foco de manos", exact: true }).boundingBox(), `${view.label}: hands selector`);
      assert.equal(await page.getByTestId("score-position").textContent(), initialPosition, `${view.label}: position must be preserved`);
      const notes = await page.locator('[data-midi-note][data-expected="true"]').evaluateAll(keys => [...new Set(keys.map(key => Number(key.getAttribute("data-midi-note"))))].sort((a, b) => a - b));
      assert.deepEqual(notes, initialNotes, `${view.label}: targets must be preserved`);
      assert.equal((await page.getByTestId("practice-correct-attempts").textContent())?.trim(), "0");
      assert.equal((await page.getByTestId("practice-incorrect-attempts").textContent())?.trim(), "0");
      let panels;
      if (view.id === "score") {
        panels = [{
          hand: "both",
          area: await page.locator("[data-score-scroll]").boundingBox(),
          piano: await page.getByTestId("virtual-keyboard-panel").boundingBox(),
          keys: await page.getByTestId("virtual-keyboard").boundingBox(),
          keyboardViewport: await page.getByTestId("virtual-keyboard-scroll").boundingBox(),
        }];
      } else {
        // Wait for the geometry observer after closing the docked settings panel.
        await page.waitForFunction(() => Array.from(document.querySelectorAll("[data-cascade-hand]")).every(panel => {
          const canvas = panel.querySelector("canvas");
          const metrics = canvas?.cascadeMetrics;
          if (!metrics?.bars.length) return false;
          const left = canvas.getBoundingClientRect().left;
          return metrics.bars.every(bar => {
            const key = panel.querySelector(`[data-midi-note="${bar.midiNumber}"]`).getBoundingClientRect();
            return Math.abs(key.left + key.width / 2 - left - bar.centerX) < 1;
          });
        }));
        panels = await page.locator("[data-cascade-hand]").evaluateAll(elements => elements.map(panel => {
          const box = element => { const rect = element.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; };
          const canvas = panel.querySelector("canvas");
          const metrics = canvas.cascadeMetrics;
          const area = box(canvas);
          const keys = box(panel.querySelector('[data-testid="virtual-keyboard"]'));
          const keyboardViewport = box(panel.querySelector('[data-testid="virtual-keyboard-scroll"]'));
          const alignment = metrics.bars.map(bar => {
            const key = box(panel.querySelector(`[data-midi-note="${bar.midiNumber}"]`));
            return Math.abs(key.x + key.width / 2 - area.x - bar.centerX);
          });
          return { hand: panel.getAttribute("data-cascade-hand"), area, keys, keyboardViewport,
            piano: box(panel.querySelector('[data-testid="virtual-keyboard-panel"]')),
            projection: metrics.variant, bars: metrics.visibleBars,
            strikeGap: keys.y - area.y - metrics.strikeY,
            maxAlignmentError: Math.max(...alignment),
          };
        }));
        assert.equal(panels.length, view.panels);
        if (view.id === "cascade-hands") assert.deepEqual(panels.map(panel => panel.hand).sort(), ["left", "right"]);
        for (const panel of panels) {
          assert.equal(panel.projection, view.id === "cascade-perspective" ? "perspective" : "classic");
          assert.ok(panel.bars > 0 && panel.maxAlignmentError < 1, `${view.label}/${panel.hand}: real bars must align with keys`);
          assert.ok(panel.strikeGap >= 0 && panel.strikeGap <= 3, `${view.label}/${panel.hand}: strike line must touch the piano`);
        }
      }
      for (const panel of panels) {
        inside(panel.area, `${view.label}/${panel.hand}: music`);
        inside(panel.piano, `${view.label}/${panel.hand}: piano`);
        inside(panel.keyboardViewport, `${view.label}/${panel.hand}: keyboard viewport`);
        assert.ok(panel.area.height >= 140 && panel.keys.height >= 80, `${view.label}/${panel.hand}: music and keys must have useful height`);
        assert.ok(panel.area.y + panel.area.height <= panel.piano.y + 1, `${view.label}/${panel.hand}: music must not overlap keys`);
        assert.ok(panel.keys.y + panel.keys.height <= viewport.height, `${view.label}/${panel.hand}: keys must fit vertically`);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${view.label}: no page overflow`);
      layouts.push({ view: view.label, controls, panels, position: initialPosition, expectedMidi: notes });
      await page.screenshot({ path: `docs/render-evidence/${view.id}-docker-1366-${variant}.png`, animations: "disabled", caret: "initial" });
    }
    assert.deepEqual(errors, [], "Production browser must have no runtime or console errors");
    const geometry = { viewport, songId: "learning-09-nocturne", views: layouts, errors, transport: "shared; no MIDI input simulated in this container check" };
    await writeFile(`docs/render-evidence/layout-docker-1366-${variant}.json`, JSON.stringify(geometry, null, 2));
    report.practiceGeometry = geometry;
    report.checks.push("Chromium loads actual image assets and Paseo with OSMD; Nocturno renders score, classic, perspective and two separate-hand cascades with preserved targets, aligned keys and no browser errors at 1366x768 (local TLS-edge fixture)");
  } finally { await browser.close(); }
}
try {
  await docker("volume", "create", volume);
  await docker("run", "--detach", "--name", name, "--cpus", String(cpus), "--memory", `${memoryGiB}g`, "--memory-swap", `${memoryGiB}g`,
    "--env-file", envFile, "--publish", "127.0.0.1::10000", "--mount", `type=volume,src=${volume},dst=/appdata`, image);
  report.imageId=await docker("inspect","--format","{{.Image}}",name);
  await rm(envFile);
  await refreshBase();
  await until(async () => (await fetch(`${base}/api/health`)).status, status => status === 200);
  assert.equal(await docker("exec", name, "id", "-u"), "10001");
  report.checks.push("Non-root UID10001; health web+Python; published web port only");
  assert.equal((await request("/api/audio/jobs", { anonymous:true })).status, 401);
  assert.equal((await request("/api/scores/convert", { anonymous:true,method:"POST" })).status, 401);
  const login = await request("/api/access/login", { method:"POST", anonymous:true,body:JSON.stringify({password}),headers:{"Content-Type":"application/json"} });
  assert.equal(login.status,200,await login.clone().text());
  const setCookie = login.headers.get("set-cookie");
  assert.match(setCookie,/HttpOnly/i); assert.match(setCookie,/Secure/i); assert.match(setCookie,/SameSite=Strict/i);
  cookie = setCookie.split(";")[0];
  assert.equal((await request("/api/audio/sources",{method:"POST",body:Buffer.from("bad"),headers:{Origin:"https://other.test"}})).status,403);
  report.checks.push("Private APIs reject anonymous access; login and secure cookie work; foreign Origin rejected");
  await browserPractice();
  const included = (await docker("exec",name,"node","-e","console.log(require('fs').readdirSync('/app/public/scores/learning').filter(x=>x.endsWith('.musicxml')).join('\\n'))")).split("\n");
  assert.equal(included.length,100);
  for (const file of included) {
    const song = await request(`/scores/learning/${file}`);
    assert.equal(song.status,200);
    assert.match(await song.text(),/score-partwise/);
  }
  report.checks.push("All 100 included MusicXML files served by production image");
  const sourceResponse = await request("/api/audio/sources?name=original-do-re-mi.wav",{method:"POST",body:wav(),headers:{"Content-Type":"audio/wav"}});
  assert.equal(sourceResponse.status,202);
  const source = await sourceResponse.json();
  await until(()=>json(`/api/audio/sources/${source.id}`),s=>s.status==="ready");
  const result = await measured("audio",async()=>{
    const job=await json("/api/audio/jobs",{sourceId:source.id,start:0,end:4});
    return until(()=>json(`/api/audio/jobs/${job.id}`),j=>j.status==="completed");
  });
  assert.deepEqual(result.result.notes.map(note=>note.midi),[60,62,64]);
  report.checks.push("Real Basic Pitch ONNX: original Do-Re-Mi fixture yields MIDI60,62,64");
  const cancelled = await json("/api/audio/jobs",{sourceId:source.id,start:0,end:3.9});
  assert.equal((await json(`/api/audio/jobs/${cancelled.id}/cancel`,{})).status,"cancelled");
  report.checks.push("Asynchronous job cancellation");
  const interrupted=await json("/api/audio/jobs",{sourceId:source.id,start:0,end:3.8});
  await until(()=>json(`/api/audio/jobs/${interrupted.id}`),j=>j.status==="running");
  await docker("stop","--time","25",name);
  await docker("start",name);
  await refreshBase();
  await until(async()=>(await fetch(`${base}/api/health`)).status,s=>s===200);
  assert.equal((await json(`/api/audio/jobs/${interrupted.id}`)).status,"interrupted");
  assert.equal((await json(`/api/audio/jobs/${result.id}`)).status,"completed");
  assert.equal((await json(`/api/audio/sources/${source.id}`)).status,"ready");
  report.checks.push("Restart preserves sources/results; incomplete work marked interrupted");
  const document = await pdf();
  const conversion=await measured("pdf",()=>request("/api/scores/convert",{method:"POST",body:document,headers:{"Content-Type":"application/pdf","X-Piano-Import":"1"}}));
  assert.equal(conversion.status,200,await conversion.clone().text());
  const convertedBytes = new Uint8Array(await conversion.arrayBuffer());
  assert.ok(convertedBytes.byteLength>100);
  let notation;
  if (convertedBytes[0] === 0x50 && convertedBytes[1] === 0x4b) {
    const zip = await JSZip.loadAsync(convertedBytes);
    const file = Object.values(zip.files).find(entry=>!entry.dir&&!entry.name.startsWith("META-INF/")&&/\.(musicxml|xml)$/i.test(entry.name));
    assert.ok(file);
    notation = await file.async("string");
  } else notation = new TextDecoder().decode(convertedBytes);
  assert.match(notation,/<score-partwise/);
  assert.match(notation,/<note[\s>]/);
  report.checks.push("Real Audiveris converts original exercise PDF with bundled Java");
  const healthLatencies=[];
  const healthErrors=[];
  let healthPending=false;
  const healthTimer=setInterval(async()=>{
    if(healthPending)return;
    healthPending=true;
    const start=performance.now();
    try{const health=await request("/api/health");assert.equal(health.status,200);healthLatencies.push(performance.now()-start);}
    catch(error){healthErrors.push(error.message);}
    finally{healthPending=false;}
  },500);
  try{
    await measured("audioAndPdf",async()=>{
      const job=await json("/api/audio/jobs",{sourceId:source.id,start:0,end:3.7});
      const [,secondPdf]=await Promise.all([
        until(()=>json(`/api/audio/jobs/${job.id}`),j=>j.status==="completed"),
        request("/api/scores/convert",{method:"POST",body:document,headers:{"Content-Type":"application/pdf","X-Piano-Import":"1"}}),
      ]);
      assert.equal(secondPdf.status,200);
    });
  }finally{clearInterval(healthTimer);while(healthPending)await wait(20);}
  assert.ok(healthLatencies.length>0);
  assert.deepEqual(healthErrors,[]);
  assert.ok(Math.max(...healthLatencies)<5000);
  report.resources.concurrentHealthMaxMs=+Math.max(...healthLatencies).toFixed(1);
  report.checks.push(`Concurrent real audio+PDF retain responsive public health under${cpus}CPU/${memoryGiB}GB limit`);
  await docker("exec",name,"/opt/audio-venv/bin/python","scripts/production-backup.py","online-backup","/appdata/audio","/appdata/online-backup");
  report.checks.push("Online SQLite snapshot includes only verified published assets");
  await docker("stop","--time","25",name);
  await docker("run","--rm","--mount",`type=volume,src=${volume},dst=/appdata`,"--entrypoint","/opt/audio-venv/bin/python",image,
    "scripts/production-backup.py","backup","/appdata/audio","/appdata/backup");
  await docker("run","--rm","--mount",`type=volume,src=${volume},dst=/appdata`,"--entrypoint","/opt/audio-venv/bin/python",image,
    "scripts/production-backup.py","restore","/appdata/backup","/appdata/restored");
  report.checks.push("Offline SQLite backup/restore plus source/result files, verified checksums");
  await docker("start",name);
  await refreshBase();
  await until(async()=>(await fetch(`${base}/api/health`)).status,s=>s===200);
  // The injected command can be terminated when the supervisor immediately exits
  // the container. Exit137 is acceptable here only with the exit1 assertion below.
  await docker("exec",name,"node","-e","const fs=require('fs');for(const p of fs.readdirSync('/proc').filter(x=>/^\\d+$/.test(x))){try{const args=fs.readFileSync('/proc/'+p+'/cmdline','utf8').split('\\0');if(args[0].endsWith('/python')&&args.includes('services/audio/server.py'))process.kill(Number(p),'SIGKILL')}catch{}}").catch(error=>{if(error.code!==137)throw error;});
  await until(()=>docker("inspect","--format","{{.State.Running}}",name),running=>running==="false",30);
  assert.equal(await docker("inspect","--format","{{.State.ExitCode}}",name),"1");
  report.checks.push("Python failure stops web and exits nonzero; supervisor cannot report false health");
  await mkdir(".local/container-validation",{recursive:true});
  await writeFile(`.local/container-validation/report-${variant}.json`,JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} catch (error) {
  await mkdir(".local/container-validation",{recursive:true});
  await writeFile(`.local/container-validation/partial-report-${variant}.json`,JSON.stringify(report,null,2));
  await writeFile(".local/container-validation/failure.log",await docker("logs",name).catch(()=>"No container logs"));
  throw error;
} finally {
  await docker("rm","--force",name).catch(()=>{});
  await docker("volume","rm",volume).catch(()=>{});
  await rm(temporary,{recursive:true,force:true});
}
