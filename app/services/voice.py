"""
Голосовое «как проехать» к полю (доска #55). Отдельная часть: если на телефонах не
заработает, её убирают (этот файл, routers/voice.py, webapp/src/58a_voice.js), а
пометка текстом остаётся.

Телефон присылает WAV: Android и iPhone пишут звук каждый в своём формате и чужой не
всегда открывают, а WAV играют оба. Перевод делает сам телефон (58a_voice.js).
"""
import io
import wave

from app.errors import AppError

MAX_SECONDS = 90  # то же число в 58a_voice.js
MIN_SECONDS = 1
MIN_RATE, MAX_RATE = 8000, 16000
# 92 секунды моно 16 бит на самой большой частоте и заголовок
MAX_BYTES = 44 + (MAX_SECONDS + 2) * MAX_RATE * 2


def seconds_of(data: bytes) -> int:
    """Длина записи в секундах. Всё, что не короткий WAV моно 16 бит, — отказ."""
    if len(data) > MAX_BYTES:
        raise AppError(413, "err_voice_too_long", seconds=MAX_SECONDS)
    try:
        with wave.open(io.BytesIO(data)) as audio:
            rate, frames = audio.getframerate(), audio.getnframes()
            ok = (audio.getnchannels() == 1 and audio.getsampwidth() == 2
                  and MIN_RATE <= rate <= MAX_RATE
                  and len(audio.readframes(frames)) == frames * 2)  # не обрезано в пути
    except (wave.Error, EOFError, RuntimeError):  # RuntimeError — испорченный размер внутри файла
        ok = False
    if not ok:
        raise AppError(422, "err_voice_bad")
    seconds = frames / rate
    if seconds < MIN_SECONDS:
        raise AppError(422, "err_voice_short")
    if seconds > MAX_SECONDS + 2:  # запас: остановка по времени не мгновенна
        raise AppError(413, "err_voice_too_long", seconds=MAX_SECONDS)
    return round(seconds)
