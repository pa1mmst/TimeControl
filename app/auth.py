"""
Общая проверка подписи Telegram initData (шаг 1).

Логика проверки вынесена из app/routers/miniapp.py БЕЗ изменений:
- parse_qsl возвращает ДЕКОДИРОВАННЫЕ пары — data_check_string собирается
  из них (фикс 4a4219f, не менять на сырые URL-encoded значения);
- hash исключается, ключ = HMAC(bot_token, "WebAppData");
- initData старше суток отклоняется: приложение, открытое утром, вечером
  записывает часы (доска #46; было 6 часов).

miniapp.py и deps.get_actor используют одну и ту же функцию.
"""
import hashlib
import hmac
import json
import logging
import os
import time
from urllib.parse import parse_qsl

from app.errors import AppError

logger = logging.getLogger("auth")


def check_init_data(init_data: str) -> dict:
    """
    Проверяет подпись initData. Возвращает декодированные пары как словарь
    (без hash) или бросает AppError 401 (текст — на языке человека). Код идентичен
    miniapp._check_signature — единая точка правды.
    """
    bot_token = os.getenv("BOT_TOKEN", "")
    if not bot_token:
        logger.error("initData: нет BOT_TOKEN")
        raise AppError(401, "err_auth_config")

    try:
        pairs_list = parse_qsl(init_data, keep_blank_values=True)
    except ValueError:
        raise AppError(401, "err_auth_invalid")

    pairs = dict(pairs_list)
    received_hash = pairs.pop("hash", "")
    if not received_hash:
        raise AppError(401, "err_auth_invalid")

    data_check_string = "\n".join(
        f"{k}={v}" for k, v in sorted(pairs_list) if k != "hash"
    )
    secret_key = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
    calculated = hmac.new(
        secret_key, data_check_string.encode(), hashlib.sha256
    ).hexdigest()

    # байты: подпись приходит от кого угодно, на не-ASCII строке compare_digest падает
    if not hmac.compare_digest(calculated.encode(), received_hash.encode()):
        logger.warning("initData: подпись не совпала (user_raw=%s)", pairs.get("user", "")[:80])
        raise AppError(401, "err_auth_invalid")

    auth_date = pairs.get("auth_date")
    if not auth_date:
        raise AppError(401, "err_auth_invalid")
    try:
        window = int(os.getenv("INIT_DATA_MAX_AGE", "86400"))  # 24 ч
        if time.time() - int(auth_date) > window:
            logger.warning("initData: устарел (auth_date=%s)", auth_date)
            # По заголовку приложение отличает «вход устарел» от «вход поддельный»
            # и говорит закрыть и открыть его снова (доска #46).
            raise AppError(401, "err_auth_expired", headers={"X-Auth": "expired"})
    except ValueError:
        raise AppError(401, "err_auth_invalid")

    return pairs


def tg_id_from_init_data(init_data: str) -> int:
    """Проверяет подпись и извлекает tg_id пользователя Telegram."""
    pairs = check_init_data(init_data)
    tg_user = pairs.get("user")
    if not tg_user:
        raise AppError(401, "err_auth_invalid")
    try:
        tg_user = json.loads(tg_user)
    except json.JSONDecodeError:
        raise AppError(401, "err_auth_invalid")
    tg_id = tg_user.get("id")
    if not tg_id:
        raise AppError(401, "err_auth_invalid")
    return tg_id
