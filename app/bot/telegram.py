"""
Тонкая обёртка над Telegram Bot API. Никакой бизнес-логики.
Переменные окружения:
  BOT_TOKEN          — токен бота от @BotFather
  BOT_WEBHOOK_URL    — публичный URL, например https://example.com/bot/webhook
  BOT_WEBHOOK_SECRET — произвольная строка; Telegram будет присылать её
                       в заголовке, чтобы никто чужой не дёргал webhook

Уведомления уходят асинхронно через пул потоков (аудит, п.28):
10 получателей больше не держат HTTP-запрос до 100 с. Отправка
fire-and-forget: при остановке сервера неотправленные уведомления
теряются — для уведомлений это осознанное решение.
"""
import logging
import os
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

import httpx

log = logging.getLogger("bot")

BOT_TOKEN = os.getenv("BOT_TOKEN", "")
WEBHOOK_URL = os.getenv("BOT_WEBHOOK_URL", "")
# Без дефолта (аудит, п.4): секрет по умолчанию "change-me" — известная строка.
WEBHOOK_SECRET = os.getenv("BOT_WEBHOOK_SECRET", "")

_API = f"https://api.telegram.org/bot{BOT_TOKEN}"

# Один клиент на модуль: reuse соединений вместо нового TLS на каждое
# сообщение. Пул потоков: send_message только ставит задачу в очередь
# и сразу возвращается — HTTP-запрос бота не ждёт Telegram.
_client = httpx.Client(timeout=10)
_executor = ThreadPoolExecutor(
    max_workers=4, thread_name_prefix="tg-send"
)


def _post_send_message(chat_id: int, text: str, reply_markup: dict | None) -> bool:
    """Фактический POST. Ошибки только в лог, не наверх. False — точно не дошло и можно
    повторить; отказ (бота заблокировали) и «может, и дошло» повторять не надо."""
    payload: dict = {"chat_id": chat_id, "text": text, "parse_mode": "HTML"}
    if reply_markup is not None:
        payload["reply_markup"] = reply_markup
    try:
        r = _client.post(f"{_API}/sendMessage", json=payload)
        if r.status_code != 200:
            log.warning("sendMessage %s: %s", r.status_code, r.text[:300])
        return r.status_code != 429 and r.status_code < 500
    except httpx.HTTPError as e:
        log.warning("sendMessage failed: %s", e)
        return not isinstance(e, (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout))


def deliver(chat_id: int, text: str, reply_markup: dict | None = None) -> bool:
    """Отправить сейчас и дождаться ответа — из фонового потока, не из запроса.
    False — не дошло, повторить позже."""
    return _post_send_message(chat_id, text, reply_markup)


def send_document(chat_id: int, filename: str, data: bytes, caption: str) -> bool:
    """Отправить файл сейчас и дождаться ответа: человеку говорят, пришёл ли он (доска #79)."""
    if not BOT_TOKEN:
        log.warning("BOT_TOKEN не задан, файл не отправлен")
        return False
    try:
        r = _client.post(f"{_API}/sendDocument", data={"chat_id": str(chat_id), "caption": caption},
                         files={"document": (filename, data, "application/pdf")}, timeout=30)
    except httpx.HTTPError as e:
        # без текста исключения: в нём может оказаться адрес с токеном
        log.warning("sendDocument failed: %s", type(e).__name__)
        return False
    if r.status_code != 200:
        log.warning("sendDocument %s: %s", r.status_code, r.text[:300])
    return r.status_code == 200


def send_message(chat_id: int, text: str, reply_markup: dict | None = None) -> bool:
    """
    Отправка сообщения — fire-and-forget через пул потоков (аудит, п.28):
    ставит задачу в очередь и сразу возвращает True. Ошибки доставки
    логируются в воркере и НЕ поднимаются наверх: недоставленное
    уведомление не должно ломать бизнес-операцию (создание задания,
    правку часов и т.д.).
    """
    if not BOT_TOKEN:
        log.warning("BOT_TOKEN не задан, сообщение не отправлено")
        return False
    _executor.submit(_post_send_message, chat_id, text, reply_markup)
    return True


# Для ссылок-приглашений нужны имя бота и то, включён ли у него главный Mini App
# (BotFather → Configure Mini App): тогда ссылка открывает приложение сразу (доска #24).
# BOT_USERNAME и BOT_MAIN_APP=1/0 необязательны: без них спрашиваем у Telegram.
_bot_username = os.getenv("BOT_USERNAME", "").lstrip("@") or None
_main_app_env = os.getenv("BOT_MAIN_APP", "")
_has_main_app = _main_app_env == "1"


def _ask_bot() -> None:
    global _bot_username, _has_main_app
    if not BOT_TOKEN:
        return
    try:
        r = _client.post(f"{_API}/getMe")
        me = r.json()["result"]
        _bot_username = me["username"]
        if not _main_app_env:
            _has_main_app = bool(me.get("has_main_web_app"))
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as e:
        # без текста исключения: в нём может оказаться адрес с токеном
        log.warning("getMe failed: %s", type(e).__name__)


def bot_username() -> str | None:
    """Имя бота без @ или None, если узнать не получилось."""
    if not _bot_username:
        _ask_bot()
    return _bot_username


def bot_has_main_app() -> bool:
    """Открывает ли t.me/<бот>?startapp=… приложение.

    «Нет» не запоминаем: владелец может включить Mini App в BotFather, пока
    сервер работает.
    """
    if not _has_main_app and not _main_app_env:
        _ask_bot()
    return _has_main_app


def mini_app_url() -> str | None:
    """https-адрес Mini App (/app на том же сервере, что и webhook)."""
    parts = urlsplit(WEBHOOK_URL)
    if parts.scheme != "https" or not parts.netloc:
        return None
    return f"https://{parts.netloc}/app"


def setup_webhook() -> None:
    """Регистрирует webhook. Вызвать один раз (или на старте приложения)."""
    if not (BOT_TOKEN and WEBHOOK_URL and WEBHOOK_SECRET):
        log.error(
            "BOT_TOKEN/BOT_WEBHOOK_URL/BOT_WEBHOOK_SECRET не заданы — "
            "webhook НЕ установлен"
        )
        return
    r = _client.post(
        f"{_API}/setWebhook",
        json={
            "url": WEBHOOK_URL,
            "secret_token": WEBHOOK_SECRET,
            "allowed_updates": ["message", "callback_query"],
        },
    )
    log.info("setWebhook: %s %s", r.status_code, r.text[:200])
