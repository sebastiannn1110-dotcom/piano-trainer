"""Isolated yt-dlp adapter. Only explicit public single-item platform extractors, no credentials/config/plugins.

FFmpeg sees a one-resource loopback relay, never an untrusted URL or playlist.
The relay pins public DNS, revalidates redirects and bounds total bytes including seeks.
"""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import math
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit

from dependencies import executable
from media_errors import MediaError, classify, redact
from sources import MAX_BYTES, normalize_url, open_public


@contextmanager
def public_dns_only():
    original = socket.getaddrinfo
    def resolve(*args, **kwargs):
        addresses = original(*args, **kwargs)
        if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global or ipaddress.ip_address(a[4][0]).is_multicast for a in addresses):
            raise MediaError("UNSAFE_URL", "La fuente apunta a una red privada, reservada o local.")
        return addresses
    socket.getaddrinfo = resolve
    try:
        yield
    finally:
        socket.getaddrinfo = original


class QuietLogger:
    def __init__(self): self.messages = []
    def debug(self, _message): pass
    def warning(self, message):
        self.messages = [*self.messages, redact(message)[-500:]][-6:]
    def error(self, message): self.warning(message)


def media_headers(headers):
    # Preserve the extractor's noncredential request contract. Never forward cookies,
    # authorization, Host, proxy headers or untrusted Range/CRLF to the relay.
    allowed = {"user-agent", "accept", "accept-language", "sec-fetch-mode"}
    return {key: value for key, value in (headers or {}).items()
            if key.lower() in allowed and isinstance(value, str) and not any(c in value for c in "\r\n")}


def resolve(url):
    import yt_dlp
    from yt_dlp.extractor.youtube import YoutubeIE
    from yt_dlp.extractor.vimeo import VimeoIE
    from yt_dlp.extractor.soundcloud import SoundcloudIE
    normalized = normalize_url(url)
    extractors = {"youtube": YoutubeIE, "vimeo": VimeoIE, "soundcloud": SoundcloudIE}
    provider = "youtube" if normalized["kind"] == "youtube" else normalized.get("platform")
    if provider not in extractors:
        raise MediaError("UNSUPPORTED_SOURCE", "Se admiten vídeos individuales públicos de YouTube/Vimeo y pistas públicas de SoundCloud cuando ofrecen audio HTTP directo.")
    logger = QuietLogger()
    options = {"noplaylist": True, "playlistend": 1, "quiet": True,
               "logger": logger, "cachedir": False, "proxy": "", "socket_timeout": 20,
               "retries": 1, "extractor_retries": 1, "skip_download": True,
               "js_runtimes": {"deno": {"path": executable("deno")}}, "remote_components": set(),
               "format": "bestaudio[protocol=https][acodec!=none]/bestaudio[protocol=http][acodec!=none]/best[protocol=https][acodec!=none]/best[protocol=http][acodec!=none]"}
    try:
        with public_dns_only(), yt_dlp.YoutubeDL(options, auto_init=False) as ydl:
            ydl.add_info_extractor(extractors[provider]())
            info = ydl.extract_info(normalized["url"], download=False)
    except Exception as error:
        raise classify(error, phase="metadata", provider="yt-dlp", warnings=logger.messages) from error
    if not info or info.get("_type", "video") != "video" or (provider == "youtube" and info.get("id") != urlsplit(normalized["url"]).query[2:]):
        raise MediaError("NOT_SINGLE_VIDEO", "Selecciona un vídeo individual, no una lista.")
    if info.get("has_drm"):
        raise MediaError("DRM_PROTECTED", "La fuente está protegida con DRM. Esta operación no está permitida.")
    if info.get("availability") not in (None, "public", "unlisted"):
        availability = str(info["availability"])
        raise MediaError("SOURCE_RESTRICTED", f"La plataforma informa de acceso restringido: {availability}. No se utilizarán cuentas ni cookies.",
                         diagnostic={"phase": "metadata", "restriction": availability, "detail": f"availability={availability}"})
    if info.get("is_live") or info.get("live_status") in {"is_live", "is_upcoming", "post_live"}:
        raise MediaError("LIVE_UNSUPPORTED", "Espera a que la emisión tenga un archivo y una duración verificables.")
    duration = info.get("duration")
    if not isinstance(duration, (float, int)) or not math.isfinite(duration) or duration < .2:
        raise MediaError("UNKNOWN_DURATION", "No se pudo verificar la duración antes de adquirir el audio.")
    if duration > 7200:
        raise MediaError("SOURCE_TOO_LONG", "La fuente supera 2 horas. Usa un fragmento local autorizado; no se descargará la fuente completa.")
    media_url = info.get("url", "")
    if urlsplit(media_url).scheme not in {"http", "https"} or info.get("protocol") not in {"http", "https"}:
        raise MediaError("UNSUPPORTED_FORMAT", "La fuente no ofrece una pista HTTP de audio compatible; no se procesan manifiestos ni DRM.")
    metadata = {"sourceId": info["id"], "title": str(info.get("title") or "Fuente de plataforma")[:200],
                "originalDuration": duration, "estimatedBytes": info.get("filesize") or info.get("filesize_approx"),
                "sourceFormat": info.get("ext"), "formatId": info.get("format_id"), "protocol": info.get("protocol"), "license": info.get("license"),
                "platform": provider, "access": "metadata-resolved", "operation": "public-unprotected-media", "providerWarnings": logger.messages}
    return metadata, media_url, media_headers(info.get("http_headers"))


class AudioRelay:
    def __init__(self, url, partial, headers=None):
        self.url, self.partial = url, partial
        self.headers = media_headers(headers)
        self.bytes = 0
        self.error = None
        self.started = time.monotonic()
        self.lock = threading.Lock()
        token = secrets.token_urlsafe(32)
        relay = self
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args): pass
            def do_GET(self):
                if self.path != "/" + token:
                    self.send_error(404); return
                response_started = False
                try:
                    headers = dict(relay.headers)
                    requested = self.headers.get("Range")
                    if requested:
                        import re
                        if not re.fullmatch(r"bytes=\d+-\d*", requested):
                            raise MediaError("UNSAFE_RANGE", "Solicitud de fragmento no válida.")
                        headers["Range"] = requested
                    with open_public(relay.url, headers) as (response, final):
                        if response.status not in (200, 206):
                            raise classify(f"HTTP {response.status} {response.reason}", phase="download", httpStatus=response.status,
                                           host=urlsplit(final).hostname, exceptionType="HTTPResponse")
                        size = int(response.getheader("Content-Length", "0"))
                        if not relay.partial and size > MAX_BYTES:
                            raise MediaError("TOO_LARGE", "La pista supera 100 MB. Elige un fragmento menor.")
                        if relay.partial and requested not in (None, "bytes=0-") and response.status != 206:
                            raise MediaError("RANGE_UNSUPPORTED", "La fuente no permite obtener ese fragmento sin descargar el archivo completo.")
                        self.send_response(response.status)
                        for key in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"):
                            if value := response.getheader(key): self.send_header(key, value)
                        self.end_headers()
                        response_started = True
                        while chunk := response.read(64 * 1024):
                            with relay.lock:
                                relay.bytes += len(chunk)
                                if relay.bytes > MAX_BYTES:
                                    raise MediaError("TOO_LARGE", "La adquisición alcanzó 100 MB. Selecciona un fragmento menor.")
                            if time.monotonic() - relay.started > 180:
                                raise MediaError("STAGE_TIMEOUT", "La adquisición agotó el tiempo permitido.", True)
                            try:
                                self.wfile.write(chunk)
                            except (BrokenPipeError, ConnectionResetError):
                                return  # Only downstream disconnects are expected for a fragment.
                except Exception as error:
                    relay.error = classify(error, phase="download", host=urlsplit(relay.url).hostname)
                    if not response_started:
                        try: self.send_error(502, "Upstream acquisition failed")
                        except (BrokenPipeError, ConnectionResetError): pass
                    self.close_connection = True
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.local_url = f"http://127.0.0.1:{self.server.server_port}/{token}"

    def __enter__(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_args):
        self.server.shutdown(); self.server.server_close()


def acquire(url, destination, start, end):
    metadata, media_url, headers = resolve(url)
    duration = metadata["originalDuration"]
    if not all(math.isfinite(x) for x in (start, end)) or not 0 <= start < end <= duration or end - start > 180:
        raise MediaError("INVALID_FRAGMENT", "Elige un intervalo de hasta 180 segundos dentro del vídeo.")
    partial = start > 0 or end < duration
    if not partial and (metadata.get("estimatedBytes") or 0) > MAX_BYTES:
        raise MediaError("TOO_LARGE", "La pista supera 100 MB. Elige un fragmento menor.")
    with AudioRelay(media_url, partial, headers) as relay:
        command = [executable("ffmpeg"), "-nostdin", "-v", "error", "-rw_timeout", "20000000",
                   "-protocol_whitelist", "http,tcp", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,aac,wav,flac,ogg,avi",
                   "-ss", str(start), "-i", relay.local_url, "-t", str(end - start), "-map", "0:a:0",
                   "-vn", "-ac", "1", "-ar", "22050", "-threads", "2", "-fs", str(MAX_BYTES), "-f", "wav", "-y", str(destination)]
        context = {"provider": "yt-dlp", "formatId": metadata.get("formatId"), "protocol": metadata.get("protocol"), "warnings": metadata.get("providerWarnings", [])}
        try:
            result = subprocess.run(command, capture_output=True, timeout=185)
        except Exception as error:
            raise classify(relay.error or error, phase="decode", **context) from error
        if relay.error:
            raise relay.error.add_context(**context)
        if result.returncode:
            raise classify(result.stderr.decode(errors="replace"), phase="decode", exceptionType="FFmpegError", **context)
    return {**metadata, "access": "audio-acquired", "offset": start, "requestedFragment": {"start": start, "end": end}, "downloadedBytes": relay.bytes}


if __name__ == "__main__":
    try:
        if sys.argv[1] == "resolve":
            result, _, _ = resolve(sys.argv[2])
        elif sys.argv[1] == "acquire":
            result = acquire(sys.argv[2], Path(sys.argv[3]), float(sys.argv[4]), float(sys.argv[5]))
        else:
            raise MediaError("INVALID_OPERATION", "Operación no válida.")
        print(json.dumps(result))
    except Exception as exception:
        error = classify(exception, provider="yt-dlp")
        print(json.dumps(error.payload()), file=sys.stderr)
        sys.exit(1)
