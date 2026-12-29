"""Озвучить фразы corpus.py голосами Piper: тихо и с полевым шумом (10 дБ, сжатие как в телефоне).

    python speak.py <папка voices первой пробы> <куда> <ru|uk|es>
"""
import subprocess
import sys
import wave
import zlib
from pathlib import Path

import numpy as np
from piper import PiperVoice, SynthesisConfig

sys.path.insert(0, str(Path(__file__).parent))
from corpus import CASES

VOICES = {
    "ru": [("ru_RU-irina-medium", None), ("ru_RU-dmitri-medium", None),
           ("ru_RU-ruslan-medium", None), ("ru_RU-denis-medium", None)],
    "uk": [("uk_UA-ukrainian_tts-medium", n) for n in range(3)],
    "es": [("es_ES-davefx-medium", None), ("es_ES-sharvard-medium", 0),
           ("es_ES-sharvard-medium", 1), ("es_MX-ald-medium", None)],
}


def write(path, x):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def ff(*args):
    return subprocess.run(["ffmpeg", "-nostdin", "-y", "-loglevel", "error", *map(str, args)],
                          check=True, capture_output=True).stdout


def noise(n, seed):
    rng = np.random.default_rng(seed)
    b = np.cumsum(rng.standard_normal(n))
    b -= np.convolve(b, np.ones(400) / 400, "same")
    return b / np.sqrt(np.mean(b ** 2)) * 0.85 + rng.standard_normal(n) * 0.35


def main(voices, out, lang):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    loaded = {}
    for i, (cid, _, text, _) in enumerate(c for c in CASES if c[1] == lang):
        name, speaker = VOICES[lang][i % len(VOICES[lang])]
        if name not in loaded:
            loaded[name] = PiperVoice.load(Path(voices) / f"{name}.onnx")
        raw, tmp, opus = (out / f"{cid}.{x}" for x in ("raw.wav", "tmp.wav", "webm"))
        with wave.open(str(raw), "wb") as w:
            loaded[name].synthesize_wav(text.lower() if lang == "uk" else text, w,
                                        syn_config=SynthesisConfig(speaker_id=speaker))
        x = np.frombuffer(ff("-i", raw, "-ac", 1, "-ar", 16000, "-f", "s16le", "-"), "<i2") / 32768
        x = np.concatenate([np.zeros(4800), x * 0.7 / np.abs(x).max(), np.zeros(4800)])
        write(out / f"{cid}.clean.wav", x)
        loud = np.sqrt(np.mean(x[np.abs(x) > 0.02] ** 2))
        write(tmp, x + noise(len(x), zlib.crc32(cid.encode())) * loud / 10 ** (10 / 20))
        ff("-i", tmp, "-c:a", "libopus", "-b:a", "24k", opus)
        ff("-i", opus, "-ac", 1, "-ar", 16000, "-c:a", "pcm_s16le", out / f"{cid}.noisy.wav")
        for f in (raw, tmp, opus):
            f.unlink()


main(*sys.argv[1:])
