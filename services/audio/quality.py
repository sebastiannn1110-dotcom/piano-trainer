"""Original additive-synthesis fixtures, CC0. Acceptance frozen in docs before inference."""
import json
import math
from pathlib import Path
import subprocess
import sys
import wave
from array import array

ROOT = Path(__file__).resolve().parents[2]
DEST = ROOT / ".local/audio-quality"
CASES = {
    "do-re-mi": [(60, .5, 1), (62, 1.5, 2), (64, 2.5, 3)],
    "chord": [(60, .5, 1.5), (64, .5, 1.5), (67, .5, 1.5)],
    "melody-bass": [(48, .5, 2), (64, .5, 1), (67, 1.5, 2), (50, 2.5, 4), (65, 2.5, 3), (69, 3.5, 4)],
    "repeated": [(60, .5, .9), (60, 1.25, 1.65), (60, 2, 2.4)],
    "resonance": [(60, .5, 3.5)],
    "mixture": [(48, .5, 2), (64, .5, 1), (67, 1.5, 2)],
}


def fixtures():
    DEST.mkdir(parents=True, exist_ok=True)
    for name, notes in CASES.items():
        rate = 22050
        duration = max(end for _, _, end in notes) + 1
        samples = [0.] * int(duration * rate)
        for midi, start, end in notes:
            hz = 440 * 2 ** ((midi - 69) / 12)
            for i in range(int(start * rate), min(len(samples), int((end + .15) * rate))):
                t = i / rate - start
                envelope = min(1, t / .008) * math.exp(-.6 * t)
                if i / rate > end:
                    envelope *= math.exp(-40 * (i / rate - end))
                samples[i] += .2 * envelope * sum(math.sin(2 * math.pi * hz * h * t) / h ** 2 for h in range(1, 7))
        if name == "mixture":
            for i in range(len(samples)):
                t = i / rate
                samples[i] += .12 * math.sin(2 * math.pi * (180 + 30 * math.sin(4 * t)) * t)
                samples[i] += .15 * math.sin(2 * math.pi * 70 * t) * math.exp(-30 * (t % .5))
        pcm = array("h", [round(max(-.99, min(.99, s)) * 32767) for s in samples])
        with wave.open(str(DEST / f"{name}.wav"), "wb") as out:
            out.setparams((1, 2, rate, 0, "NONE", "not compressed"))
            out.writeframes(pcm.tobytes())
        (DEST / f"{name}.reference.json").write_text(json.dumps({"license": "CC0-1.0", "kind": "synthetic",
             "notes": [{"midi": m, "start": s, "end": e} for m, s, e in notes]}))


def compare(reference, detected):
    # Globally ascending distance, one-to-one same-pitch onset matching, fixed 100 ms.
    edges = sorted((abs(r["start"] - d["start"]), i, j) for i, r in enumerate(reference)
                   for j, d in enumerate(detected) if r["midi"] == d["midi"] and abs(r["start"] - d["start"]) <= .1)
    used_r, used_d, errors = set(), set(), []
    for distance, i, j in edges:
        if i not in used_r and j not in used_d:
            used_r.add(i)
            used_d.add(j)
            errors.append(distance)
    tp, fn, fp = len(used_r), len(reference) - len(used_r), len(detected) - len(used_d)
    return {"tp": tp, "fn": fn, "fp": fp, "f1": 2 * tp / max(1, 2 * tp + fn + fp),
            "meanOnsetErrorMs": 1000 * sum(errors) / max(1, len(errors))}


if __name__ == "__main__":
    fixtures()
    if "--fixtures-only" in sys.argv:
        sys.exit(0)
    report = {}
    for name in CASES:
        output = DEST / f"{name}.result.json"
        subprocess.run([sys.executable, str(ROOT / "services/audio/engine.py"), str(DEST / f"{name}.wav"), str(output)], check=True)
        result = json.loads(output.read_text())
        reference = json.loads((DEST / f"{name}.reference.json").read_text())["notes"]
        report[name] = {**compare(reference, result["notes"]), "detected": len(result["notes"]),
                        "elapsedSeconds": result["elapsedSeconds"], "peakRssMiB": result.get("peakRssMiB")}
    piano = [v for k, v in report.items() if k != "mixture"]
    tp, fn, fp = (sum(x[k] for x in piano) for k in ("tp", "fn", "fp"))
    report["acceptance"] = {"f1": 2 * tp / max(1, 2 * tp + fn + fp), "threshold": .8,
                            "passed": 2 * tp / max(1, 2 * tp + fn + fp) >= .8 and all(x["tp"] for x in piano)}
    (DEST / "report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))
    sys.exit(0 if report["acceptance"]["passed"] else 1)
