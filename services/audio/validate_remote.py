"""Opt-in network validation; never part of offline regressions. Download through production adapter."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time
from sources import download

ROOT = Path(__file__).resolve().parents[2]
DEST = ROOT / ".local/audio-quality"
DEST.mkdir(parents=True, exist_ok=True)
URL = "https://upload.wikimedia.org/wikipedia/commons/9/97/Beethoven_Sonate_n14_1er_mvt.wav"
ATTRIBUTION = {
    "title": "Beethoven — Sonate n°14, 1er mouvement",
    "performer": "Dorian Pâquet (Hérisson grognon)",
    "recording": "Chavanne piano, June–July 2016",
    "page": "https://commons.wikimedia.org/wiki/File:Beethoven_Sonate_n14_1er_mvt.wav",
    "license": "CC BY-SA 4.0", "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0/",
    "modifications": "First 12 seconds, mono 22050 Hz for validation; transcription is an unreviewed automatic derivative.",
}
if __name__ == "__main__":
    started = time.monotonic()
    original = DEST / "real-piano-original.wav"
    resolved = download(URL, original)
    import imageio_ffmpeg
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error", "-i", str(original), "-t", "12", "-ac", "1", "-ar", "22050", "-y", str(DEST / "real-piano.wav")], check=True)
    subprocess.run([sys.executable, str(ROOT / "services/audio/engine.py"), str(DEST / "real-piano.wav"), str(DEST / "real-piano.result.json")], check=True)
    result = json.loads((DEST / "real-piano.result.json").read_text())
    report = {**ATTRIBUTION, "requestedUrl": URL, "resolvedUrl": resolved, "bytes": original.stat().st_size,
        "sha256": hashlib.sha256(original.read_bytes()).hexdigest(), "elapsedIncludingDownload": time.monotonic() - started,
        "engineElapsedSeconds": result["elapsedSeconds"], "peakRssMiB": result.get("peakRssMiB"),
        "detectedNotes": len(result["notes"]), "pitches": sorted({n["midi"] for n in result["notes"]}),
        "qualityStatus": "Smoke test only: no independently aligned performance reference, no F1 claim."}
    (DEST / "real-piano.report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))
