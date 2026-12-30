# Проба голосовых команд (доска #78, этап 1)

Это разовые скрипты пробы, приложение их не использует. Имена и данные выдуманные.
Результаты: [`../../78-proba.md`](../../78-proba.md).

Скрипты запускались из рабочей папки `work/`, рядом с которой лежат `audio/`, `voices/`, `empty/` и `repo/tinyasr`.

1. `repo/tinyasr`: https://github.com/dkaraush/tinyasr на коммите `c2e03f26`, сборка `cargo build --release --features c-api` (Rust 1.95, Linux в WSL). Модели из `models/` распаковать `gunzip`.
2. `python tts.py` озвучивает фразы из `corpus.py` голосами Piper (`pip install piper-tts`), тихий и шумный варианты.
3. `drv.c` собирается так: `gcc -O2 -I<tinyasr>/include drv.c <tinyasr>/target/release/libtinyasr.a -o drv -lpthread -lm -ldl`. Аргументы: модель, VAD, язык, число потоков, подсказка (`-` без неё), wav-файлы. Вывод сохранить как `asr.<режим>.<условие>.<язык>.jsonl`.
4. `python haiku.py truth asr.tiny.clean ...` отправляет текст в `claude-haiku-5-5` через вход Claude Code (без ключа API), проверяет ответ обычным кодом и считает верные, переспросы и ошибки.

Whisper для сравнения: faster-whisper `small`, int8, 4 потока, beam 5, язык задан.

Замеры сделаны на ноутбуке с i7-7700HQ (AVX2), не на сервере.
