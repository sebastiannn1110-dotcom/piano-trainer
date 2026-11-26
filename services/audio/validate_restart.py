"""Opt-in Ubuntu process interruption test using the real service and CPU engine."""
import http.client
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]


def main():
    if os.name != "posix":
        raise RuntimeError("Esta comprobación de grupos de procesos está validada en Ubuntu.")
    with tempfile.TemporaryDirectory(prefix="piano-restart-") as directory:
        data = Path(directory)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        process = None

        def request(method, endpoint, body=None):
            payload = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else None
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            try:
                connection.request(method, endpoint, body=payload, headers={"Authorization": "Bearer " + (data / "token").read_text().strip(), "Content-Type": "application/json"})
                response = connection.getresponse()
                result = json.loads(response.read())
                if response.status >= 400:
                    raise RuntimeError(result)
                return result
            finally:
                connection.close()

        def until(action, predicate, seconds=30):
            deadline = time.monotonic() + seconds
            while time.monotonic() < deadline:
                try:
                    value = action()
                    if predicate(value):
                        return value
                except (OSError, http.client.HTTPException):
                    pass
                time.sleep(.05)
            raise TimeoutError("La etapa no terminó dentro del tiempo esperado.")

        def start():
            nonlocal process
            process = subprocess.Popen([sys.executable, str(ROOT / "services/audio/server.py")], cwd=ROOT,
                env={**os.environ, "PIANO_AUDIO_DATA": str(data), "PIANO_AUDIO_PORT": str(port)},
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            until(lambda: request("GET", "/health"), lambda health: health["ready"])

        def interrupt():
            nonlocal process
            if process is not None:
                # Only this dedicated service and its inference children belong to this group.
                os.killpg(process.pid, signal.SIGTERM)
                process.wait(timeout=10)
                process = None

        try:
            start()
            source = request("POST", "/sources?name=restart-test.wav", (ROOT / ".local/audio-quality/do-re-mi.wav").read_bytes())
            until(lambda: request("GET", f"/sources/{source['id']}"), lambda s: s["status"] == "ready")
            job = request("POST", "/jobs", {"sourceId": source["id"], "start": 0, "end": 4})
            active = until(lambda: request("GET", f"/jobs/{job['id']}"), lambda j: j["status"] == "running" and j["stage"] == "Transcribiendo notas")
            interrupt()
            start()
            recovered = request("GET", f"/jobs/{job['id']}")
            assert recovered["status"] == "interrupted", recovered
            assert (data / source["id"] / "input").is_file()
            request("POST", f"/jobs/{job['id']}/retry", {})
            result = until(lambda: request("GET", f"/jobs/{job['id']}"), lambda j: j["status"] == "completed", seconds=120)
            assert [note["midi"] for note in result["result"]["notes"]] == [60, 62, 64]
            assert len(request("GET", "/jobs")) == 1
            report = {"platform": sys.platform, "termination": "SIGTERM to isolated service process group while running",
                "stageBeforeStop": active["stage"], "recoveredStatus": recovered["status"], "retryStatus": result["status"], "notes": 3,
                "originalRetained": True, "jobsAfterRetry": 1, "engine": result["result"]["engine"]}
            (ROOT / ".local/audio-quality/restart.report.json").write_text(json.dumps(report, indent=2))
            print(json.dumps(report, indent=2))
        finally:
            interrupt()


if __name__ == "__main__":
    main()
