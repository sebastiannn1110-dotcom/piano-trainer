import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import unittest
from unittest.mock import patch
import uuid
import wave

from test_service import server
from dependencies import diagnose, executable
from media_errors import MediaError, classify, redact
from media_worker import public_dns_only
from provider import YouTubeProvider
from sources import normalize_url, MAX_BYTES, download


class ControlledProvider:
    def __init__(self, duration=4, data=None, failure=None):
        self.duration, self.data, self.failure = duration, data, failure
        self.acquired = 0

    def resolve(self, url, run, progress):
        if self.failure: raise self.failure
        return {"title": "Controlled source", "originalDuration": self.duration, "sourceId": "D-X1CwyQLYo"}

    def acquire(self, url, destination, fragment, run, progress):
        self.acquired += 1
        if self.failure: raise self.failure
        progress("Obteniendo audio")
        if self.data is not None:
            destination.write_bytes(self.data)
        else:
            with wave.open(str(destination), "wb") as audio:
                audio.setparams((1, 2, 22050, 0, "NONE", "not compressed"))
                audio.writeframes(bytes(round((fragment["end"] - fragment["start"]) * 22050) * 2))
        return {"offset": fragment["start"], "requestedFragment": fragment}


class YouTubeIntegrationTest(unittest.TestCase):
    def create(self):
        with patch.object(server.ACQUISITIONS, "submit"):
            return server.create_source({"url": "https://youtu.be/" + uuid.uuid4().hex[:11]})

    def test_radio_is_exactly_one_video_and_preserves_case_and_real_time(self):
        url = "https://www.youtube.com/watch?v=D-X1CwyQLYo&list=RDD-X1CwyQLYo&start_radio=1"
        value = normalize_url(url)
        self.assertEqual(value, {"kind": "youtube", "url": "https://www.youtube.com/watch?v=D-X1CwyQLYo", "suggestedStart": 0})
        self.assertEqual(normalize_url(url + "&t=1m20s")["suggestedStart"], 80)
        with patch.object(server.ACQUISITIONS, "submit") as submit:
            first = server.create_source({"url": url})
            second = server.create_source({"url": value["url"]})
            self.assertEqual(first["id"], second["id"])
            self.assertEqual(first["originalUrl"], url)
            self.assertEqual(submit.call_count, 1)
        with self.assertRaisesRegex(ValueError, "Selecciona un vídeo"):
            normalize_url("https://youtube.com/playlist?list=PL123")

    def test_missing_provider_reports_installation_not_authorization(self):
        with patch("provider.diagnose", return_value={"available": False, "missing": ["yt-dlp", "ffprobe"]}):
            with self.assertRaises(MediaError) as caught:
                YouTubeProvider().resolve("url", None, None)
        self.assertEqual(caught.exception.code, "DEPENDENCY_MISSING")
        self.assertIn("ffprobe", str(caught.exception))

    def test_worker_resolves_local_binaries_and_module_without_path(self):
        with patch.dict(os.environ, {"PATH": ""}):
            report = diagnose(server.DATA)
        self.assertTrue(report["available"], report)
        self.assertEqual(report["workerPython"], sys.executable)
        self.assertIn(".tools/audio-bin", report["checks"]["ffprobe"]["path"])
        with patch.dict(os.environ, {"PIANO_FFPROBE": "/missing probe with spaces"}):
            self.assertEqual(executable("ffprobe"), "/missing probe with spaces")
            self.assertFalse(diagnose(server.DATA)["checks"]["ffprobe"]["ok"])

    def test_real_decoded_audio_joins_same_transcription_contract(self):
        source = self.create()
        with patch.object(server, "PROVIDER", ControlledProvider()): server.prepare_source(source["id"])
        ready = server.get(source["id"], "source")
        self.assertEqual(ready["status"], "ready", ready)
        self.assertTrue((server.DATA / ready["localFile"]).is_file())
        self.assertGreater(ready["bytes"], 0)
        with patch.object(server.POOL, "submit") as submit:
            job = server.create_job({"sourceId": ready["id"], "start": 0, "end": 2})
        self.assertEqual(submit.call_args.args[0], server.process_job)
        self.assertEqual(job["source"]["kind"], "youtube")
        def failing(*_args, **_kwargs): raise ValueError("transcription failed")
        with patch.object(server, "run_child", side_effect=failing): server.process_job(job["id"])
        self.assertEqual(server.get(job["id"], "job")["status"], "failed")
        self.assertEqual(server.get(source["id"], "source")["status"], "ready")
        self.assertTrue((server.DATA / ready["localFile"]).exists())

    def test_html_empty_and_oversize_are_not_success_and_cleaned(self):
        for data, code in [(b"<html>200 OK</html>", "NOT_AUDIO"), (b"", "EMPTY_AUDIO")]:
            source = self.create()
            with patch.object(server, "PROVIDER", ControlledProvider(data=data)): server.prepare_source(source["id"])
            failed = server.get(source["id"], "source")
            self.assertEqual(failed["errorCode"], code)
            self.assertFalse((server.DATA / source["id"] / "input").exists())
            self.assertFalse((server.DATA / source["id"] / "audio.wav").exists())
        source = self.create()
        class Oversize(ControlledProvider):
            def acquire(self, url, destination, fragment, run, progress):
                with destination.open("wb") as out: out.truncate(MAX_BYTES + 1)
                return {}
        with patch.object(server, "PROVIDER", Oversize()): server.prepare_source(source["id"])
        self.assertEqual(server.get(source["id"], "source")["errorCode"], "TOO_LARGE")
        self.assertFalse((server.DATA / source["id"] / "input").exists())

    def test_long_source_selects_before_download_and_retains_offset(self):
        source = self.create(); provider = ControlledProvider(duration=1200)
        with patch.object(server, "PROVIDER", provider): server.prepare_source(source["id"])
        self.assertEqual(provider.acquired, 0)
        self.assertEqual(server.get(source["id"], "source")["status"], "awaiting_selection")
        with patch.object(server.ACQUISITIONS, "submit") as submit:
            for _ in range(2): server.source_action(source["id"], "acquire", {"start": 400, "end": 402})
            self.assertEqual(submit.call_count, 1)
        with patch.object(server, "PROVIDER", provider): server.prepare_source(source["id"])
        ready = server.get(source["id"], "source")
        self.assertEqual(ready["status"], "ready", ready)
        self.assertEqual(ready["offset"], 400)
        self.assertEqual(ready["originalDuration"], 1200)
        self.assertAlmostEqual(ready["duration"], 2)

    def test_restricted_source_has_specific_error_without_acquisition(self):
        source = self.create(); provider = ControlledProvider(failure=classify("Sign in to confirm you're not a bot"))
        with patch.object(server, "PROVIDER", provider): server.prepare_source(source["id"])
        self.assertEqual(provider.acquired, 0)
        self.assertEqual(server.get(source["id"], "source")["errorCode"], "SOURCE_RESTRICTED")
        self.assertNotIn("signed-secret", redact("https://host/video?sig=signed-secret"))

    def test_cancel_discards_late_audio_and_retry_is_single(self):
        source = self.create()
        class Late(ControlledProvider):
            def acquire(self, url, destination, fragment, run, progress):
                server.source_action(source["id"], "cancel", {})
                destination.write_bytes(b"late bytes")
                return {}
        with patch.object(server, "PROVIDER", Late()): server.prepare_source(source["id"])
        self.assertEqual(server.get(source["id"], "source")["status"], "cancelled")
        self.assertFalse((server.DATA / source["id"] / "input").exists())
        with patch.object(server.ACQUISITIONS, "submit") as submit:
            for _ in range(2): server.source_action(source["id"], "retry", {})
            self.assertEqual(submit.call_count, 1)
        server.recover_interrupted()
        self.assertEqual(server.get(source["id"], "source")["status"], "interrupted")

    def test_cancel_terminates_actual_process_and_does_not_publish(self):
        source = self.create(); errors = []
        def run():
            try: server.run_child(source["id"], [sys.executable, "-c", "import time; time.sleep(30)"], timeout=35)
            except MediaError as error: errors.append(error.code)
        thread = threading.Thread(target=run); thread.start()
        deadline = time.monotonic() + 5
        while source["id"] not in server.CHILDREN and time.monotonic() < deadline: time.sleep(.02)
        child = server.CHILDREN[source["id"]]
        server.source_action(source["id"], "cancel", {})
        thread.join(timeout=5)
        self.assertFalse(thread.is_alive())
        self.assertIsNotNone(child.poll())
        self.assertEqual(errors, ["CANCELLED"])

    def test_ytdlp_dns_rejects_private_addresses_and_preserves_public_results(self):
        for ip in ("127.0.0.1", "169.254.169.254", "::1"):
            with patch("socket.getaddrinfo", return_value=[(0, 0, 0, "", (ip, 443))]):
                with public_dns_only(), self.assertRaises(MediaError):
                    import socket
                    socket.getaddrinfo("www.youtube.com", 443)


if __name__ == "__main__": unittest.main()
