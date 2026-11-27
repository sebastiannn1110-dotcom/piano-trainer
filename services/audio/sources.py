"""Remote source validation with DNS pinning, bounded redirects and downloads."""
import http.client
from contextlib import contextmanager
import ipaddress
import re
import socket
import ssl
import time
from urllib.parse import urlsplit, urlunsplit, parse_qs, urljoin
from media_errors import MediaError, classify

MAX_BYTES = 100 * 1024 * 1024
YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com"}


def normalize_url(raw):
    raw = raw.strip()
    if len(raw) > 4096 or any(ord(c) < 32 for c in raw):
        raise ValueError("El enlace no es válido.")
    u = urlsplit(raw)
    if u.scheme not in {"http", "https"} or not u.hostname or u.username or u.password:
        raise ValueError("Usa un enlace HTTP o HTTPS público, sin credenciales.")
    if u.port not in {None, 80, 443}:
        raise ValueError("El enlace usa un puerto no permitido.")
    host = u.hostname.lower().rstrip(".").encode("idna").decode("ascii")
    if host in YOUTUBE_HOSTS:
        query = parse_qs(u.query)
        parts = u.path.strip("/").split("/")
        video = parts[0] if host == "youtu.be" else query.get("v", [""])[0]
        if parts[0] in {"shorts", "embed", "live"} and len(parts) == 2:
            video = parts[1]
        if not re.fullmatch(r"[a-zA-Z0-9_-]{11}", video):
            if query.get("list"):
                raise ValueError("El enlace contiene solo una playlist. Selecciona un vídeo de la lista y pega su enlace.")
            raise ValueError("No se reconoce el identificador de este vídeo de YouTube.")
        point = query.get("t", query.get("start", parse_qs(u.fragment).get("t", ["0"])))[0]
        if re.fullmatch(r"\d+", point):
            seconds = int(point)
        elif re.fullmatch(r"(?:\d+h)?(?:\d+m)?(?:\d+s)?", point):
            seconds = sum(int(n) * {"h": 3600, "m": 60, "s": 1}[unit] for n, unit in re.findall(r"(\d+)([hms])", point))
        else:
            seconds = 0
        return {"kind": "youtube", "url": f"https://www.youtube.com/watch?v={video}", "suggestedStart": seconds}
    canonical = urlunsplit((u.scheme, u.netloc.lower(), u.path or "/", u.query, ""))
    if host in {"vimeo.com", "www.vimeo.com", "player.vimeo.com"}:
        if not re.fullmatch(r"/(?:video/)?[0-9]+/?", u.path):
            raise ValueError("Selecciona un vídeo público individual de Vimeo, sin álbum ni acceso privado.")
        return {"kind": "platform", "platform": "vimeo", "url": canonical}
    if host in {"soundcloud.com", "www.soundcloud.com"}:
        if not re.fullmatch(r"/[^/]+/[^/]+/?", u.path) or u.path.strip("/").split("/")[1] in {"sets", "tracks", "albums", "likes"}:
            raise ValueError("Selecciona una pista pública individual de SoundCloud, no una lista.")
        return {"kind": "platform", "platform": "soundcloud", "url": canonical}
    return {"kind": "direct", "url": canonical}


def public_addresses(host, port):
    addresses = sorted({item[4][0] for item in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)})
    if not addresses or any(not ipaddress.ip_address(ip).is_global or ipaddress.ip_address(ip).is_multicast for ip in addresses):
        raise MediaError("UNSAFE_URL", "La URL apunta a una red privada, reservada o local. Selecciona un archivo local con el botón Subir.")
    return addresses


@contextmanager
def open_public(raw, headers=None):
    """One public, DNS-pinned response. Redirects cannot reach internal services."""
    url = normalize_url(raw)["url"]
    for _ in range(6):
        normalized = normalize_url(url)
        if normalized["kind"] != "direct":
            raise ValueError("La redirección lleva a una plataforma sin acceso de audio configurado.")
        u = urlsplit(url)
        port = u.port or (443 if u.scheme == "https" else 80)
        ips = public_addresses(u.hostname, port)
        # Connect to the validated address, retaining SNI/certificate verification for hostname.
        connection = http.client.HTTPConnection(u.hostname, port, timeout=25)
        sock = socket.create_connection((ips[0], port), timeout=25)
        try:
            if u.scheme == "https":
                sock = ssl.create_default_context().wrap_socket(sock, server_hostname=u.hostname)
            connection.sock = sock
            connection.request("GET", urlunsplit(("", "", u.path or "/", u.query, "")), headers={"User-Agent": "PianoTrainer/0.1", "Accept-Encoding": "identity", **(headers or {})})
            response = connection.getresponse()
            if response.status in {301, 302, 303, 307, 308}:
                location = response.getheader("Location")
                if not location:
                    raise ValueError("La fuente devolvió una redirección sin destino.")
                url = urljoin(url, location)
                continue
            yield response, url
            return
        finally:
            connection.close()
            sock.close()
    raise ValueError("El enlace redirige demasiadas veces.")


def download(raw, destination, cancelled=lambda: False):
    started = time.monotonic()
    try:
        with open_public(raw) as (response, url):
            if response.status != 200:
                raise classify(f"HTTP {response.status} {getattr(response, 'reason', '')}", phase="download", httpStatus=response.status,
                               host=urlsplit(url).hostname, exceptionType="HTTPResponse")
            if int(response.getheader("Content-Length", "0")) > MAX_BYTES:
                raise MediaError("TOO_LARGE", "El archivo supera el límite de 100 MB.")
            size = 0
            with destination.open("wb") as out:
                while chunk := response.read(64 * 1024):
                    if cancelled():
                        raise MediaError("CANCELLED", "Cancelado.")
                    if time.monotonic() - started > 120:
                        raise MediaError("STAGE_TIMEOUT", "La descarga tardó más de dos minutos.", True)
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise MediaError("TOO_LARGE", "La descarga supera 100 MB.")
                    out.write(chunk)
            if not size:
                raise MediaError("EMPTY_AUDIO", "La fuente devolvió un archivo vacío.")
            return url
    except Exception as error:
        destination.unlink(missing_ok=True)
        raise classify(error, phase="download", host=urlsplit(raw).hostname) from error
