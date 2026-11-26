"""Replaceable acquisition contract; independent of inference, SQLite and the library."""
import json
from pathlib import Path
import sys
from typing import Protocol

from dependencies import diagnose
from media_errors import MediaError

WORKER = Path(__file__).with_name("media_worker.py")


class AudioProvider(Protocol):
    def availability(self) -> dict: ...
    def resolve(self, url, run, progress) -> dict: ...
    def acquire(self, url, destination, fragment, run, progress) -> dict: ...
    # run owns cancellation of this operation and its child process group.


class YouTubeProvider:
    name = "yt-dlp"

    def availability(self):
        return diagnose()

    def require_available(self):
        report = self.availability()
        if not report["available"]:
            missing = ", ".join(report["missing"])
            raise MediaError("DEPENDENCY_MISSING", f"Falta una dependencia: {missing}. Ejecuta npm run audio:doctor y npm run audio:setup.", True)

    def resolve(self, url, run, progress):
        self.require_available()
        progress("Resolviendo vídeo", provider=self.name)
        output, _ = run([sys.executable, str(WORKER), "resolve", url], 75)
        return json.loads(output)

    def acquire(self, url, destination, fragment, run, progress):
        self.require_available()
        progress("Obteniendo audio", provider=self.name)
        output, _ = run([sys.executable, str(WORKER), "acquire", url, str(destination), str(fragment["start"]), str(fragment["end"])], 240)
        return json.loads(output)
