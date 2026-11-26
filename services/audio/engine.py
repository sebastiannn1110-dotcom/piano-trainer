"""Interchangeable, local-only transcription adapter. No network or UI imports."""
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import sys
import time
from typing import Protocol

os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "2")
os.environ.setdefault("NUMBA_NUM_THREADS", "2")

DEFAULT_CONFIG = {"onset_threshold": 0.5, "frame_threshold": 0.3, "minimum_note_length": 127.7}
MODEL_SHA256 = "2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec"


class TranscriptionEngine(Protocol):
    def transcribe(self, audio: Path, config: dict) -> dict: ...


class BasicPitchEngine:
    def __init__(self, model_path=None):
        self.model_path = model_path

    def transcribe(self, audio: Path, config: dict) -> dict:
        started = time.monotonic()
        import basic_pitch
        from basic_pitch.inference import Model, predict
        import onnxruntime as ort
        model_path = self.model_path or Path(basic_pitch.__file__).parent / "saved_models/icassp_2022/nmp.onnx"
        if not model_path.exists():
            raise ValueError("Modelo no instalado. Ejecuta npm run setup:audio.")
        checksum = hashlib.sha256(model_path.read_bytes()).hexdigest()
        if MODEL_SHA256 and checksum != MODEL_SHA256:
            raise ValueError("Modelo incompleto o modificado. Ejecuta npm run setup:audio.")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        # Use the upstream Model contract with an explicitly CPU/thread-bounded runtime.
        model = Model.__new__(Model)
        model.model_type = Model.MODEL_TYPES.ONNX
        model.model = ort.InferenceSession(str(model_path), sess_options=options, providers=["CPUExecutionProvider"])
        _, _, events = predict(audio, model, **config)
        notes = []
        for index, (start, end, pitch, amplitude, _bends) in enumerate(sorted(events)):
            if 21 <= pitch <= 108 and end > start >= 0:
                notes.append({"id": f"detected-{index}", "midi": int(pitch), "start": float(start),
                              "end": float(end), "velocity": max(1, min(127, round(float(amplitude) * 127))),
                              "amplitude": float(amplitude), "sourceTrack": "mono"})
        if not notes:
            raise ValueError("No se detectaron notas utilizables. Prueba otro fragmento o una interpretación de piano solo.")
        return {"notes": notes, "engine": {"name": "Basic Pitch", "version": importlib.metadata.version("basic-pitch"),
                "model": "icassp_2022/nmp.onnx", "modelSha256": checksum,
                "weightsSource": "https://pypi.org/project/basic-pitch/0.4.0/", "license": "Apache-2.0",
                "runtime": f"onnxruntime {ort.__version__} CPU", "config": config},
                "elapsedSeconds": time.monotonic() - started}


if __name__ == "__main__":
    try:
        result = BasicPitchEngine().transcribe(Path(sys.argv[1]), json.loads(sys.argv[3]) if len(sys.argv) > 3 else DEFAULT_CONFIG)
        if sys.platform != "win32":
            import resource
            result["peakRssMiB"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
        Path(sys.argv[2]).write_text(json.dumps(result), encoding="utf-8")
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
