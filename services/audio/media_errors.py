"""Evidence-based errors with bounded diagnostics, without credentials or signed URLs."""
import re
import subprocess


def redact(text):
    value = re.sub(r"\x1b\[[0-9;]*m", "", str(text))
    value = re.sub(r"https?://[^\s\"'<>]+", "[URL omitida]", value)
    value = re.sub(r"(?im)\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*[:=][^\r\n]+", "[credencial omitida]", value)
    value = re.sub(r"(?i)\b(?:sig|signature|token|po_token|pot|visitor_data)\s*[=:]\s*[^\s,;]+", "[credencial omitida]", value)
    return value[-2000:]


def diagnostic_fields(values):
    """Allow only known scalar evidence across the child-process/API boundary."""
    result = {}
    if not isinstance(values, dict):
        return result
    for key in ("phase", "exceptionType", "detail", "host", "formatId", "protocol", "restriction", "provider"):
        if isinstance(values.get(key), str):
            result[key] = redact(values[key])[:2000 if key == "detail" else 250]
    if isinstance(values.get("httpStatus"), int) and 100 <= values["httpStatus"] <= 599:
        result["httpStatus"] = values["httpStatus"]
    if isinstance(values.get("warnings"), list):
        result["warnings"] = [redact(item)[-500:] for item in values["warnings"][-6:] if isinstance(item, str)]
    return result


class MediaError(ValueError):
    def __init__(self, code, message, retryable=False, *, diagnostic=None):
        super().__init__(redact(message))
        self.code = code
        self.retryable = retryable
        self.diagnostic = diagnostic_fields(diagnostic)

    def add_context(self, **context):
        self.diagnostic = diagnostic_fields({**context, **self.diagnostic})
        return self

    def payload(self):
        return {"code": self.code, "message": str(self), "retryable": self.retryable,
                "detail": self.diagnostic.get("detail", str(self)), "diagnostic": self.diagnostic}


def classify(detail, **context):
    if isinstance(detail, MediaError):
        return detail.add_context(**context)
    original = str(detail)
    value = original.lower()
    context = {**context, "detail": original}
    if isinstance(detail, Exception):
        context["exceptionType"] = type(detail).__name__
    match = re.search(r"\bhttp(?:\s+error|/\d(?:\.\d)?)?\s*[: ]\s*([1-5]\d\d)\b", value)
    status = context.get("httpStatus") or (int(match[1]) if match else None)
    if status:
        context["httpStatus"] = status

    def issue(code, message, retryable=False, **extra):
        return MediaError(code, message, retryable, diagnostic={**context, **extra})

    # Precise transport failures precede loose words such as "unavailable".
    if status == 429 or "too many requests" in value:
        return issue("RATE_LIMITED", "HTTP 429: el servidor limita las solicitudes. Espera antes de reintentar.", True)
    if any(word in value for word in ("name resolution", "getaddrinfo", "name or service not known", "failed to resolve", "nodename nor servname")):
        return issue("NETWORK_DNS", "No se pudo resolver el nombre del servidor remoto (DNS). Comprueba la conexión del worker.", True)
    if any(word in value for word in ("certificate verify failed", "sslerror", "ssl:", "tls", "certificate has expired")):
        return issue("NETWORK_TLS", "Falló la conexión TLS con la fuente. Revisa el detalle del certificado o del protocolo.")
    if isinstance(detail, (TimeoutError, subprocess.TimeoutExpired)) or any(word in value for word in ("timed out", "timeout", "connection reset", "connection refused", "network is unreachable", "remote end closed", "incomplete read", "incompleteread")):
        return issue("NETWORK_TRANSIENT", "Se interrumpió la conexión con el servidor remoto. Consulta el diagnóstico antes de reintentar.", True)
    if status and 500 <= status < 600:
        return issue("HTTP_SERVER_ERROR", f"HTTP {status}: el servidor remoto no pudo entregar el audio.", True)
    if isinstance(detail, (FileNotFoundError, PermissionError)) or any(word in value for word in ("ffmpeg not found", "ffprobe not found", "no supported javascript runtime", "no such file or directory", "permission denied")):
        return issue("PROVIDER_CONFIGURATION", "Falló la configuración local del proveedor. Consulta el ejecutable o permiso indicado en el diagnóstico.")
    if "drm" in value:
        return issue("DRM_PROTECTED", "La fuente está protegida con DRM. Esta operación no está permitida.")
    restrictions = (
        (("not a bot", "confirm you’re not a bot"), "bot-verification", "YouTube exige una verificación anti-bot."),
        (("private video", "video is private"), "private", "El vídeo es privado."),
        (("members-only", "members only"), "membership", "El vídeo requiere una membresía."),
        (("age-restricted", "confirm your age"), "age", "YouTube exige verificar la edad."),
        (("not available in your country", "not made this video available in your country", "geo-restricted"), "region", "La fuente informa de una restricción regional."),
        (("sign in", "login required", "log in", "logged-in", "logged in"), "authentication", "La fuente exige iniciar sesión."),
    )
    for words, reason, message in restrictions:
        if any(word in value for word in words):
            return issue("SOURCE_RESTRICTED", message + " No se intentará eludirla.", restriction=reason)
    if status == 403:
        return issue("HTTP_FORBIDDEN", "HTTP 403 Forbidden: el servidor rechazó la solicitud de audio sin indicar el motivo. No confirma una restricción de cuenta, edad o región.")
    if status:
        return issue("HTTP_ERROR", f"HTTP {status}: falló la solicitud al servidor de la fuente.")
    if any(word in value for word in ("format is not available", "no video formats", "signature", "challenge", "nsig", "po token", "po_token")):
        return issue("PROVIDER_INCOMPATIBLE", "El proveedor no pudo resolver un formato compatible. Consulta el error de formato o de JavaScript en el diagnóstico.")
    if any(word in value for word in ("video unavailable", "video is unavailable", "video has been removed", "video has been deleted", "video does not exist")):
        return issue("SOURCE_UNAVAILABLE", "La fuente informa de que el vídeo no está disponible o fue eliminado.")
    if "not on whitelist" in value:
        return issue("UNSUPPORTED_FORMAT", "El archivo usa un contenedor o manifiesto no admitido de forma segura. Exporta audio WAV, FLAC o AAC; no se abrirán subrecursos.")
    if any(word in value for word in ("unknown decoder", "decoder not found", "decoding requested, but no decoder found")):
        return issue("UNSUPPORTED_CODEC", "El contenedor se reconoce, pero esta instalación no puede decodificar su códec de audio. Exporta WAV, FLAC o AAC.")
    if any(word in value for word in ("invalid data found", "moov atom not found", "invalid audio", "matches no streams")):
        return issue("INVALID_AUDIO", "FFmpeg no pudo leer una pista de audio válida. Consulta el detalle del formato.")
    return issue("PROVIDER_FAILED", "El proveedor no pudo obtener el audio. Consulta la causa original en el diagnóstico.", True)
