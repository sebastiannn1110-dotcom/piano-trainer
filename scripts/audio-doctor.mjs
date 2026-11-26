import { spawnSync } from "node:child_process";
import path from "node:path";
const python = path.join(process.cwd(), ".tools/audio-venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const result = spawnSync(python, ["-B", "services/audio/dependencies.py"], { stdio: "inherit", shell: false, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
if (result.error) console.error("Falta el Python local del worker. Ejecuta npm run audio:setup.");
process.exitCode = result.status ?? 1;
