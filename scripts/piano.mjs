import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
const python = path.join(process.cwd(), ".tools/audio-venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
if (process.argv.includes("--production")) process.env.PIANO_LOCAL_ONLY = "1";
const children = [];
let stopping = false;
function stop() { if (stopping) return; stopping = true; for (const child of children) child.kill("SIGINT"); }
function launch(command, args) {
  const child = spawn(command, args, { stdio: "inherit", shell: false });
  children.push(child);
  child.on("error", error => { console.error(error.message); stop(); process.exitCode = 1; });
  child.on("exit", code => { if (!stopping) { process.exitCode = code ?? 1; stop(); } });
}
if (existsSync(python)) launch(python, ["services/audio/server.py"]);
else console.warn("Audio sin instalar: npm run setup:audio. La práctica seguirá disponible.");
launch(process.execPath, [...(process.argv.includes("--production") ? ["scripts/start-web.mjs"] : ["node_modules/next/dist/bin/next", "dev"]), "--hostname", "127.0.0.1"]);
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
