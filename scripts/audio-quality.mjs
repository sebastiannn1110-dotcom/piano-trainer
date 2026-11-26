import { spawnSync } from "node:child_process";
import path from "node:path";
const python = path.join(process.cwd(), ".tools/audio-venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const result = spawnSync(python, ["services/audio/quality.py", ...process.argv.slice(2)], { stdio: "inherit", shell: false });
process.exitCode = result.status ?? 1;
