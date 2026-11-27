import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";

// One supervisor owns every process in the selected profile. In the full profile,
// a working web process cannot hide a failed Python service.
const root = process.cwd();
const profile = process.env.PIANO_SERVER_PROFILE ?? "full";
if (!["full", "web-only"].includes(profile)) throw new Error("PIANO_SERVER_PROFILE debe ser full o web-only.");
const data = process.env.PIANO_AUDIO_DATA ?? "/appdata/audio";
const temporary = process.env.TMPDIR ?? "/tmp/piano-trainer";
const port = Number(process.env.PORT ?? 10000);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PORT debe ser un puerto no privilegiado válido.");
let validPublicOrigin = false;
try {
  const origin = new URL(process.env.PIANO_PUBLIC_ORIGIN ?? "");
  validPublicOrigin = origin.protocol === "https:" && origin.pathname === "/" && !origin.search && !origin.hash && !origin.username && !origin.password;
} catch { /* The error below intentionally never prints environment contents. */ }
const invalidAccess = [];
if (!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(process.env.PIANO_ACCESS_PASSWORD_HASH ?? "")) invalidAccess.push("PIANO_ACCESS_PASSWORD_HASH");
if ((process.env.PIANO_SESSION_SECRET?.length ?? 0) < 32) invalidAccess.push("PIANO_SESSION_SECRET");
if (!validPublicOrigin) invalidAccess.push("PIANO_PUBLIC_ORIGIN");
if (process.env.PIANO_LOCAL_ONLY !== "1" && invalidAccess.length > 0) {
  // Names only: never include supplied values or URL parsing errors in logs.
  throw new Error(`Falta configurar el acceso personal de producción. Variables ausentes o inválidas: ${invalidAccess.join(", ")}. Consulta docs/RENDER.md.`);
}
if (process.env.RENDER && process.env.PIANO_LOCAL_ONLY === "1") throw new Error("El acceso local no está permitido en Render.");
if (profile === "full") {
  await mkdir(data, { recursive: true, mode: 0o700 });
  await mkdir(temporary, { recursive: true, mode: 0o700 });
  // Only remove this application's abandoned OMR directories on startup. Never
  // recursively delete persistent records, source files, or user library data.
  for (const entry of await readdir(temporary, { withFileTypes: true })) {
    if (entry.isDirectory() && /^piano-omr-[A-Za-z0-9]+$/.test(entry.name)) {
      await rm(path.join(temporary, entry.name), { recursive: true, force: true });
    }
  }
}
const children = new Map();
let stopping = false;
let failureCode = 0;
let killTimer;
function signalChild(child, signal) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== "ESRCH") throw error; }
}
function shutdown(code = 0) {
  failureCode = Math.max(failureCode, code);
  if (stopping) return;
  stopping = true;
  for (const [name, child] of children) signalChild(child, name === "audio" ? "SIGINT" : "SIGTERM");
  killTimer = setTimeout(() => {
    for (const child of children.values()) signalChild(child, "SIGKILL");
  }, 20_000);
  killTimer.unref();
  if (children.size === 0) process.exit(failureCode);
}
function launch(name, command, args, env = {}) {
  const child = spawn(command, args, { cwd: root, stdio: "inherit", detached: true,
    env: { ...process.env, NODE_ENV: "production", ...env } });
  children.set(name, child);
  child.once("error", () => { console.error(`No se pudo iniciar ${name}.`); shutdown(1); });
  child.once("exit", (code, signal) => {
    children.delete(name);
    if (!stopping) { console.error(`${name} terminó inesperadamente (${signal ?? code}).`); shutdown(1); }
    if (stopping && children.size === 0) { clearTimeout(killTimer); process.exit(failureCode); }
  });
  return child;
}
process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());
let ready = profile === "web-only";
if (profile === "full") {
  launch("audio", process.env.PIANO_PYTHON ?? "/opt/audio-venv/bin/python", ["-B", "services/audio/server.py"]);
  const deadline = Date.now() + 60_000;
  while (!ready && !stopping && Date.now() < deadline) {
    try {
      const token = (await readFile(path.join(data, "token"), "utf8")).trim();
      const response = await fetch(`http://127.0.0.1:${process.env.PIANO_AUDIO_PORT ?? 8766}/ready`, {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2500),
      });
      ready = response.ok && (await response.json()).ready === true;
    } catch { /* Python creates its token before listening. */ }
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
if (!ready) { console.error("El servicio de audio no completó el arranque."); shutdown(1); }
else if (!stopping) launch("web", process.execPath, ["server.js"], {
  HOSTNAME: process.env.PIANO_LOCAL_ONLY === "1" ? "127.0.0.1" : "0.0.0.0", PORT: String(port),
});
