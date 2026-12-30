"""Фраза руководителя → текст, на нашем сервере (доска #78).

Распознаёт отдельная программа (tools/asr, tinyasr): она запускается на одну фразу, и её
сбой не роняет сервер. Звук никуда не уходит и не сохраняется. Программа, модели и ключ
Anthropic лежат в VOICE_DIR; нет их — в приложении просто нет кнопки, ручной ввод прежний.
"""
import io
import json
import logging
import os
import struct
import subprocess
import threading
import wave
from pathlib import Path

from app.errors import AppError

log = logging.getLogger(__name__)

RATE = 16_000      # то же в webapp/src/58b_command.js
MAX_SECONDS = 30
MIN_SECONDS = 0.5
MAX_BYTES = 44 + (MAX_SECONDS + 2) * RATE * 2
TIMEOUT = 25       # секунд на одну фразу
MAX_HINTS = 20_000  # байт
MODELS = {"ru": "en-ru-uk.tzf", "uk": "en-ru-uk.tzf", "es": "en-es-it-pt.tzf"}
VAD = "silero_vad.onnx"
_ONE = threading.Lock()  # две фразы сразу — по очереди: сервер маленький


def voice_dir() -> Path:
    return Path(os.getenv("VOICE_DIR") or Path.home() / "timecontrol-voice")


def available() -> bool:
    here = voice_dir()
    return all((here / name).is_file() for name in ("asr", VAD, *MODELS.values()))


def _pcm(data: bytes) -> bytes:
    """Звук из WAV 16 кГц моно 16 бит; всё другое — отказ."""
    if len(data) > MAX_BYTES:
        raise AppError(413, "err_voice_too_long", seconds=MAX_SECONDS)
    try:
        with wave.open(io.BytesIO(data)) as audio:
            frames = audio.getnframes()
            pcm = audio.readframes(frames)
            ok = (audio.getnchannels() == 1 and audio.getsampwidth() == 2
                  and audio.getframerate() == RATE and len(pcm) == frames * 2)
    except (wave.Error, EOFError, RuntimeError):  # RuntimeError — испорченный размер внутри файла
        ok = False
    if not ok:
        raise AppError(422, "err_voice_bad")
    if frames < RATE * MIN_SECONDS:
        raise AppError(422, "err_voice_short")
    return pcm


def recognize(data: bytes, lang: str, hints: str) -> str:
    """Текст фразы; тишина — пустая строка."""
    pcm = _pcm(data)
    here = voice_dir()
    # Режем по байтам, а не по буквам; обрезанный хвост последней буквы отбрасываем.
    names = hints.encode()[:MAX_HINTS].decode(errors="ignore").encode()
    if not _ONE.acquire(timeout=TIMEOUT):
        raise AppError(503, "err_command_busy")
    try:
        done = subprocess.run(
            [str(here / "asr"), str(here / MODELS[lang]), str(here / VAD), lang],
            input=struct.pack("<I", len(names)) + names + pcm,
            capture_output=True, timeout=TIMEOUT, check=True)
        pieces = [json.loads(line) for line in done.stdout.decode().splitlines() if line.strip()]
        return " ".join(w["text"].strip() for piece in pieces for w in piece).strip()
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as err:
        # Только вид ошибки: имён и слов в журнале сервера быть не должно.
        log.error("voice: recognizer failed: %s", type(err).__name__)
        raise AppError(503, "err_command_voice") from None
    finally:
        _ONE.release()
