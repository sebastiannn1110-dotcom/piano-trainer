"""Pinned binary installation in the selected destination (default: .tools/audio-bin)."""
import hashlib
import io
import os
from pathlib import Path
import platform
import tarfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
DEST = Path(os.environ.get("PIANO_MEDIA_DEST", str(ROOT / ".tools/audio-bin")))
WINDOWS = platform.system() == "Windows"
if platform.machine().lower() not in {"x86_64", "amd64"} or platform.system() not in {"Linux", "Windows"}:
    raise SystemExit("Configura PIANO_FFMPEG, PIANO_FFPROBE y PIANO_DENO para esta arquitectura; el instalador automático admite Linux/Windows x64.")
TAG = "autobuild-2026-11-24-23-42"
FF = "ffmpeg-N-129278-g6e839cf771-" + ("win64-gpl.zip" if WINDOWS else "linux64-gpl.tar.xz")
ASSETS = [
    (f"https://github.com/yt-dlp/FFmpeg-Builds/releases/download/{TAG}/{FF}",
     "01a8911e8f4f4b2fb55ab4a6c953bb02a6597caa68c76ffedc8982cc5de4dc0d" if WINDOWS else "f2f0c0ea30be946cf8c7d47c07c960765f50f763b8f2059f963b420a05252391", {"ffmpeg", "ffprobe"}),
    ("https://github.com/denoland/deno/releases/download/v2.9.8/deno-x86_64-" + ("pc-windows-msvc.zip" if WINDOWS else "unknown-linux-gnu.zip"),
     "cba84b26e0df5ae7f74fc66b86a95b866872a86292ebd84fa1e959927edd93bf" if WINDOWS else "e890975bc2549807bbcc0b584ffafda72cc7c93349dd99c80483dd784f6c4609", {"deno"}),
]
DEST.mkdir(parents=True, exist_ok=True)
for url, digest, names in ASSETS:
    marker = DEST / (digest + ".sha256")
    targets = {name + (".exe" if WINDOWS else "") for name in names}
    if marker.exists() and all((DEST / name).is_file() for name in targets):
        continue
    print("Descargando", url.rsplit("/", 1)[-1], flush=True)
    with urllib.request.urlopen(url, timeout=60) as response:
        data = response.read(250 * 1024 * 1024 + 1)
    if len(data) > 250 * 1024 * 1024 or hashlib.sha256(data).hexdigest() != digest:
        raise SystemExit("La descarga no coincide con el SHA256 fijado. No se instalará.")
    found = set()
    if url.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for member in archive.namelist():
                name = member.rsplit("/", 1)[-1]
                if name in targets:
                    (DEST / name).write_bytes(archive.read(member)); found.add(name)
    else:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:xz") as archive:
            for member in archive:
                name = member.name.rsplit("/", 1)[-1]
                if name in targets and member.isfile():
                    (DEST / name).write_bytes(archive.extractfile(member).read()); found.add(name)
    if found != targets:
        raise SystemExit("El archivo oficial no contiene los ejecutables esperados.")
    for name in targets:
        (DEST / name).chmod(0o755)
    marker.write_text(digest + "\n")
print("FFmpeg, ffprobe y Deno instalados localmente.")
