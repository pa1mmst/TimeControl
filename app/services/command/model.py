"""Запрос к Claude Haiku 5.5: фраза голосом → JSON с командами (доска #78) и перевод текстов
руководителя (services/translate, доска #82).

Что именно уходит — prompt. Ключ лежит в файле на сервере (VOICE_DIR/anthropic.key) и не
попадает ни в телефон, ни в журнал. Предел расходов стоит в кабинете Anthropic, а здесь —
предел фраз в день: кнопка, которую заело, не должна тратить деньги.
"""
import importlib
import logging
import threading
from datetime import date

from app.errors import AppError
from app.services.command import prompt
from app.services.speech import voice_dir
from app.tz import today_local

log = logging.getLogger(__name__)

MODEL = "claude-haiku-5-5"
MAX_TOKENS = 4000
TIMEOUT = 20.0   # секунд на попытку
MAX_PER_DAY = 300
_warm = threading.Event()
_count_lock = threading.Lock()
_count: tuple[date, int] = (date.min, 0)


def _read(name: str) -> str | None:
    try:
        return (voice_dir() / name).read_text(encoding="utf-8-sig").strip() or None
    except (OSError, UnicodeDecodeError):
        return None


def _key() -> str | None:
    return _read("anthropic.key")


def available() -> bool:
    return _key() is not None


def warm_up() -> None:
    """Библиотека грузится секунды: при запуске сервера её не ждём, а первую фразу опережаем."""
    if not _warm.is_set():
        _warm.set()
        threading.Thread(target=importlib.import_module, args=("anthropic",), daemon=True).start()


def _count_one() -> None:
    global _count
    with _count_lock:
        today = today_local()
        used = _count[1] if _count[0] == today else 0
        if used >= MAX_PER_DAY:
            raise AppError(429, "err_command_limit")
        _count = (today, used + 1)


def _refused(err: Exception) -> str:
    """Что сказать человеку: ключ не годится или кончились деньги — повторять бесполезно."""
    status = getattr(err, "status_code", None)
    said = str(getattr(err, "body", "")).lower()
    if status == 402 or "credit balance" in said or "usage limits" in said or "spend_limit" in said:
        return "err_command_paid"
    # 403 бывает и от прокси, 404 — про модель: ключ тут ни при чём.
    if status == 401 or "permission_error" in said or "has been disabled" in said \
            or status in (400, 404) and "workspace" in said:
        return "err_command_key"
    return "err_command_model"


def propose(system: str, phrase: str) -> str:
    """Ответ модели как есть; разбирает и проверяет его draft.read."""
    return ask(system, prompt.phrase(phrase))


def ask(system: str, content: str, max_tokens: int = MAX_TOKENS) -> str:
    """Один запрос модели (фраза голосом, перевод); "" — модель не договорила."""
    import anthropic  # не наверху файла: см. warm_up

    _count_one()
    # Ключ на всю организацию требует назвать workspace в каждом запросе; ключу одного он не нужен.
    space = _read("anthropic.workspace")
    try:
        with anthropic.Anthropic(
                api_key=_key(), timeout=TIMEOUT, max_retries=1,
                default_headers={"anthropic-workspace-id": space} if space else None) as client:
            answer = client.messages.create(
                model=MODEL, max_tokens=max_tokens, system=system,
                output_config={"effort": "low"},
                messages=[{"role": "user", "content": content}])
        if answer.stop_reason != "end_turn":
            log.warning("voice: model stopped: %s", answer.stop_reason)
            return ""
        return "".join(b.text for b in answer.content if b.type == "text")
    except (anthropic.AnthropicError, ValueError, AttributeError, TypeError) as err:
        # Ответ 200, но не от модели (страница прокси), — тоже «не получилось». Вид ошибки и номер — без текста: в нём могла бы оказаться фраза.
        code = _refused(err)
        log.error("voice: model failed: %s %s %s", type(err).__name__,
                  getattr(err, "status_code", ""), code)
        # 424 — повторять бесполезно: приложение не предложит «Повторить».
        raise AppError(503 if code == "err_command_model" else 424, code) from None
