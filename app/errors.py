"""Ошибки API с ключом перевода (ТЗ 4.3).

Сервисы и роутеры поднимают AppError(status, "ключ", **параметры) — без текста.
Текст берётся из app/i18n/*.json на языке ТЕКУЩЕГО пользователя: require_actor
кладёт его язык в request.state.lang, а обработчик ниже собирает detail.
Пока человек не опознан (вход), язык берётся из его Telegram (request_lang).
"""
import json
from urllib.parse import parse_qsl

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.bot.i18n import t_plain


class AppError(HTTPException):
    """HTTP-ошибка с ключом перевода и параметрами подстановки."""

    def __init__(self, status_code: int, key: str, headers: dict | None = None, **params):
        super().__init__(status_code=status_code, detail=key, headers=headers)
        self.key = key
        self.params = params

    def render(self, lang) -> str:
        return t_plain(lang, self.key, **self.params)


def request_lang(request: Request) -> str:
    """Язык ответа: пользователя, а до входа — языка его Telegram.

    initData здесь не проверяется: от него берётся только язык текста.
    """
    lang = getattr(request.state, "lang", None)
    if lang:
        return lang
    try:
        data = dict(parse_qsl(request.headers.get("x-telegram-init-data", "")))
        code = str(json.loads(data["user"])["language_code"])
    except (ValueError, KeyError, TypeError):
        code = request.headers.get("accept-language", "")
    code = code[:2].lower()
    return code if code in ("uk", "es") else "ru"


async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    return JSONResponse(
        {"detail": exc.render(request_lang(request))}, status_code=exc.status_code,
        headers=getattr(exc, "headers", None),
    )


def _validation_key(error: dict) -> str:
    """Тип ошибки pydantic -> понятный человеку ключ."""
    kind = error["type"]
    if "map_url" in error.get("loc", ()):
        return "err_map_url"
    if kind in ("missing", "string_too_short"):
        return "err_field_required"
    if kind == "string_too_long":
        return "err_too_long"
    if kind.startswith(("decimal", "int_", "float", "finite", "greater_than", "less_than")):
        return "err_bad_number"
    if kind.startswith("date"):
        return "err_bad_date"
    return "err_bad_value"


async def validation_error_handler(request: Request, exc: RequestValidationError):
    """Ошибки проверки полей — тоже на языке человека, не списком по-английски.

    Свои проверки из app/schemas имеют тип «err_…» — это и есть ключ перевода.
    """
    errors = exc.errors()
    lang = request_lang(request)
    for error in errors:
        if error["type"].startswith("err_"):
            text = t_plain(lang, error["type"], **(error.get("ctx") or {}))
            return JSONResponse({"detail": text}, status_code=422)
    key = _validation_key(errors[0]) if errors else "err_bad_value"
    return JSONResponse({"detail": t_plain(lang, key)}, status_code=422)
