import { spawnSync } from "node:child_process";
import path from "node:path";
const python = path.join(process.cwd(), ".tools/audio-venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const modes = { service: ["-I", "-m", "unittest", "discover", "-s", "services/audio", "-p", "test_*.py"], remote: ["services/audio/validate_remote.py"] };
const args = modes[process.argv[2]];
if (!args) throw new Error("Usa service o remote.");
const result = spawnSync(python, args, { stdio: "inherit", shell: false });
process.exitCode = result.status ?? 1;
