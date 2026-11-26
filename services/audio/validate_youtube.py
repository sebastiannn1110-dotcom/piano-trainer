"""Opt-in real provider validation. Explicit source and interval, durable local evidence."""
import argparse
import json
import os
from pathlib import Path
import time
import uuid

parser = argparse.ArgumentParser()
parser.add_argument("--url", required=True)
parser.add_argument("--start", type=float, required=True)
parser.add_argument("--end", type=float, required=True)
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
os.environ.setdefault("PIANO_AUDIO_DATA", str(root / ".local/audio-youtube-validation"))
import server  # noqa: E402
from sources import normalize_url
from dependencies import diagnose

source = {"id": uuid.uuid4().hex, **normalize_url(args.url), "originalUrl": args.url, "title": "Validación real YouTube",
          "status": "preparing", "stage": "Preparando importación", "requestedFragment": {"start": args.start, "end": args.end}}
(server.DATA / source["id"]).mkdir()
server.put(source, "source")
started = time.monotonic()
server.prepare_source(source["id"])
source = server.get(source["id"], "source")
report = {"test": "real-provider-no-fixture", "dependencies": diagnose(server.DATA), "source": source}
if source["status"] == "ready":
    job = server.create_job({"sourceId": source["id"], "start": 0, "end": source["duration"]})
    while job["status"] in {"queued", "running"} and time.monotonic() - started < 1100:
        time.sleep(1)
        job = server.get(job["id"], "job")
    report["job"] = job
report["elapsedSeconds"] = time.monotonic() - started
destination = root / ".local/audio-quality/youtube-real.json"
destination.parent.mkdir(parents=True, exist_ok=True)
destination.write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(json.dumps({"report": str(destination), "sourceStatus": source["status"], "code": source.get("errorCode"),
                  "bytes": source.get("bytes"), "duration": source.get("duration"), "jobStatus": report.get("job", {}).get("status"),
                  "notes": len(report.get("job", {}).get("result", {}).get("notes", []))}))
server.ACQUISITIONS.shutdown(wait=True)
server.POOL.shutdown(wait=True)
raise SystemExit(0 if report.get("job", {}).get("status") == "completed" else 1)
