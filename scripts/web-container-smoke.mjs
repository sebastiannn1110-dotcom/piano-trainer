import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import JSZip from 'jszip';

// Isolated synthetic credentials and browser profile; no user data or Render APIs.
const execute = promisify(execFile);
const docker = async (...args) => {
  try { return (await execute('docker', args, {maxBuffer: 4 * 1024 * 1024, timeout: 180_000})).stdout.trim(); }
  catch { throw new Error(`Docker ${args[0]} no completó la comprobación.`); }
};
const image = process.argv[2] ?? 'piano-trainer:web-free';
const name = `piano-web-check-${Date.now()}`;
const invalidNames = [];
const temporary = await mkdtemp(path.join(tmpdir(), 'piano-web-free-'));
const reportDirectory = '.local/web-free-validation';
await mkdir(reportDirectory, {recursive: true, mode: 0o700});
const origin = 'https://piano.test';
const password = randomBytes(32).toString('base64url');
const salt = randomBytes(16);
const values = {
  PIANO_PUBLIC_ORIGIN: origin,
  PIANO_ACCESS_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`,
  PIANO_SESSION_SECRET: randomBytes(48).toString('base64url'),
  PIANO_SERVER_PROFILE: 'web-only',
};
const envFile = path.join(temporary, 'runtime.env');
const writeEnv = (file, entries) => writeFile(file, Object.entries(entries).map(([key,value]) => `${key}=${value}`).join('\n') + '\n', {mode: 0o600});
await writeEnv(envFile, values);
let base;
let cookie = '';
const report = {image, testedAt: new Date().toISOString(), limits: {cpus: 0.1, memoryBytes: 512 * 1024 * 1024, swapBytes: 0}, checks: [], resources: {}, renderDeployed: false};
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
function recordCheck(message) { report.checks.push(message); console.log(`[OK] ${message}`); }
async function refreshBase() {
  const port = (await docker('port', name, '10000/tcp')).split(':').at(-1);
  base = `http://127.0.0.1:${port}`;
}
async function until(action, predicate, seconds = 120) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    try { const result = await action(); if (predicate(result)) return result; } catch { /* Startup may not have bound its port yet. */ }
    await pause(300);
  }
  throw new Error(`No se cumplió la condición de arranque en ${seconds} segundos.`);
}
function request(endpoint, {method = 'GET', body, headers = {}, anonymous = false, unfinishedBody = false} = {}) {
  return new Promise((resolve, reject) => {
    const call = httpRequest(`${base}${endpoint}`, {method, headers: {Host: 'piano.test', Origin: origin, ...(anonymous ? {} : {Cookie: cookie}), ...headers}}, incoming => {
      const chunks = [];
      incoming.on('data', chunk => chunks.push(chunk));
      incoming.on('error', reject);
      incoming.on('end', () => {
        const responseHeaders = new Headers();
        for (const [key,value] of Object.entries(incoming.headers)) if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(',') : value);
        resolve(new Response(Buffer.concat(chunks), {status: incoming.statusCode, headers: responseHeaders}));
        if (unfinishedBody) call.destroy();
      });
    });
    call.setTimeout(45_000, () => call.destroy(new Error('Tiempo de espera HTTP agotado.')));
    call.on('error', reject);
    if (unfinishedBody) call.flushHeaders();
    else call.end(body);
  });
}
async function login() {
  const response = await request('/api/access/login', {method: 'POST', anonymous: true, body: JSON.stringify({password}), headers: {'Content-Type': 'application/json'}});
  assert.equal(response.status, 200, 'El acceso con contraseña sintética debe funcionar.');
  const header = response.headers.get('set-cookie') ?? '';
  assert.ok(/HttpOnly/i.test(header) && /Secure/i.test(header) && /SameSite=Strict/i.test(header), 'La sesión debe conservar sus flags de seguridad.');
  return header.split(';')[0];
}
async function metrics() {
  const data = await docker('exec', name, 'node', '-e', "const f=require('fs');console.log(JSON.stringify({current:+f.readFileSync('/sys/fs/cgroup/memory.current','utf8'),peak:+f.readFileSync('/sys/fs/cgroup/memory.peak','utf8'),cpu:+f.readFileSync('/sys/fs/cgroup/cpu.stat','utf8').match(/usage_usec (\\d+)/)[1]}))");
  return JSON.parse(data);
}
async function browserPractice() {
  // AudioWorklet module requests can bypass Playwright's context.route. Use a
  // real loopback reverse proxy instead of a fictitious routed HTTPS origin.
  // Chromium treats localhost as a secure context, including Secure cookies;
  // no certificate check, auth rule or production header is disabled.
  let heavyRequests = 0;
  const proxy = createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url, origin);
      if (url.pathname.startsWith('/api/audio/') || url.pathname === '/api/scores/convert') heavyRequests++;
      const chunks=[];
      for await (const chunk of incoming) chunks.push(chunk);
      const headers={...incoming.headers, host:'piano.test'};
      if (headers.origin) headers.origin=origin;
      const response=await request(url.pathname+url.search,{method:incoming.method,body:chunks.length?Buffer.concat(chunks):undefined,headers,anonymous:true});
      const responseHeaders=Object.fromEntries(response.headers);
      delete responseHeaders['transfer-encoding'];
      outgoing.writeHead(response.status,responseHeaders);
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {outgoing.writeHead(502);outgoing.end('Proxy de prueba no disponible.');}
  });
  await new Promise((resolve,reject)=>{proxy.once('error',reject);proxy.listen(0,'127.0.0.1',resolve);});
  const browserOrigin=`http://localhost:${proxy.address().port}`;
  const browser = await chromium.launch({headless: true});
  try {
    const context = await browser.newContext({viewport: {width: 1366, height: 768}});
    const split = cookie.indexOf('=');
    await context.addCookies([{name: cookie.slice(0, split), value: cookie.slice(split + 1), url: browserOrigin, httpOnly: true, secure: true, sameSite: 'Strict'}]);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => {
      if (new URL(request.url()).pathname.startsWith('/audio/')) console.error('Audio module request failed:', new URL(request.url()).pathname, request.failure()?.errorText);
    });
    await page.goto(browserOrigin, {timeout: 120_000});
    assert.equal(await page.evaluate(()=>window.isSecureContext),true);
    await page.getByText('Página 1 de 5', {exact: false}).waitFor();
    const policy=(await request('/')).headers.get('permissions-policy');
    assert.ok(policy?.includes('microphone=(self)') && policy.includes('midi=(self)') && policy.includes('camera=()'));
    for(const asset of ['/audio/live-pitch-worker.mjs','/audio/live-pitch-engine.mjs','/audio/microphone-capture.worklet.js']) {
      const response=await request(asset);
      assert.equal(response.status,200);assert.ok(/javascript/.test(response.headers.get('content-type')??''));
      assert.ok(!(await response.text()).trimStart().startsWith('<'));
      assert.equal((await request(asset,{anonymous:true})).status,307);
    }
    await page.evaluate(async()=>{
      await new Promise((resolve,reject)=>{
        const worker=new Worker('/audio/live-pitch-worker.mjs?v=1',{type:'module'});
        const timer=setTimeout(()=>{worker.terminate();reject(new Error('Worker privado no respondió'));},15000);
        worker.onerror=()=>{clearTimeout(timer);worker.terminate();reject(new Error('Worker privado falló'));};
        worker.onmessage=event=>{if(event.data.type==='ready'){clearTimeout(timer);worker.terminate();resolve(true);}};
        worker.postMessage({type:'init',generation:1,sampleRate:48000});
      });
      const audio=new AudioContext();
      try {await audio.audioWorklet.addModule('/audio/microphone-capture.worklet.js?v=1');}
      finally {await audio.close();}
    });
    recordCheck('Acceso privado: módulos JavaScript autenticados, Worker real y AudioWorklet cargados en web-only; micrófono propio permitido.');

    assert.equal(await page.getByTestId('learning-song-card').count(), 20);
    await page.locator('[data-testid="learning-song-card"][data-song-id="learning-01-five-notes"]').getByRole('button', {name: 'Practicar', exact: true}).click();
    await page.locator('[data-testid="score-renderer"][data-render-state="ready"]').waitFor();
    assert.ok(await page.getByTestId('score-renderer').locator('svg path').count() > 0);
    assert.equal(await page.locator('[data-midi-note]').count(), 88);
    const position = await page.getByTestId('score-position').textContent();
    await page.screenshot({path: `${reportDirectory}/score-1366.png`});
    await page.getByRole('button', {name: 'Mostrar ajustes', exact: true}).click();
    await page.getByRole('tab', {name: 'Vista', exact: true}).click();
    await page.getByRole('button', {name: 'Clásica', exact: true}).click();
    await page.getByRole('button', {name: 'Ocultar ajustes', exact: true}).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('canvas')).some(canvas => canvas.cascadeMetrics?.visibleBars > 0));
    assert.equal(await page.getByTestId('score-position').textContent(), position);
    assert.equal(await page.locator('[data-midi-note]').count(), 88);
    await page.screenshot({path: `${reportDirectory}/cascade-1366.png`});
    await page.getByRole('button', {name: 'Volver a Biblioteca', exact: true}).click();
    await page.getByRole('button', {name: 'Crear partitura', exact: true}).click();
    await page.getByLabel('Archivo de partitura', {exact: true}).waitFor({state: 'attached'});
    assert.equal(await page.getByLabel('Archivo de partitura', {exact: true}).getAttribute('accept'), '.musicxml,.xml,.mxl');
    await page.getByLabel('Archivo de partitura', {exact: true}).setInputFiles({name: 'invalid.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nsynthetic unavailable scan')});
    await page.getByRole('alert').filter({hasText: 'Convierte PDF'}).waitFor();
    assert.equal(heavyRequests, 0, 'Crear y el rechazo PDF no deben consultar ni subir a motores deshabilitados.');
    const xml = await readFile('public/scores/do-re-mi.musicxml');
    await page.getByLabel('Archivo de partitura', {exact: true}).setInputFiles({name: 'original-do-re-mi.musicxml', mimeType: 'application/xml', buffer: xml});
    await page.getByRole('button', {name: 'Guardar y revisar partitura', exact: true}).click();
    await page.getByRole('status').filter({hasText: 'Pendiente de revisión'}).waitFor();
    await page.getByRole('button', {name: 'Partitura', exact: true}).click();
    await page.locator('[data-testid="score-renderer"][data-render-state="ready"]').waitFor();
    assert.ok(await page.getByTestId('score-renderer').locator('svg path').count() > 0);
    await page.getByRole('button', {name: 'Volver a Biblioteca', exact: true}).click();
    await page.getByRole('button', {name: 'Crear partitura', exact: true}).click();
    const zip = new JSZip();
    zip.file('META-INF/container.xml', '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>');
    zip.file('score.musicxml', xml);
    await page.getByLabel('Archivo de partitura', {exact: true}).setInputFiles({name: 'original-do-re-mi.mxl', mimeType: 'application/vnd.recordare.musicxml', buffer: await zip.generateAsync({type: 'nodebuffer'})});
    await page.getByRole('button', {name: 'Guardar y revisar partitura', exact: true}).click();
    await page.getByRole('status').filter({hasText: 'Pendiente de revisión'}).waitFor();
    await page.getByRole('button', {name: 'Partitura', exact: true}).click();
    await page.locator('[data-testid="score-renderer"][data-render-state="ready"]').waitFor();
    assert.ok(await page.getByTestId('score-renderer').locator('svg path').count() > 0);
    assert.equal(heavyRequests, 0);
    assert.equal(errors.length, 0, 'Chromium no debe presentar errores JavaScript.');
    report.browser = {viewport: '1366x768', cataloguePages: 5, firstSong: 'learning-01-five-notes', notation: true, cascade: true, keys: 88, xmlImport: true, mxlImport: true, pdfBlockedBeforeUpload: true, heavyRequests, javaScriptErrors: errors.length, physicalMidiTested: false};
    recordCheck('Chromium real: catálogo 100, OSMD, cascada, 88 teclas, importación XML/MXL local y PDF rechazado antes de subir.');
  } finally { await browser.close();
    await new Promise(resolve=>proxy.close(resolve)); }
}
try {
  for (const key of ['PIANO_ACCESS_PASSWORD_HASH', 'PIANO_SESSION_SECRET', 'PIANO_PUBLIC_ORIGIN']) {
    const invalid = {...values}; delete invalid[key];
    const file = path.join(temporary, `missing-${key}.env`);
    await writeEnv(file, invalid);
    let failed = false;
    const invalidName = `${name}-missing-${invalidNames.length}`;
    invalidNames.push(invalidName);
    try { await execute('docker', ['run', '--rm', '--name', invalidName, '--env-file', file, image], {timeout: 30_000, maxBuffer: 2 * 1024 * 1024}); }
    catch (error) {
      failed = Number.isInteger(error.code) && error.code !== 0;
      const output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      assert.ok(!output.includes(password) && !output.includes(values.PIANO_ACCESS_PASSWORD_HASH) && !output.includes(values.PIANO_SESSION_SECRET), 'Los errores no pueden revelar credenciales.');
      assert.ok(output.includes('acceso personal') || output.includes(key), 'El arranque debe explicar la configuración de acceso inválida.');
    }
    assert.ok(failed, 'El contenedor debe rechazar la configuración incompleta.');
  }
  recordCheck('Tres configuraciones incompletas rechazadas al arrancar sin mostrar secretos.');
  const started = performance.now();
  await docker('run', '--detach', '--name', name, '--cpus', '0.1', '--memory', '512m', '--memory-swap', '512m', '--env-file', envFile, '--publish', '127.0.0.1::10000', image);
  await rm(envFile);
  report.imageId = await docker('inspect', '--format', '{{.Image}}', name);
  await refreshBase();
  await until(async () => (await request('/api/health', {anonymous: true})).status, status => status === 200);
  report.resources.startupSeconds = +((performance.now() - started) / 1000).toFixed(2);
  assert.equal(await docker('exec', name, 'id', '-u'), '10001');
  await docker('exec', name, 'sh', '-c', 'for tool in python python3 ffmpeg ffprobe java Audiveris; do if command -v "$tool" >/dev/null 2>&1; then exit 1; fi; done; test ! -e /opt/audio-venv; test ! -e /opt/omr');
  recordCheck('Perfil no privilegiado inicia en 0.1 CPU/512 MiB sin Python, FFmpeg, Java ni Audiveris.');
  for (const endpoint of ['/api/access/status', '/api/audio/jobs', '/api/scores/convert', '/api/feedback']) {
    const response = await request(endpoint, {anonymous: true, method: endpoint.endsWith('convert') ? 'POST' : 'GET'});
    assert.equal(response.status, 401);
  }
  const home = await request('/', {anonymous: true});
  assert.equal(home.status, 307);
  assert.equal(home.headers.get('location'), `${origin}/access`);
  recordCheck('Interfaz y endpoints privados rechazan acceso sin sesión.');
  cookie = await login();
  const status = await request('/api/access/status');
  assert.equal(status.status, 200);
  const capabilities = await status.json();
  assert.equal(capabilities.private, true);
  assert.deepEqual(capabilities.serverFeatures, {audio: false, omr: false});
  recordCheck('Login real y cookie Secure/HttpOnly/SameSite; capacidades audio y OMR desactivadas.');
  assert.equal((await request('/api/audio/sources', {method: 'POST', headers: {Origin: 'https://other.test'}})).status, 403);
  recordCheck('CSRF rechazado antes de procesar una carga.');
  await docker('exec', name, 'node', '-e', 'if (process.env.OPENAI_API_KEY) process.exit(1)');
  const feedbackConfigurationResponse = await request('/api/feedback');
  assert.equal(feedbackConfigurationResponse.status, 200);
  assert.equal(feedbackConfigurationResponse.headers.get('cache-control'), 'no-store');
  const feedbackConfiguration = await feedbackConfigurationResponse.json();
  assert.equal(feedbackConfiguration.configured, false);
  assert.equal(typeof feedbackConfiguration.model, 'string');
  const feedbackFixture = await readFile('src/features/feedback/domain/feedback-smoke-request.json');
  const unavailableFeedback = await request('/api/feedback', {method: 'POST', body: feedbackFixture, headers: {'Content-Type': 'application/json', 'X-Piano-Feedback': '1'}});
  assert.equal(unavailableFeedback.status, 503);
  assert.equal((await unavailableFeedback.json()).code, 'NOT_CONFIGURED');
  assert.equal((await request('/api/health', {anonymous: true})).status, 200);
  recordCheck('Feedback opcional sin clave: GET privado informa sin configurar; POST válido responde 503 sin impedir salud ni práctica.');
  for (const scenario of [
    {anonymous: true, expected: 401, origin},
    {anonymous: false, expected: 403, origin: 'https://other.test'},
    {anonymous: false, expected: 413, origin},
  ]) {
    const response = await request('/api/feedback', {method: 'POST', anonymous: scenario.anonymous, unfinishedBody: true, headers: {Origin: scenario.origin, 'Content-Length': '100000000', 'Content-Type': 'application/json', 'X-Piano-Feedback': '1'}}).catch(() => {throw new Error('Feedback debe rechazar sesión/origen/tamaño antes de esperar su cuerpo.');});
    assert.equal(response.status, scenario.expected);
  }
  recordCheck('Feedback rechaza cuerpos pendientes con 401/403/413 antes de recibir datos; sesión y origen siguen protegidos.');
  const included = (await readdir('public/scores/learning')).filter(file => file.endsWith('.musicxml'));
  assert.equal(included.length, 100);
  for (const file of included) {
    const response = await request(`/scores/learning/${file}`);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes('score-partwise'));
  }
  recordCheck('Las 100 partituras MusicXML se sirven desde la imagen real.');
  await browserPractice();
  const before = await metrics();
  const burstStarted = performance.now();
  const [latencies] = await Promise.all([
    Promise.all(Array.from({length: 10}, async () => {
      const begin = performance.now();
      assert.equal((await request('/api/health', {anonymous: true})).status, 200);
      return performance.now() - begin;
    })),
    login(),
    login(),
  ]);
  const after = await metrics();
  report.resources.concurrent = {healthRequests: 10, logins: 2, elapsedSeconds: +((performance.now() - burstStarted) / 1000).toFixed(2), maxHealthMs: +Math.max(...latencies).toFixed(1), cpuSeconds: +((after.cpu - before.cpu) / 1e6).toFixed(2)};
  assert.ok(Math.max(...latencies) < 5000);
  assert.ok(after.peak < report.limits.memoryBytes);
  report.resources.peakMiB = +(after.peak / 2 ** 20).toFixed(1);
  report.resources.memoryMeasurement = 'cgroup v2 memory.peak; includes web, supervisor and page cache; Chromium runs outside the container.';
  recordCheck('Diez consultas de salud y dos logins concurrentes bajo límites gratuitos sin OOM.');
  await docker('stop', '--time', '25', name);
  assert.equal(await docker('inspect', '--format', '{{.State.OOMKilled}}', name), 'false');
  await docker('start', name);
  await refreshBase();
  await until(async () => (await request('/api/health', {anonymous: true})).status, value => value === 200);
  assert.equal((await request('/api/access/status')).status, 200);
  recordCheck('Reinicio conserva configuración y validez de sesión sin disco ni base de datos.');
  for (const endpoint of ['/api/audio/sources', '/api/scores/convert']) {
    for (const scenario of [
      {anonymous: true, expected: 401, origin},
      {anonymous: false, expected: 403, origin: 'https://other.test'},
      {anonymous: false, expected: 503, origin},
    ]) {
      const response = await request(endpoint, {method: 'POST', anonymous: scenario.anonymous, unfinishedBody: true, headers: {Origin: scenario.origin, 'Content-Length': '100000000', 'Content-Type': 'application/octet-stream', 'X-Piano-Import': '1'}}).catch(() => { throw new Error(`${endpoint}: el perfil web debe rechazar la carga antes de esperar su cuerpo.`); });
      assert.equal(response.status, scenario.expected, 'Debe conservar auth/CSRF y rechazar antes de recibir el cuerpo de la carga.');
    }
  }
  recordCheck('Cargas con cuerpo pendiente reciben 401/403/503 según sesión y origen, antes de leer los datos.');
  const logs = await docker('logs', name);
  assert.ok(!logs.includes(password) && !logs.includes(values.PIANO_ACCESS_PASSWORD_HASH) && !logs.includes(values.PIANO_SESSION_SECRET), 'Los logs no pueden revelar secretos.');
  report.passed = report.checks.length;
  await writeFile(`${reportDirectory}/report.json`, JSON.stringify(report, null, 2), {mode: 0o600});
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.failure = error.message;
  await writeFile(`${reportDirectory}/partial-report.json`, JSON.stringify(report, null, 2), {mode: 0o600});
  console.error(`Comprobación no completada: ${error.message}`);
  process.exitCode = 1;
} finally {
  await docker('rm', '--force', name).catch(() => {});
  for (const invalidName of invalidNames) await docker('rm', '--force', invalidName).catch(() => {});
  await rm(temporary, {recursive: true, force: true});
}
