import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
const root = process.cwd();
const windows = process.platform === "win32";
const python = path.join(root, ".tools/audio-venv", windows ? "Scripts/python.exe" : "bin/python");
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", shell: false });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (!existsSync(python)) run(windows ? "python" : "python3", ["-m", "venv", ".tools/audio-venv"]);
// basic-pitch's legacy dependency metadata requests TensorFlow <2.16, incompatible
// with Python 3.12. The explicitly tested runtime here is ONNX CPU, not TensorFlow.
run(python, ["-m", "pip", "install", "--disable-pip-version-check", "--no-cache-dir", "--no-deps", "-r", "services/audio/requirements.lock.txt"]);
const verify = ["-c", "import hashlib,pathlib,basic_pitch,onnxruntime,imageio_ffmpeg; p=pathlib.Path(basic_pitch.__file__).parent/'saved_models/icassp_2022/nmp.onnx'; assert hashlib.sha256(p.read_bytes()).hexdigest()=='2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec'; print('Modelo verificado. FFmpeg:', imageio_ffmpeg.get_ffmpeg_version())"];
if (spawnSync(python, verify, { cwd: root, stdio: "pipe", shell: false }).status !== 0) {
  console.log("Reparando el paquete y el checkpoint oficial…");
  run(python, ["-m", "pip", "install", "--no-cache-dir", "--no-deps", "--force-reinstall", "basic-pitch==0.4.0"]);
}
run(python, verify);
run(python, ["-m", "pip", "install", "--disable-pip-version-check", "--no-cache-dir", "--no-deps", "-r", "services/audio/requirements-media.lock.txt"]);
run(python, ["scripts/setup-media.py"]);
run(python, ["-B", "services/audio/dependencies.py"]);
console.log("Instalación local completa. Inicia con npm run piano.");
