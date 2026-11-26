"""Explicit Playwright-only composition. Production launchers never import this module."""
import shutil
import sys
import server
from media_errors import MediaError, classify


class FixtureProvider:
    def resolve(self, url, run, progress):
        if "abcdefghijk" in url:
            raise MediaError("SOURCE_RESTRICTED", "La fuente restringe el acceso. No se intentará eludir la restricción.")
        progress("Resolviendo vídeo", provider="controlled-e2e-fixture")
        if "Cancel" in url:
            run([sys.executable, "-c", "import time; time.sleep(20)"], 25)
        return {"title": "Fixture controlada · no es una descarga de YouTube", "sourceId": url.split("v=")[1], "originalDuration": 12 if "Http403Fail" in url else 240}

    def acquire(self, url, destination, fragment, run, progress):
        progress("Obteniendo audio", provider="controlled-e2e-fixture")
        if "Http403Fail" in url:
            raise classify("HTTP 403 Forbidden https://cdn.example.org/audio?sig=secret", phase="download", httpStatus=403, host="cdn.example.org", formatId="251")
        if fragment["end"] - fragment["start"] != 4:
            raise MediaError("FIXTURE_INTERVAL", "La prueba controlada usa exactamente cuatro segundos.")
        shutil.copyfile(server.ROOT / ".local/audio-quality/do-re-mi.wav", destination)
        return {"offset": fragment["start"], "requestedFragment": fragment}


if __name__ == "__main__":
    server.PROVIDER = FixtureProvider()
    server.serve()
