import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import wave
import subprocess

TEMP = tempfile.TemporaryDirectory()
os.environ["PIANO_AUDIO_DATA"] = TEMP.name
import server  # noqa: E402 - test storage must be selected before importing service
from sources import normalize_url, public_addresses, download
from media_errors import MediaError


class SourcesTest(unittest.TestCase):
    def test_youtube_forms_and_start(self):
        for url in ["https://youtu.be/abcdefghijk?t=1m20s", "https://www.youtube.com/watch?v=abcdefghijk&t=80", "https://youtube.com/shorts/abcdefghijk?start=80", "https://youtube.com/embed/abcdefghijk#t=80"]:
            self.assertEqual(normalize_url(url), {"kind": "youtube", "url": "https://www.youtube.com/watch?v=abcdefghijk", "suggestedStart": 80})

    def test_scheme_credentials_and_ports(self):
        for url in ["file:///etc/passwd", "ftp://example.com/a", "https://user:pass@example.com/a", "http://example.com:8080/audio", "http://example.com/\na"]:
            with self.assertRaises(ValueError): normalize_url(url)

    def test_private_reserved_ipv6_and_rebinding(self):
        for ip in ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.2", "::1", "::ffff:127.0.0.1", "fc00::1", "0.0.0.0", "224.0.0.1"]:
            with patch("sources.socket.getaddrinfo", return_value=[(0, 0, 0, "", (ip, 443))]):
                with self.assertRaises(ValueError): public_addresses("example.com", 443)
        with patch("sources.socket.getaddrinfo", return_value=[(0, 0, 0, "", ("1.1.1.1", 443)), (0, 0, 0, "", ("127.0.0.1", 443))]):
            with self.assertRaises(ValueError): public_addresses("rebind.example", 443)

    def test_redirect_to_private_is_revalidated(self):
        class Response:
            status = 302
            def getheader(self, _): return "http://127.0.0.1/private"
        class Connection:
            def request(self, *_a, **_k): pass
            def getresponse(self): return Response()
            def close(self): pass
        class Socket:
            def close(self): pass
        with patch("sources.public_addresses", side_effect=[["1.1.1.1"], MediaError("UNSAFE_URL", "private")]) as resolve, patch("sources.socket.create_connection", return_value=Socket()), patch("sources.http.client.HTTPConnection", return_value=Connection()):
            with self.assertRaisesRegex(ValueError, "private"): download("http://example.com/a", Path(TEMP.name) / "remote")
            self.assertEqual(resolve.call_count, 2)


class JobsTest(unittest.TestCase):
    def source(self, identity="a" * 32, content="hash"):
        folder = server.DATA / identity
        folder.mkdir(exist_ok=True)
        with wave.open(str(folder / "audio.wav"), "wb") as out:
            out.setparams((1, 2, 22050, 0, "NONE", "not compressed")); out.writeframes(bytes(22050 * 2 * 4))
        record = {"id": identity, "kind": "file", "title": "test", "status": "ready", "hash": content, "duration": 4, "stage": "ready"}
        server.put(record, "source")
        return record

    def test_content_fragment_engine_config_identity(self):
        a = self.source(); b = self.source("b" * 32)
        with patch.object(server.POOL, "submit"):
            first = server.create_job({"sourceId": a["id"], "start": 0, "end": 2})
            same = server.create_job({"sourceId": b["id"], "start": 0, "end": 2})
            fragment = server.create_job({"sourceId": a["id"], "start": 1, "end": 2})
            config = server.create_job({"sourceId": a["id"], "start": 0, "end": 2, "config": {"onset_threshold": .6}})
        self.assertEqual(first["id"], same["id"])
        self.assertEqual(len({first["id"], fragment["id"], config["id"]}), 3)

    def test_cancelled_job_never_publishes_late_result(self):
        source = self.source("c" * 32)
        with patch.object(server.POOL, "submit"):
            job = server.create_job({"sourceId": source["id"], "start": 0, "end": 3})
        def cancelled(identity, _args, timeout):
            server.update(identity, "job", status="cancelled")
            (server.DATA / identity / "result.json").write_text(json.dumps({"notes": [{"midi": 60}]}))
        with patch("server.run_child", side_effect=cancelled): server.process_job(job["id"])
        self.assertEqual(server.get(job["id"], "job")["status"], "cancelled")
        self.assertNotIn("result", server.get(job["id"], "job"))

    def test_empty_result_is_failure_and_keeps_fragment(self):
        source = self.source("d" * 32)
        with patch.object(server.POOL, "submit"):
            job = server.create_job({"sourceId": source["id"], "start": 0, "end": 1})
        def empty(identity, _args, timeout): (server.DATA / identity / "result.json").write_text('{"notes": []}')
        with patch("server.run_child", side_effect=empty): server.process_job(job["id"])
        self.assertEqual(server.get(job["id"], "job")["status"], "failed")
        self.assertTrue((server.DATA / job["id"] / "fragment.wav").exists())

    def test_invalid_fragment_and_mixture_rejected(self):
        source = self.source("e" * 32)
        for body in [{"start": -1, "end": 2}, {"start": 0, "end": float("nan")}, {"start": 0, "end": 6}, {"instruments": "mixture"}]:
            with self.assertRaises(ValueError): server.create_job({"sourceId": source["id"], **body})

    def test_restart_marks_running_as_interrupted_and_keeps_original(self):
        source = self.source("f" * 32)
        with patch.object(server.POOL, "submit"):
            job = server.create_job({"sourceId": source["id"], "start": .7, "end": 2.2})
        server.update(job["id"], "job", status="running")
        server.recover_interrupted()
        self.assertEqual(server.get(job["id"], "job")["status"], "interrupted")
        self.assertTrue((server.DATA / source["id"] / "audio.wav").exists())

    def test_real_format_decoding_and_video_without_audio(self):
        base = self.source("1" * 32)
        input_path = server.DATA / base["id"] / "audio.wav"
        codecs = {"wav": [], "mp3": ["-c:a", "libmp3lame"], "flac": ["-c:a", "flac"], "m4a": ["-c:a", "aac"], "aac": ["-c:a", "aac"], "mp4": ["-c:a", "aac"], "webm": ["-c:a", "libopus"]}
        for i, (extension, args) in enumerate(codecs.items()):
            identity = str(i + 2) * 32
            folder = server.DATA / identity; folder.mkdir(exist_ok=True)
            encoded = folder / f"encoded.{extension}"
            subprocess.run([server.ffmpeg(), "-v", "error", "-i", str(input_path), *args, "-y", str(encoded)], check=True)
            (folder / "input").write_bytes(encoded.read_bytes())
            server.put({"id": identity, "kind": "file", "title": f"test.{extension}", "status": "preparing", "stage": "preparing"}, "source")
            server.prepare_source(identity)
            source = server.get(identity, "source")
            self.assertEqual(source["status"], "ready", source)
            self.assertGreater(source["duration"], 3.9)
        identity = "9" * 32; folder = server.DATA / identity; folder.mkdir(exist_ok=True)
        subprocess.run([server.ffmpeg(), "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=16x16:d=1", "-an", "-f", "mp4", "-y", str(folder / "input")], check=True)
        server.put({"id": identity, "kind": "file", "title": "silent-video", "status": "preparing", "stage": "preparing"}, "source")
        server.prepare_source(identity)
        self.assertEqual(server.get(identity, "source")["status"], "failed")

    def test_real_engine_missing_corrupt_and_silent_input(self):
        from engine import BasicPitchEngine, DEFAULT_CONFIG
        source = self.source("0" * 32)
        audio = server.DATA / source["id"] / "audio.wav"
        with self.assertRaisesRegex(ValueError, "Modelo no instalado"):
            BasicPitchEngine(server.DATA / "missing.onnx").transcribe(audio, DEFAULT_CONFIG)
        corrupt = server.DATA / "corrupt.onnx"; corrupt.write_bytes(b"incomplete download")
        with self.assertRaisesRegex(ValueError, "Modelo incompleto"):
            BasicPitchEngine(corrupt).transcribe(audio, DEFAULT_CONFIG)
        with self.assertRaisesRegex(ValueError, "No se detectaron notas"):
            BasicPitchEngine().transcribe(audio, DEFAULT_CONFIG)


if __name__ == "__main__":
    unittest.main()
