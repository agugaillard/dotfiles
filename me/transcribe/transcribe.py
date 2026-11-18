"""Run Parakeet TDT v3 INT8 on CPU for audio clips up to one minute."""

import os
from pathlib import Path
from time import perf_counter

ROOT = Path(__file__).resolve().parent
os.environ.setdefault("HF_HOME", str(ROOT / ".cache" / "huggingface"))

MODEL = "nemo-parakeet-tdt-0.6b-v3"
MODEL_REPO = "istupakov/parakeet-tdt-0.6b-v3-onnx"
MODEL_REVISION = "8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce"
MODEL_FILES = ("config.json", "encoder-model.int8.onnx", "decoder_joint-model.int8.onnx", "vocab.txt")
MAX_SECONDS = 60
CHUNK_SECONDS = 20
SPLIT_SEARCH_SECONDS = 2
ENERGY_WINDOW_SECONDS = 0.2


def read_audio(path):
    import numpy as np
    import soundfile as sf

    with sf.SoundFile(path) as audio:
        if not audio.frames or audio.frames > MAX_SECONDS * audio.samplerate:
            raise ValueError(f"Audio must be nonempty and no longer than {MAX_SECONDS} seconds.")
        sample_rate = audio.samplerate
        waveform = audio.read(dtype="float32", always_2d=True).mean(axis=1)
    if not np.isfinite(waveform).all():
        raise ValueError("Audio contains non-finite samples.")
    return waveform, sample_rate


class Transcriber:
    """Reuse one instance across clips to avoid loading the model for every request."""

    def __init__(self, threads=4):
        import onnx_asr
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        started = perf_counter()
        model_dir = ROOT / "models" / "parakeet-v3-int8"
        if not all((model_dir / name).is_file() for name in MODEL_FILES):
            from huggingface_hub import snapshot_download

            # Resume incomplete downloads. Once all files exist, loading is offline.
            snapshot_download(
                MODEL_REPO,
                revision=MODEL_REVISION,
                local_dir=model_dir,
                allow_patterns=list(MODEL_FILES),
            )
        self.model = onnx_asr.load_model(
            MODEL,
            model_dir,
            quantization="int8",
            providers=["CPUExecutionProvider"],
            sess_options=options,
        )
        self.load_seconds = perf_counter() - started

    def transcribe(self, waveform, sample_rate):
        if not 0 < len(waveform) <= MAX_SECONDS * sample_rate:
            raise ValueError(f"Audio must be nonempty and no longer than {MAX_SECONDS} seconds.")
        started = perf_counter()
        chunk_samples = CHUNK_SECONDS * sample_rate
        search_samples = SPLIT_SEARCH_SECONDS * sample_rate
        window_samples = max(1, int(ENERGY_WINDOW_SECONDS * sample_rate))
        parts = []
        start = 0
        while len(waveform) - start > chunk_samples:
            target = start + chunk_samples
            # Prefer the quietest short window in the last two seconds of a chunk.
            candidates = range(target - search_samples, target - window_samples + 1, window_samples)
            quietest = min(candidates, key=lambda pos: float((waveform[pos:pos + window_samples] ** 2).mean()))
            end = quietest + window_samples // 2
            parts.append(self.model.recognize(waveform[start:end], sample_rate=sample_rate).strip())
            start = end
        parts.append(self.model.recognize(waveform[start:], sample_rate=sample_rate).strip())
        text = " ".join(part for part in parts if part)
        return text, perf_counter() - started


