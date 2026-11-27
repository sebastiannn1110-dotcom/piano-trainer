"""Regressions for actual error loss/misclassification and the HTTP relay boundary."""
from contextlib import contextmanager
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen
import uuid

from test_service import server
from media_errors import MediaError, classify, redact
from media_worker import AudioRelay, media_headers, resolve
from provider import YouTubeProvider


class DiagnosticTest(unittest.TestCase):
    def source(self):
        with patch.object(server.ACQUISITIONS, "submit"):
            return server.create_source({"url": "https://youtu.be/" + uuid.uuid4().hex[:11]})

    def test_classification_uses_specific_evidence(self):
        cases = [
            ("HTTP Error 403: Forbidden", "HTTP_FORBIDDEN"),
            ("Requested format is not available", "PROVIDER_INCOMPATIBLE"),
            ("No video formats found", "PROVIDER_INCOMPATIBLE"),
            ("signature challenge failed", "PROVIDER_INCOMPATIBLE"),
            ("Sign in to confirm you're not a bot", "SOURCE_RESTRICTED"),
            ("Private video", "SOURCE_RESTRICTED"),
            ("The web client only works when logged-in", "SOURCE_RESTRICTED"),
            ("not made this video available in your country", "SOURCE_RESTRICTED"),
            ("Video is unavailable", "SOURCE_UNAVAILABLE"),
            ("[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed", "NETWORK_TLS"),
            (socket.gaierror(-2, "Name or service not known"), "NETWORK_DNS"),
            (ConnectionResetError("Connection reset by peer"), "NETWORK_TRANSIENT"),
            (subprocess.TimeoutExpired("ffmpeg", 185), "NETWORK_TRANSIENT"),
            ("HTTP 503 Service Unavailable", "HTTP_SERVER_ERROR"),
            ("HTTP 429 Too Many Requests", "RATE_LIMITED"),
            ("HTTP 404 Not Found", "HTTP_ERROR"),
            ("DRM protected", "DRM_PROTECTED"),
            (FileNotFoundError("ffmpeg missing"), "PROVIDER_CONFIGURATION"),
            ("No supported JavaScript runtime", "PROVIDER_CONFIGURATION"),
            ("Invalid data found when processing input", "INVALID_AUDIO"),
            ("unexplained id 429502503504", "PROVIDER_FAILED"),
        ]
        for detail, code in cases:
            with self.subTest(detail=detail):
                error = classify(detail, phase="download")
                self.assertEqual(error.code, code)
                self.assertEqual(error.diagnostic["detail"], str(detail))
                self.assertEqual(error.diagnostic["phase"], "download")
        self.assertEqual(classify("Sign in to confirm you're not a bot").diagnostic["restriction"], "bot-verification")

    def test_long_worker_error_survives_process_json_and_source_record(self):
        source = self.source()
        payload = classify("HTTP 403 Forbidden", phase="download", httpStatus=403, host="cdn.example.org", formatId="251").payload()
        payload["detail"] = "HTTP 403 Forbidden " + "x" * 1800 + " https://cdn.example.org/a?sig=secret"
        payload["diagnostic"]["warnings"] = ["w" * 500] * 6
        self.assertGreater(len(json.dumps(payload)), 2000)
        with tempfile.TemporaryDirectory() as directory:
            worker = Path(directory) / "media_worker.py"
            worker.write_text("import sys\nprint(" + repr(json.dumps(payload)) + ", file=sys.stderr)\nsys.exit(1)\n")
            class Provider:
                def resolve(self, url, run, progress):
                    return {"originalDuration": 12}
                def acquire(self, url, destination, fragment, run, progress):
                    return run([sys.executable, str(worker)], 10)
            with patch.object(server, "PROVIDER", Provider()): server.prepare_source(source["id"])
        stored = server.get(source["id"], "source")
        self.assertEqual(stored["errorCode"], "HTTP_FORBIDDEN")
        self.assertEqual(stored["lastCompletedStage"], "Metadatos resueltos")
        self.assertEqual(stored["diagnostic"]["httpStatus"], 403)
        self.assertEqual(stored["diagnostic"]["phase"], "download")
        evidence = json.loads((server.DATA / source["id"] / "diagnostic.txt").read_text())
        self.assertEqual(evidence["diagnostic"], stored["diagnostic"])
        self.assertNotIn("secret", json.dumps(evidence))
        with patch.object(server.ACQUISITIONS, "submit"):
            retried = server.source_action(source["id"], "retry", {})
        self.assertIsNone(retried["diagnostic"])

    def test_provider_launches_the_current_python(self):
        calls = []
        def run(args, timeout):
            calls.append(args)
            return b'{"originalDuration":12}', b""
        with patch.object(YouTubeProvider, "require_available"):
            provider = YouTubeProvider()
            provider.resolve("https://youtu.be/abcdefghijk", run, lambda *a, **k: None)
            provider.acquire("https://youtu.be/abcdefghijk", Path("unused.wav"), {"start": 0, "end": 12}, run, lambda *a, **k: None)
        self.assertTrue(all(args[0] == sys.executable for args in calls))

    def test_original_ytdlp_error_and_warnings_survive_resolution(self):
        import yt_dlp
        from yt_dlp.utils import DownloadError
        def fail(ydl, *a, **k):
            ydl.params["logger"].warning("JavaScript challenge failed https://example.org/?sig=secret")
            raise DownloadError("Requested format is not available")
        with patch.object(yt_dlp.YoutubeDL, "extract_info", fail), self.assertRaises(MediaError) as result:
            resolve("https://youtu.be/abcdefghijk")
        error = result.exception
        self.assertEqual(error.code, "PROVIDER_INCOMPATIBLE")
        self.assertEqual(error.diagnostic["detail"], "Requested format is not available")
        self.assertEqual(error.diagnostic["exceptionType"], "DownloadError")
        self.assertEqual(error.diagnostic["phase"], "metadata")
        self.assertIn("JavaScript challenge failed", error.diagnostic["warnings"][0])
        self.assertNotIn("secret", json.dumps(error.payload()))

    def test_redaction_and_header_contract(self):
        value = redact("HTTP 403 https://cdn.example/a?sig=secret\nCookie: session=secret\nAuthorization: Bearer secret\ntoken=secret")
        self.assertNotIn("secret", value)
        self.assertIn("HTTP 403", value)
        self.assertEqual(media_headers({"User-Agent": "extractor-agent", "Accept": "*/*", "Cookie": "secret", "Authorization": "secret", "Host": "private", "Range": "bytes=0-", "Accept-Language": "en\r\nCookie: secret"}),
                         {"User-Agent": "extractor-agent", "Accept": "*/*"})

    def test_http_relay_preserves_upstream_status_and_headers(self):
        class Response:
            status, reason = 403, "Forbidden"
        @contextmanager
        def upstream(url, headers):
            self.assertEqual(headers["User-Agent"], "extractor-agent")
            yield Response(), "https://edge.example.org/audio?sig=secret"
        with patch("media_worker.open_public", upstream), AudioRelay("https://cdn.example.org/a", False, {"User-Agent": "extractor-agent"}) as relay:
            with self.assertRaises(HTTPError) as failure: urlopen(relay.local_url, timeout=3)
            self.assertEqual(failure.exception.code, 502)
            failure.exception.close()
            self.assertEqual(relay.error.code, "HTTP_FORBIDDEN")
            self.assertEqual(relay.error.diagnostic["detail"], "HTTP 403 Forbidden")
            self.assertEqual(relay.error.diagnostic["host"], "edge.example.org")

    def test_upstream_connection_reset_is_not_swallowed_as_ffmpeg_disconnect(self):
        with patch("media_worker.open_public", side_effect=ConnectionResetError("Connection reset by peer")), AudioRelay("https://cdn.example.org/a", True) as relay:
            with self.assertRaises(HTTPError) as failure: urlopen(relay.local_url, timeout=3)
            failure.exception.close()
            self.assertEqual(relay.error.code, "NETWORK_TRANSIENT")
            self.assertEqual(relay.error.diagnostic["exceptionType"], "ConnectionResetError")


if __name__ == "__main__": unittest.main()
