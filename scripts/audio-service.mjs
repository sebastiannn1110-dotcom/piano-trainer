import { spawn } from "node:child_process";
import path from "node:path";
const python = path.join(process.cwd(), ".tools/audio-venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const child = spawn(python, [process.argv.includes("--e2e-fixture") ? "services/audio/e2e_server.py" : "services/audio/server.py"], { stdio: "inherit", shell: false });
child.on("exit", code => { process.exitCode = code ?? 1; });
child.on("error", () => { console.error("Instala el motor con npm run setup:audio."); process.exitCode = 1; });
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGINT"));
