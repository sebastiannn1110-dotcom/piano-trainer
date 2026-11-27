#!/usr/bin/env python3
"""Rebuild authorized piano test clips using only Python 3 stdlib; never used by the app.

Reads pinned source hashes/manifests. Downloads public University of Iowa recordings,
retains the first three seconds and converts PCM16 stereo to mono without normalizing.
"""
import hashlib
import io
import json
from pathlib import Path
import struct
import urllib.request
import wave

ROOT = Path(__file__).resolve().parent.parent / "test-fixtures" / "live-piano"


def convert_aiff(raw: bytes) -> bytes:
    if raw[:4] != b"FORM" or raw[8:12] not in (b"AIFF", b"AIFC"):
        raise ValueError("Unsupported source audio container")
    at = 12
    channels = rate = width = frames = None
    audio = None
    while at + 8 <= len(raw):
        tag, length = raw[at:at + 4], int.from_bytes(raw[at + 4:at + 8], "big")
        payload = raw[at + 8:at + 8 + length]
        if tag == b"COMM":
            channels, frames, width = struct.unpack(">HIH", payload[:8])
            exponent = int.from_bytes(payload[8:10], "big") & 0x7FFF
            rate = round(int.from_bytes(payload[10:18], "big") * 2 ** (exponent - 16383 - 63))
            if raw[8:12] == b"AIFC" and payload[18:22] != b"NONE":
                raise ValueError("Compressed source AIFF is not supported")
        elif tag == b"SSND":
            offset = int.from_bytes(payload[:4], "big")
            audio = payload[8 + offset:]
        at += 8 + length + length % 2
    if width != 16 or channels not in (1, 2) or rate != 44100 or audio is None:
        raise ValueError("Unexpected pinned source format")
    audio = audio[:min(frames, rate * 3) * channels * 2]
    values = struct.unpack(">" + str(len(audio) // 2) + "h", audio)
    mono = [round(sum(values[i:i + channels]) / channels) for i in range(0, len(values), channels)]
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(struct.pack("<" + str(len(mono)) + "h", *mono))
    return output.getvalue()


def main():
    count = 0
    for name in ("sources.json", "evaluation-sources.json", "held-out-sources.json"):
        for sample in json.loads((ROOT / name).read_text())["samples"]:
            if not sample["source"].startswith("https://theremin.music.uiowa.edu/"):
                raise ValueError("Unexpected source host")
            raw = urllib.request.urlopen(sample["source"], timeout=45).read()
            if hashlib.sha256(raw).hexdigest() != sample["sourceSha256"]:
                raise ValueError("Source changed; stop for provenance review")
            converted = convert_aiff(raw)
            if hashlib.sha256(converted).hexdigest() != sample["fixtureSha256"]:
                raise ValueError("Conversion does not match the pinned fixture")
            (ROOT / sample["file"]).write_bytes(converted)
            count += 1
    print(f"Verified and rebuilt {count} public piano fixtures.")


if __name__ == "__main__":
    main()
