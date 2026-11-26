"""Opt-in bounded probes in the worker interpreter; never persist signed URLs or headers."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import time
from unittest.mock import patch
from urllib.parse import urlsplit, parse_qs

import media_worker
from media_errors import redact
from sources import open_public


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--acquire", action="store_true")
    args = parser.parse_args()
    report = {"checkedAt": datetime.now(timezone.utc).isoformat(), "python": sys.executable,
              "source": args.url, "messages": [], "probes": []}
    destination = Path(args.output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    original_classify = media_worker.classify
    original_resolve = media_worker.resolve
    captured = {}

    class Logger:
        def __init__(self): self.messages = []
        def debug(self, message):
            if not message.startswith("[debug]"): report["messages"].append(redact(message))
        def warning(self, message):
            report["messages"].append(redact(message))
            self.messages = [*self.messages, redact(message)[-500:]][-6:]
        def error(self, message): report["messages"].append(redact(message))

    def classify(detail, **kwargs):
        report.setdefault("originalErrors", []).append(redact(str(detail)))
        return original_classify(detail, **kwargs)

    import yt_dlp
    extract = yt_dlp.YoutubeDL.extract_info

    def observe(ydl, *a, **kw):
        info = extract(ydl, *a, **kw)
        captured.update(info or {})
        if info and info.get("url"):
            from yt_dlp.networking import Request
            item = {"name": "native-ytdlp-request"}
            try:
                with ydl.urlopen(Request(info["url"], headers={**info.get("http_headers", {}), "Range": "bytes=0-1023"})) as response:
                    item.update(status=response.status, bytesRead=len(response.read(1024)))
            except Exception as error:
                item.update(errorType=type(error).__name__, detail=redact(str(error)), status=getattr(error, "status", None))
            report["probes"].append(item)
        return info

    try:
        with patch.object(media_worker, "QuietLogger", Logger), patch.object(media_worker, "classify", classify), patch.object(yt_dlp.YoutubeDL, "extract_info", observe):
            started = time.monotonic()
            resolved = original_resolve(args.url)
            metadata, media_url = resolved[:2]
            report["metadata"] = metadata
            query = parse_qs(urlsplit(media_url).query)
            report["selection"] = {key: captured.get(key) for key in ("format_id", "protocol", "ext", "acodec", "availability", "extractor", "format_note")}
            report["selection"].update(host=urlsplit(media_url).hostname,
                urlExpires=query.get("expire"), client=query.get("c"),
                headerNames=sorted(captured.get("http_headers", {})), elapsedSeconds=time.monotonic() - started)
            # Compare the existing relay's request with the extractor's declared request.
            # No alternate clients, credentials, tokens, proxies, or fallback URLs.
            for name, headers in (("relay-default", {}), ("extractor-headers", captured.get("http_headers", {}))):
                item = {"name": name}
                try:
                    with open_public(media_url, {**headers, "Range": "bytes=0-1023"}) as (response, final):
                        item.update(status=response.status, reason=response.reason, host=urlsplit(final).hostname,
                                    contentType=response.getheader("Content-Type"), contentRange=response.getheader("Content-Range"),
                                    server=response.getheader("Server"), bytesRead=len(response.read(1024)))
                except Exception as error:
                    item.update(errorType=type(error).__name__, detail=redact(str(error)))
                report["probes"].append(item)
            if args.acquire:
                # Identical resolved media for both intervals isolates fragment handling.
                with patch.object(media_worker, "resolve", return_value=resolved):
                    for end in sorted({min(12, metadata["originalDuration"]), min(180, metadata["originalDuration"])}):
                        item = {"name": "worker-acquire", "start": 0, "end": end}
                        target = destination.with_name(destination.stem + f"-{end}.wav")
                        try:
                            item["result"] = media_worker.acquire(args.url, target, 0, end)
                            item["bytes"] = target.stat().st_size
                        except Exception as error:
                            item.update(errorType=type(error).__name__, code=getattr(error, "code", None), detail=redact(str(error)), diagnostic=getattr(error, "diagnostic", None))
                        report["probes"].append(item)
    except Exception as error:
        report["failure"] = {"errorType": type(error).__name__, "detail": redact(str(error)),
                             "code": getattr(error, "code", None), "diagnostic": getattr(error, "diagnostic", None)}
    destination.write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
