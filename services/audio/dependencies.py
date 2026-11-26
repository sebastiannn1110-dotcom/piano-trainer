"""Read-only checks, shared by the worker and audio:doctor. No network or installs."""
import hashlib
import importlib.metadata
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
BIN = ROOT / ".tools/audio-bin"
MODEL_SHA256 = "2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec"


def executable(name):
    configured = os.environ.get("PIANO_" + name.upper())
    if configured:
        return str(Path(configured).expanduser().resolve())
    local = BIN / (name + (".exe" if os.name == "nt" else ""))
    if local.is_file():
        return str(local)
    found = shutil.which(name)
    if found:
        return found
    if name == "ffmpeg":
        try:
            import imageio_ffmpeg
            return imageio_ffmpeg.get_ffmpeg_exe()
        except ImportError:
            pass
    return str(local)


def package(name):
    try:
        return importlib.metadata.version(name)
    except importlib.metadata.PackageNotFoundError:
        return None


def diagnose(data=None):
    checks = {}
    for name in ("ffmpeg", "ffprobe", "deno"):
        path = executable(name)
        try:
            output = subprocess.run([path, "-version" if name != "deno" else "--version"], capture_output=True, text=True, timeout=8, check=True).stdout.splitlines()[0]
            checks[name] = {"ok": True, "path": path, "version": output}
        except (OSError, subprocess.SubprocessError, IndexError):
            checks[name] = {"ok": False, "path": path, "fix": f"Ejecuta npm run audio:setup o configura PIANO_{name.upper()} con la ruta absoluta al ejecutable."}
    deno = checks["deno"]
    if deno["ok"]:
        try:
            deno["ok"] = tuple(map(int, deno["version"].split()[1].split("."))) >= (2, 3, 0)
        except ValueError:
            deno["ok"] = False
        if not deno["ok"]:
            deno["fix"] = "Deno debe ser >=2.3.0. Ejecuta npm run audio:setup."
    checks["yt-dlp"] = {"ok": package("yt-dlp") == "2026.11.23", "version": package("yt-dlp"), "path": sys.executable, "fix": "Ejecuta npm run audio:setup (módulo en el Python del worker; no depende del PATH)."}
    checks["yt-dlp-ejs"] = {"ok": package("yt-dlp-ejs") == "0.8.0", "version": package("yt-dlp-ejs"), "fix": "Ejecuta npm run audio:setup para instalar EJS compatible con yt-dlp."}
    spec = importlib.util.find_spec("basic_pitch")
    model = Path(spec.origin).parent / "saved_models/icassp_2022/nmp.onnx" if spec and spec.origin else None
    model_ok = bool(model and model.is_file() and hashlib.sha256(model.read_bytes()).hexdigest() == MODEL_SHA256)
    # An import in this same interpreter detects missing native runtime libraries too.
    runtime = subprocess.run([sys.executable, "-B", "-c", "import onnxruntime,librosa,numpy,soundfile"], capture_output=True, timeout=20)
    checks["transcription"] = {"ok": model_ok and runtime.returncode == 0, "version": package("basic-pitch"), "runtime": package("onnxruntime"), "fix": "Ejecuta npm run audio:setup para reparar Basic Pitch/ONNX y el modelo."}
    directory = Path(data or os.environ.get("PIANO_AUDIO_DATA", ROOT / ".local/audio"))
    ancestor = directory
    while not ancestor.exists() and ancestor != ancestor.parent:
        ancestor = ancestor.parent
    checks["temporaryDirectory"] = {"ok": ancestor.is_dir() and os.access(ancestor, os.W_OK | os.X_OK), "path": str(directory), "fix": "Configura PIANO_AUDIO_DATA en un directorio escribible."}
    required = ("yt-dlp", "yt-dlp-ejs", "deno", "ffmpeg", "ffprobe", "temporaryDirectory")
    missing = [key for key in required if not checks[key]["ok"]]
    return {"provider": "yt-dlp", "implemented": True, "configured": True, "available": not missing,
            "status": "Disponible" if not missing else "Falta una dependencia", "missing": missing,
            "checks": checks, "python": sys.version.split()[0], "workerPython": sys.executable,
            "access": "Se comprueba para cada fuente", "permission": "La disponibilidad técnica no acredita derechos sobre la fuente."}


if __name__ == "__main__":
    report = diagnose()
    print(json.dumps(report, ensure_ascii=False, indent=2))
    sys.exit(0 if report["available"] and report["checks"]["transcription"]["ok"] else 1)
