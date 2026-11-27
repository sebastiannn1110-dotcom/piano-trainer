"""Loopback-only job service. SQLite survives reloads and restarts; inference is a child process."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import re
import secrets
import signal
import tempfile
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit, parse_qs
import uuid
import wave

from engine import DEFAULT_CONFIG, MODEL_SHA256
from sources import MAX_BYTES, normalize_url, download
from dependencies import diagnose, executable
from media_errors import MediaError, classify, redact
from provider import YouTubeProvider

ROOT = Path(__file__).resolve().parents[2]
DATA = Path(os.environ.get("PIANO_AUDIO_DATA", str(ROOT / ".local/audio")))
DATA.mkdir(parents=True, exist_ok=True)
TOKEN_PATH = DATA / "token"
if not TOKEN_PATH.exists():
    TOKEN_PATH.write_text(secrets.token_urlsafe(32))
    TOKEN_PATH.chmod(0o600)
TOKEN = TOKEN_PATH.read_text().strip()
LOCK = threading.RLock()
POOL = ThreadPoolExecutor(max_workers=1)
ACQUISITIONS = ThreadPoolExecutor(max_workers=1)
PROVIDER = YouTubeProvider()
CHILDREN = {}
ACTIVE = set()
READY = False
SHUTTING_DOWN = False
DB = DATA / "jobs.sqlite3"


def db():
    con = sqlite3.connect(DB, timeout=10)
    con.execute("PRAGMA journal_mode=WAL")
    return con


with db() as con:
    con.execute("CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL)")


def put(record, kind):
    with LOCK, db() as con:
        con.execute("INSERT OR REPLACE INTO records VALUES (?, ?, ?)", (record["id"], kind, json.dumps(record)))


def get(identity, kind):
    if not re.fullmatch(r"[a-f0-9-]{16,64}", identity):
        raise ValueError("Identificador inválido.")
    with db() as con:
        row = con.execute("SELECT payload FROM records WHERE id=? AND kind=?", (identity, kind)).fetchone()
    if not row:
        raise ValueError("No se encuentra el trabajo o audio local.")
    return json.loads(row[0])


def listing(kind):
    with db() as con:
        return [json.loads(row[0]) for row in con.execute("SELECT payload FROM records WHERE kind=? ORDER BY rowid DESC", (kind,))]


def update(identity, kind, **changes):
    with LOCK:
        record = get(identity, kind)
        record.update(changes)
        put(record, kind)
        return record


def cancelled(identity):
    if SHUTTING_DOWN:
        return True
    with db() as con:
        row = con.execute("SELECT payload FROM records WHERE id=?", (identity,)).fetchone()
    return bool(row and json.loads(row[0])["status"] == "cancelled")


def stop_child(child):
    if child.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(child.pid), "/T", "/F"], capture_output=True, timeout=10)
    else:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def run_child(identity, args, timeout=180):
    media = len(args) > 1 and str(args[1]).endswith("media_worker.py")
    folder = DATA / identity
    with tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as errors:
        with LOCK:
            if cancelled(identity):
                raise MediaError("CANCELLED", "Cancelado.")
            child = subprocess.Popen(args, stdout=output, stderr=errors, start_new_session=os.name != "nt",
                env={**os.environ, "NUMBA_CACHE_DIR": os.environ.get("NUMBA_CACHE_DIR", str(DATA / "numba")), "OPENBLAS_NUM_THREADS": "2", "OMP_NUM_THREADS": "2"})
            CHILDREN[identity] = child
        started = time.monotonic()
        try:
            while child.poll() is None:
                if cancelled(identity):
                    raise MediaError("CANCELLED", "Cancelado.")
                if time.monotonic() - started > timeout:
                    raise MediaError("STAGE_TIMEOUT", "Se agotó el tiempo de esta etapa. Puedes reintentar con un fragmento menor.", True)
                if output.tell() > 2 * 1024 * 1024 or errors.tell() > 2 * 1024 * 1024:
                    raise MediaError("OUTPUT_LIMIT", "El proceso excedió el límite de diagnóstico.")
                if media and any(p.stat().st_size > MAX_BYTES for p in folder.iterdir() if p.is_file()):
                    raise MediaError("TOO_LARGE", "La adquisición supera 100 MB.")
                time.sleep(.1)
            if cancelled(identity):
                raise MediaError("CANCELLED", "Cancelado.")
            output.seek(0); errors.seek(0)
            stdout, stderr = output.read(), errors.read()
            if child.returncode:
                detail = stderr.decode(errors="replace")
                if media:
                    try:
                        issue = json.loads(detail.splitlines()[-1])
                        error = MediaError(issue["code"], issue["message"], issue.get("retryable", False),
                                           diagnostic={**issue.get("diagnostic", {}), "detail": issue.get("detail", issue["message"])})
                    except (json.JSONDecodeError, KeyError, IndexError, TypeError, AttributeError):
                        error = MediaError("PROVIDER_FAILED", "El proceso del proveedor terminó sin un resultado válido.", True,
                                           diagnostic={"phase": "worker", "detail": detail})
                    (folder / "diagnostic.txt").write_text(json.dumps(error.payload(), ensure_ascii=False, indent=2), encoding="utf-8")
                    raise error
                (folder / "diagnostic.txt").write_text(redact(detail), encoding="utf-8")
                if "No se detectaron notas" in detail:
                    raise ValueError("No se detectaron notas utilizables. Prueba otro fragmento o una interpretación de piano solo.")
                if "Modelo incompleto" in detail:
                    raise ValueError("El modelo está incompleto o modificado. Ejecuta npm run setup:audio para repararlo.")
                if "Modelo no instalado" in detail:
                    raise ValueError("Modelo no instalado. Ejecuta npm run setup:audio.")
                if Path(str(args[0])).name in {"ffmpeg", "ffprobe"}:
                    raise classify(detail, phase="inspection" if Path(str(args[0])).name == "ffprobe" else "decode", exceptionType="FFmpegError")
                raise MediaError("INVALID_AUDIO", "No se pudo procesar el audio. Comprueba que contiene una pista reproducible; prueba WAV o un fragmento menor.")
            return stdout, stderr
        finally:
            stop_child(child)
            child.wait(timeout=10)
            with LOCK:
                CHILDREN.pop(identity, None)


def ffmpeg():
    return executable("ffmpeg")


def disk_budget():
    if shutil.disk_usage(DATA).free < 512 * 1024 * 1024:
        raise ValueError("Queda menos de 512 MB libres. Libera espacio antes de importar.")
    if sum(p.stat().st_size for p in DATA.rglob("*") if p.is_file()) > 2 * 1024 ** 3:
        raise ValueError("El archivo local de audio alcanzó 2 GB. Exporta tu biblioteca y consulta docs/AUDIO-TO-SCORE-SETUP.md para archivar los datos locales.")


def progress_source(identity, stage, **changes):
    with LOCK:
        if cancelled(identity):
            raise MediaError("CANCELLED", "Cancelado.")
        current = get(identity, "source")
        if current.get("stage") != stage:
            print(json.dumps({"source": identity, "stage": stage}, ensure_ascii=False), flush=True)
        return update(identity, "source", stage=stage, **changes)


def cleanup_source(identity):
    # Only application-controlled files inside this source; never recursive deletion.
    for name in ("input", "audio.wav"):
        (DATA / identity / name).unlink(missing_ok=True)


# Only self-contained containers. Playlists/manifests cannot load file/network subresources.
SAFE_MEDIA_FORMATS = "wav,mp3,flac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,aac,ogg,avi,aiff,au,asf,mpeg,mpegts,wv,ape"
MAX_SOURCE_SECONDS = 7200
MAX_PREPARED_SECONDS = 600


def validate_audio(identity):
    folder = DATA / identity
    path = folder / "input"
    if not path.is_file() or not path.stat().st_size:
        raise MediaError("EMPTY_AUDIO", "La fuente devolvió un archivo vacío.")
    if path.stat().st_size > MAX_BYTES:
        raise MediaError("TOO_LARGE", "El archivo supera 100 MB.")
    with path.open("rb") as handle:
        magic = handle.read(256).lstrip().lower()
    if magic.startswith((b"#extm3u", b"<", b"[playlist", b"file ", b"ffconcat")):
        raise MediaError("NOT_AUDIO", "La fuente contiene una página o manifiesto, no un archivo multimedia independiente. Usa un archivo local o una URL directa; no se cargarán subrecursos.")
    probe, _ = run_child(identity, [executable("ffprobe"), "-v", "error", "-protocol_whitelist", "file,pipe", "-format_whitelist", SAFE_MEDIA_FORMATS,
                                  "-show_format", "-show_streams", "-of", "json", str(path)], timeout=30)
    info = json.loads(probe)
    tracks = [{"index": s["index"], "codec": s.get("codec_name", "desconocido"), "channels": s.get("channels", 0),
               "sampleRate": int(s.get("sample_rate", 0)), "language": str(s.get("tags", {}).get("language", ""))[:32],
               "title": str(s.get("tags", {}).get("title", ""))[:100], "default": bool(s.get("disposition", {}).get("default"))}
              for s in info.get("streams", []) if s.get("codec_type") == "audio"]
    if not tracks:
        raise MediaError("NO_AUDIO_TRACK", "El archivo no contiene una pista de audio. Que el vídeo se vea no significa que contenga sonido.")
    probed_duration = float(info.get("format", {}).get("duration", 0))
    if not math.isfinite(probed_duration) or probed_duration < .2:
        raise MediaError("UNKNOWN_DURATION", "No se pudo verificar la duración del archivo. Exporta una copia de audio con duración conocida.")
    if probed_duration > MAX_SOURCE_SECONDS + .05:
        raise MediaError("SOURCE_TOO_LONG", "La fuente supera 2 horas. Exporta un fragmento local antes de subirlo; no se recortó silenciosamente.")
    source = get(identity, "source")
    extracted_platform = source["kind"] in {"youtube", "platform"}
    fragment = source.get("requestedFragment")
    inspection = {"bytes": path.stat().st_size, "format": info.get("format", {}).get("format_name"),
                  "audioTracks": tracks, "hasVideo": any(s.get("codec_type") == "video" for s in info.get("streams", [])),
                  "originalDuration": source.get("originalDuration", probed_duration) if extracted_platform else probed_duration,
                  "inspectionValidated": True}
    if not extracted_platform and not fragment and (len(tracks) > 1 or probed_duration > MAX_PREPARED_SECONDS):
        progress_source(identity, "Elige la pista y el fragmento", status="awaiting_selection", lastCompletedStage="Archivo inspeccionado", **inspection)
        return None
    track_index = source.get("selectedTrackIndex", next((t["index"] for t in tracks if t["default"]), tracks[0]["index"]))
    if track_index not in {t["index"] for t in tracks}:
        raise MediaError("INVALID_AUDIO_TRACK", "La pista seleccionada no existe en este archivo.")
    begin = fragment["start"] if fragment and not extracted_platform else 0
    length = fragment["end"] - fragment["start"] if fragment else probed_duration
    if not .2 <= length <= MAX_PREPARED_SECONDS + .05:
        raise MediaError("INVALID_DURATION", "Selecciona un fragmento de hasta 180 segundos de esta fuente.")
    progress_source(identity, "Extrayendo la pista de audio", lastCompletedStage="Archivo inspeccionado", **inspection)
    run_child(identity, [ffmpeg(), "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file,pipe", "-format_whitelist", SAFE_MEDIA_FORMATS,
                        "-ss", str(begin), "-i", str(path), "-map", f"0:{track_index}", "-vn", "-sn", "-dn", "-t", str(length),
                        "-ac", "1", "-ar", "22050", "-threads", "2", "-y", str(folder / "audio.wav")])
    with wave.open(str(folder / "audio.wav")) as wav:
        duration = wav.getnframes() / wav.getframerate()
    if not .2 <= duration <= MAX_PREPARED_SECONDS + .05:
        raise MediaError("INVALID_DURATION", "No se obtuvo una duración válida. La fuente no se aceptó como audio preparado.")
    if abs(duration - length) > .5:
        raise MediaError("INCOMPLETE_AUDIO", "El audio obtenido no cubre el intervalo solicitado. No se aceptó una extracción parcial.", True)
    title = str(info.get("format", {}).get("tags", {}).get("title", ""))[:200]
    return {**inspection, "duration": duration, "audioBytes": (folder / "audio.wav").stat().st_size,
            "localFile": f"{identity}/audio.wav", "selectedTrackIndex": track_index,
            "offset": source.get("offset", 0) if extracted_platform else begin,
            "title": title if title and source["kind"] == "file" else source["title"],
            "hash": hashlib.sha256((folder / "audio.wav").read_bytes()).hexdigest()}


def prepare_source(identity):
    with LOCK:
        if cancelled(identity):
            return
        ACTIVE.add(identity)
    try:
        source = get(identity, "source")
        folder = DATA / identity
        if source["kind"] in {"youtube", "platform"}:
            run = lambda args, timeout: run_child(identity, args, timeout)
            progress = lambda stage, **changes: progress_source(identity, stage, **changes)
            if not source.get("requestedFragment"):
                metadata = PROVIDER.resolve(source["url"], run, progress)
                progress("Vídeo resuelto", **metadata, lastCompletedStage="Metadatos resueltos")
                if metadata["originalDuration"] > 180 or source.get("suggestedStart") or (metadata.get("estimatedBytes") or 0) > MAX_BYTES:
                    progress("Selecciona un fragmento", status="awaiting_selection")
                    return
                source = update(identity, "source", requestedFragment={"start": 0, "end": metadata["originalDuration"]})
            acquired = PROVIDER.acquire(source["url"], folder / "input", source["requestedFragment"], run, progress)
            progress("Validando audio", **acquired, lastCompletedStage="Audio descargado")
        elif source["kind"] == "direct":
            progress_source(identity, "Obteniendo audio", provider="direct-http")
            if not (source.get("inspectionValidated") and (folder / "input").is_file()):
                download(source["url"], folder / "input", lambda: cancelled(identity))
            progress_source(identity, "Validando audio", lastCompletedStage="Audio descargado")
        else:
            progress_source(identity, "Validando audio")
        verified = validate_audio(identity)
        if verified is None:
            return
        progress_source(identity, "Audio disponible", status="ready", **verified, lastCompletedStage="Audio validado", error=None, errorCode=None, diagnostic=None)
    except Exception as error:
        with LOCK:
            if SHUTTING_DOWN:
                if get(identity, "source")["status"] != "cancelled":
                    update(identity, "source", status="interrupted", stage="Proceso interrumpido", errorCode="WORKER_RESTARTED",
                           error="El servicio se reinició durante la preparación. Conservamos los datos recibidos.")
            else:
                cleanup_source(identity)
            if not SHUTTING_DOWN and not cancelled(identity):
                failure = classify(error, phase="acquisition")
                code = failure.code
                (DATA / identity / "diagnostic.txt").write_text(json.dumps(failure.payload(), ensure_ascii=False, indent=2), encoding="utf-8")
                update(identity, "source", status="failed", stage="No se pudo obtener audio", error=str(failure), errorCode=code,
                       retryable=failure.retryable, diagnostic=failure.diagnostic)
                print(json.dumps({"source": identity, "errorCode": code}), flush=True)
    finally:
        with LOCK:
            ACTIVE.discard(identity)


def create_source(body):
    info = normalize_url(body["url"])
    expected_kind = body.get("sourceType")
    if expected_kind == "direct" and info["kind"] != "direct":
        raise ValueError("Este enlace corresponde a una plataforma. Usa la entrada Enlace de plataforma.")
    if expected_kind == "platform" and info["kind"] == "direct":
        raise ValueError("Plataforma no configurada. Usa una URL directa del archivo multimedia o sube un archivo local.")
    identity = hashlib.sha256(json.dumps(info, sort_keys=True).encode()).hexdigest()
    with LOCK:
        existing = next((s for s in listing("source") if s["id"] == identity), None)
        if existing:
            return existing
        disk_budget()
        source = {"id": identity, "title": "Canción desde enlace", "originalUrl": body["url"], **info,
                  "status": "preparing", "stage": "Preparando importación", "lastCompletedStage": "Enlace normalizado"}
        (DATA / identity).mkdir(exist_ok=True)
        put(source, "source")
        ACQUISITIONS.submit(prepare_source, identity)
        return source


def source_action(identity, action, body):
    with LOCK:
        source = get(identity, "source")
        if action == "cancel":
            if source["status"] == "ready":
                return source
            update(identity, "source", status="cancelled", stage="Cancelado", error=None, errorCode="CANCELLED", diagnostic=None)
            if child := CHILDREN.get(identity): stop_child(child)
            if identity not in ACTIVE: cleanup_source(identity)
            return get(identity, "source")
        if identity in ACTIVE:
            if action == "acquire": return source  # double click, already owned by worker
            raise ValueError("Espera a que termine la operación anterior antes de reintentar.")
        if action == "acquire":
            if source["status"] != "awaiting_selection": return source
            start, end = float(body["start"]), float(body["end"])
            if not all(math.isfinite(x) for x in (start, end)) or not 0 <= start < end <= source["originalDuration"] or end - start > 180:
                raise MediaError("INVALID_FRAGMENT", "Elige un fragmento de hasta 180 segundos dentro de la fuente.")
            changes = {"requestedFragment": {"start": start, "end": end}}
            if source.get("audioTracks"):
                track = body.get("trackIndex", source["audioTracks"][0]["index"])
                if isinstance(track, bool) or not isinstance(track, int) or track not in {t["index"] for t in source["audioTracks"]}:
                    raise MediaError("INVALID_AUDIO_TRACK", "Selecciona una pista de audio de este archivo.")
                changes["selectedTrackIndex"] = track
            source = update(identity, "source", **changes)
        elif action == "retry":
            if source["status"] not in {"failed", "cancelled", "interrupted"}: return source
            if source["kind"] == "file":
                raise ValueError("Selecciona de nuevo el archivo local para reintentar.")
        else:
            raise ValueError("Operación de fuente no válida.")
        source = update(identity, "source", status="preparing", stage="Preparando importación", error=None, errorCode=None, diagnostic=None)
        ACQUISITIONS.submit(prepare_source, identity)
        return source


def process_job(identity):
    try:
        with LOCK:
            job = get(identity, "job")
            if job["status"] != "queued":
                return
            ACTIVE.add(identity)
            update(identity, "job", status="running", stage="Preparando audio", error=None)
        folder = DATA / identity
        folder.mkdir(exist_ok=True)
        # Reuse decoded source and saved fragment after failures. Cancellation never publishes.
        if not (folder / "fragment.wav").exists():
            source_path = DATA / job["source"]["id"] / "audio.wav"
            with wave.open(str(source_path), "rb") as original:
                rate = original.getframerate()
                original.setpos(round(job["start"] * rate))
                frames = original.readframes(round((job["end"] - job["start"]) * rate))
            with wave.open(str(folder / "fragment.wav"), "wb") as out:
                out.setparams((1, 2, rate, 0, "NONE", "not compressed"))
                out.writeframes(frames)
        with LOCK:
            if get(identity, "job")["status"] == "cancelled":
                return
            update(identity, "job", stage="Transcribiendo notas")
        result_path = folder / "result.json"
        if not result_path.exists():
            run_child(identity, [sys.executable, str(ROOT / "services/audio/engine.py"), str(folder / "fragment.wav"), str(result_path), json.dumps(job["config"])], timeout=900)
        result = json.loads(result_path.read_text())
        if not result.get("notes"):
            raise ValueError("No se detectaron notas. Prueba otro fragmento o una interpretación de piano solo.")
        if len(result["notes"]) > 12000:
            raise ValueError("Hay demasiados eventos para una partitura legible. Prueba un fragmento menor.")
        with LOCK:
            if get(identity, "job")["status"] == "cancelled":
                return
            update(identity, "job", status="completed", stage="Notas disponibles para construir partitura", result=result)
    except Exception as error:
        with LOCK:
            if get(identity, "job")["status"] != "cancelled":
                if SHUTTING_DOWN:
                    update(identity, "job", status="interrupted", stage="Proceso interrumpido",
                           error="El servicio se reinició. Puedes reintentar conservando el audio.")
                else:
                    update(identity, "job", status="failed", stage="No se pudo transcribir", error=str(error))
    finally:
        with LOCK:
            ACTIVE.discard(identity)


def create_job(body):
    source = get(body["sourceId"], "source")
    if source["status"] != "ready":
        raise ValueError("Espera a que el audio esté disponible.")
    if isinstance(body.get("title"), str) and body["title"].strip():
        source["title"] = body["title"].strip()[:200]
    if body.get("instruments", "piano") != "piano":
        raise ValueError("No hay separación de piano validada para mezclas. Usa una interpretación de piano solo; conservamos tu fuente.")
    start, end = float(body.get("start", 0)), float(body.get("end", source["duration"]))
    if not math.isfinite(start) or not math.isfinite(end) or not 0 <= start < end <= source["duration"] + .01:
        raise ValueError("El fragmento debe estar dentro de la duración del audio.")
    if end - start > 180:
        raise ValueError("El límite es 3 minutos por transcripción. Elige explícitamente un fragmento más corto.")
    config = {**DEFAULT_CONFIG, **body.get("config", {})}
    if set(config) != set(DEFAULT_CONFIG) or any(not isinstance(v, (float, int)) or not math.isfinite(v) for v in config.values()):
        raise ValueError("Configuración de motor inválida.")
    if not .1 <= config["onset_threshold"] <= .9 or not .1 <= config["frame_threshold"] <= .9 or not 50 <= config["minimum_note_length"] <= 500:
        raise ValueError("Configuración fuera de los límites permitidos.")
    identity = hashlib.sha256(json.dumps([source["hash"], source.get("offset", 0), source.get("url") if source["kind"] in {"youtube", "platform"} else None, round(start, 4), round(end, 4), "basic-pitch-0.4.0", MODEL_SHA256, config], sort_keys=True).encode()).hexdigest()
    with LOCK:
        existing = next((j for j in listing("job") if j["id"] == identity), None)
        if existing:
            return existing
        disk_budget()
        job = {"id": identity, "source": source, "start": start, "end": end, "config": config,
               "retainAudio": body.get("retainAudio", True) is not False,
               "status": "queued", "stage": "En espera", "createdAt": time.time()}
        put(job, "job")
        POOL.submit(process_job, identity)
        return job


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def send_json(self, value, status=200):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        try:
            if not hmac.compare_digest(self.headers.get("Authorization", ""), f"Bearer {TOKEN}") or self.headers.get("Origin"):
                return self.send_json({"error": "Acceso local no autorizado."}, 403)
            u = urlsplit(self.path)
            parts = u.path.strip("/").split("/")
            if self.command == "GET":
                if parts == ["ready"]:
                    with db() as con:
                        con.execute("SELECT 1").fetchone()
                    return self.send_json({"ready": READY}, 200 if READY else 503)
                if parts == ["health"]:
                    report = diagnose(DATA)
                    return self.send_json({"ready": report["checks"]["transcription"]["ok"], "provider": report, "maxBytes": MAX_BYTES, "maxSourceSeconds": MAX_SOURCE_SECONDS, "maxPreparedSeconds": MAX_PREPARED_SECONDS, "maxJobSeconds": 180})
                if parts == ["jobs"]:
                    return self.send_json(listing("job"))
                if parts == ["sources"]:
                    return self.send_json(listing("source"))
                if len(parts) in {2, 3} and parts[0] in {"sources", "jobs"}:
                    kind = "source" if parts[0] == "sources" else "job"
                    record = get(parts[1], kind)
                    if len(parts) == 2:
                        return self.send_json(record)
                    if parts[2] == "audio":
                        path = DATA / record["id"] / ("audio.wav" if kind == "source" else "fragment.wav")
                        if not path.exists():
                            raise ValueError("El audio aún no está disponible.")
                        data = path.read_bytes()
                        self.send_response(200)
                        self.send_header("Content-Type", "audio/wav")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                        return
            if self.command == "POST":
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > (MAX_BYTES if parts == ["sources"] else 16384):
                    raise ValueError("El archivo está vacío o supera el límite permitido.")
                self.connection.settimeout(60)
                if parts == ["sources"]:
                    disk_budget()
                    identity = uuid.uuid4().hex
                    folder = DATA / identity
                    folder.mkdir()
                    remaining = length
                    with (folder / "input").open("wb") as out:
                        while remaining:
                            chunk = self.rfile.read(min(65536, remaining))
                            if not chunk:
                                raise ValueError("La carga se interrumpió. Vuelve a seleccionar el archivo.")
                            out.write(chunk)
                            remaining -= len(chunk)
                    name = parse_qs(u.query).get("name", ["Audio local"])[0][:200]
                    source = {"id": identity, "title": name, "kind": "file", "status": "preparing", "stage": "Preparando audio"}
                    provenance = parse_qs(u.query).get("provenance", [""])[0]
                    if provenance:
                        try:
                            normalize_url(provenance)
                            source["originalUrl"] = provenance
                        except ValueError:
                            pass
                    put(source, "source")
                    ACQUISITIONS.submit(prepare_source, identity)
                    return self.send_json(source, 202)
                body = json.loads(self.rfile.read(length))
                if parts == ["sources", "url"]:
                    return self.send_json(create_source(body), 202)
                if len(parts) == 3 and parts[0] == "sources":
                    return self.send_json(source_action(parts[1], parts[2], body), 202)
                if parts == ["jobs"]:
                    return self.send_json(create_job(body), 202)
                if len(parts) == 3 and parts[0] == "jobs":
                    with LOCK:
                        job = get(parts[1], "job")
                        if parts[2] == "cancel":
                            if job["status"] == "completed":
                                return self.send_json(job)
                            update(job["id"], "job", status="cancelled", stage="Cancelado", result=None)
                            if child := CHILDREN.get(job["id"]):
                                stop_child(child)
                            return self.send_json(get(job["id"], "job"))
                        if parts[2] == "retry" and job["status"] in {"failed", "interrupted", "cancelled"}:
                            # Never restart while the previous process/worker still owns this identity.
                            if job["id"] in ACTIVE:
                                raise ValueError("Espera a que termine la cancelación antes de reintentar.")
                            job = update(job["id"], "job", status="queued", stage="En espera", error=None)
                            POOL.submit(process_job, job["id"])
                            return self.send_json(job, 202)
            self.send_json({"error": "Ruta no disponible."}, 404)
        except (BrokenPipeError, ConnectionResetError):
            # Browsers cancel an audio stream when navigating to the saved score.
            # The connection is already closed; a second response cannot be delivered.
            return
        except (ValueError, KeyError, OSError, TypeError) as error:
            self.send_json({"error": redact(str(error)), "errorCode": getattr(error, "code", "INVALID_REQUEST")}, 400)

    do_GET = handle_request
    do_POST = handle_request


def recover_interrupted():
    # Recovery is explicit: don't silently restart expensive work after process termination.
    for job in listing("job"):
        if job["status"] in {"queued", "running"}:
            update(job["id"], "job", status="interrupted", stage="Proceso interrumpido", error="El servicio se reinició. Puedes reintentar conservando el audio.")
    for source in listing("source"):
        if source["status"] == "preparing":
            update(source["id"], "source", status="interrupted", stage="Proceso interrumpido", errorCode="WORKER_RESTARTED", error="La preparación se interrumpió. Puedes reintentar la adquisición del enlace.")


def serve():
    global READY, SHUTTING_DOWN
    SHUTTING_DOWN = False
    # One process owns the durable data. The same OS lock lets an offline backup
    # prove there is no writer, including while copying source/result files.
    instance_lock = (DATA / ".instance.lock").open("a+")
    if os.name == "posix":
        import fcntl
        fcntl.flock(instance_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    recover_interrupted()
    readiness = diagnose(DATA)
    READY = readiness["available"] and readiness["checks"]["transcription"]["ok"]
    server = ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PIANO_AUDIO_PORT", "8766"))), Handler)
    print("Servicio de audio local disponible.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        SHUTTING_DOWN = True
        READY = False
        for child in list(CHILDREN.values()):
            stop_child(child)
        ACQUISITIONS.shutdown(wait=True, cancel_futures=True)
        POOL.shutdown(wait=True, cancel_futures=True)
        recover_interrupted()
        server.server_close()
        instance_lock.close()


if __name__ == "__main__":
    serve()
