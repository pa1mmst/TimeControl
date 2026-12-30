"""Главный файл приложения. Подключает все модули (роутеры)."""
import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()  # читает .env из рабочей папки (BOT_TOKEN и т.д.)

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.bot.notifications import start_sender
from app.bot.router import router as bot_router
from app.bot.telegram import BOT_TOKEN, setup_webhook
from app.errors import AppError, app_error_handler, validation_error_handler
from app.headers import security_headers
from app.routers import (
    aggregates,
    clients,
    command,
    day,
    geo,
    inventory,
    invite,
    messages,
    miniapp,
    payroll,
    reports,
    tasks,
    users,
    voice,
    work_entries,
)
from app.version import RUNNING_COMMIT


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Старт/остановка приложения (замена устаревшего on_event, аудит п.15)."""
    setup_webhook()  # no-op, если BOT_TOKEN/BOT_WEBHOOK_URL не заданы
    # Сообщения работнику копятся и уходят, когда правки затихли (доска #49).
    stop = start_sender() if BOT_TOKEN else None
    yield
    if stop:
        stop.set()


# В проде (ENV=prod) документация API закрыта (аудит, п.5).
_IS_PROD = os.getenv("ENV") == "prod"
app = FastAPI(
    title="AgroWork",
    docs_url=None if _IS_PROD else "/docs",
    redoc_url=None if _IS_PROD else "/redoc",
    openapi_url=None if _IS_PROD else "/openapi.json",
    lifespan=lifespan,
)

app.middleware("http")(security_headers)
# Сжимает само приложение (доска #50): настройки веб-сервера перед ним не меняются.
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_exception_handler(AppError, app_error_handler)
app.add_exception_handler(RequestValidationError, validation_error_handler)
app.include_router(miniapp.router)
app.include_router(invite.router)  # вход по приглашению: ещё не пользователь (#24)
app.include_router(users.router)
app.include_router(clients.router)
app.include_router(geo.router)
app.include_router(voice.router)
app.include_router(tasks.router)
app.include_router(work_entries.router)
app.include_router(payroll.router)
app.include_router(reports.router)
app.include_router(inventory.router)
app.include_router(bot_router)
app.include_router(aggregates.router)  # агрегатные read-only эндпоинты Mini App v4
app.include_router(command.router)  # голосом вместо ручного ввода (#78)
app.include_router(day.router)  # день руководителя: расстановка утром, часы вечером (#16)
app.include_router(messages.router)  # «Написать людям» (#82)

# ---- Telegram Mini App (статика) ----
_WEBAPP_DIR = Path(__file__).resolve().parent.parent / "webapp"

@app.get("/")
@app.get("/app")
def mini_app():
    """Главная страница Mini App (одна и та же на / и /app)."""
    return FileResponse(
        _WEBAPP_DIR / "index.html",
        headers={"Cache-Control": "no-store, must-revalidate"},
    )

app.mount("/app/static", StaticFiles(directory=str(_WEBAPP_DIR)), name="webapp")

@app.get("/health")
def health():
    """Проверка, что сервер жив (для мониторинга/скриптов)."""
    return {"status": "ok"}


@app.get("/version")
def version():
    """Коммит, с которого запущен процесс (деплой сверяет его с SHA, тикет #26)."""
    return {"commit": RUNNING_COMMIT}
