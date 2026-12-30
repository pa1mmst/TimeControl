"""Общие фикстуры pytest для TimeControl (перенос _e2e_check.py, этап 2 аудита).

Важно: app/db.py читает DATABASE_URL ПРИ ИМПОРТЕ, поэтому env выставляется
в самом начале файла, до любых импортов app.
"""
import os

# --- Изолированная тестовая база: ДО любого импорта app ---
# PYTEST_DB — своё имя файла, если несколько pytest запущены рядом.
_DB_NAME = os.environ.get("PYTEST_DB", "_pytest_run.db")
os.environ["DATABASE_URL"] = f"sqlite:///./{_DB_NAME}"
os.environ["BOT_TOKEN"] = "12345:test-e2e-token"
os.environ["BOT_WEBHOOK_SECRET"] = "test"

_DB_FILE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), _DB_NAME
)
try:
    os.remove(_DB_FILE)
except OSError:
    pass
# WAL-режим (app/db.py) создаёт файлы -wal/-shm рядом с базой — их тоже убрать.
for _side in ("-wal", "-shm"):
    try:
        os.remove(_DB_FILE + _side)
    except OSError:
        pass

import hashlib
import hmac
import json
import time
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from urllib.parse import urlencode

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from pydantic import BaseModel
from sqlalchemy.orm import Session

import app.bot.notifications as notif_mod
import app.bot.router as bot_router_mod
import app.models
from app.db import Base, SessionLocal, engine, get_db
from app.deps import require_manager_dep
from app.main import app
from app.models import Client, InventoryItem, Location, Task, TaskStatus, User
from app.schemas import PayoutOut
from app.services import payroll as payroll_service
from app.services import speech
from app.tz import today_local


# Общий расчёт приложение больше не вызывает, и адрес убран (доска #50). Старые расчёты
# в базе остались, и тесты заводят их тем же сервисом — через адрес только для тестов.
class _Close(BaseModel):
    period_start: date | None = None
    period_end: date
    created_by: int | None = None
    expected: dict[int, Decimal] | None = None


@app.post("/_test/close", response_model=list[PayoutOut],
          dependencies=[Depends(require_manager_dep)])
def _close_period(data: _Close, db: Session = Depends(get_db)):
    return payroll_service.close_period(db, data.period_start, data.period_end, data.expected)


@pytest.fixture(scope="module", autouse=True)
def fresh_db():
    """Чистая база на модуль: пересоздание всех таблиц."""
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield


@pytest.fixture(scope="module")
def client():
    return TestClient(app)


class _FakeTelegram:
    """Перехват отправки в Telegram: собирает вызовы вместо сети."""

    def __init__(self):
        self.sent = []      # (chat_id, text, reply_markup)
        self.answered = []  # (cbq, text)


@pytest.fixture(scope="module")
def fake_telegram():
    fake = _FakeTelegram()

    orig_notif_send = notif_mod.send_message
    orig_router_send = bot_router_mod.send_message
    orig_answer = bot_router_mod._answer_callback

    def fake_send(chat_id, text, reply_markup=None):
        fake.sent.append((chat_id, text, reply_markup))
        return True

    def fake_answer(cbq, text):
        fake.answered.append((cbq, text))

    notif_mod.send_message = fake_send
    bot_router_mod.send_message = fake_send
    bot_router_mod._answer_callback = fake_answer
    yield fake
    notif_mod.send_message = orig_notif_send
    bot_router_mod.send_message = orig_router_send
    bot_router_mod._answer_callback = orig_answer


def send_notices() -> None:
    """Правки затихли: отправить накопленные сообщения работникам (доска #49)."""
    notif_mod.flush_due(datetime.now(UTC).replace(tzinfo=None) + timedelta(days=1))


def make_init_data(tg_id: int, start_param: str = "") -> str:
    """Подпись initData — строго как в app/auth.py."""
    bot_token = os.environ["BOT_TOKEN"]
    user = json.dumps({"id": tg_id, "first_name": "Т", "language_code": "ru"},
                      ensure_ascii=False)
    pairs = {"user": user, "auth_date": str(int(time.time()))}
    if start_param:
        pairs["start_param"] = start_param
    data_check_string = "\n".join(f"{k}={pairs[k]}" for k in sorted(pairs))
    secret_key = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
    pairs["hash"] = hmac.new(secret_key, data_check_string.encode(),
                             hashlib.sha256).hexdigest()
    return urlencode(pairs)


def init_for(user_dict: dict) -> dict:
    """Заголовки initData пользователя (tg_id = 100000 + user_id)."""
    return {"X-Telegram-Init-Data": make_init_data(100000 + user_dict["id"])}


def seed_manager() -> dict:
    """Руководитель сеется напрямую в БД (POST /api/users manager-only)."""
    db = SessionLocal()
    boss_db = User(name="Босс", is_manager=True, is_active=True, tg_id=100001)
    db.add(boss_db)
    db.commit()
    boss = {"id": boss_db.id, "name": "Босс"}
    db.close()
    return boss


@pytest.fixture
def w(fake_telegram):
    """Хозяйство для тестов голоса (test_command, test_ask): каждому тесту — свои данные."""
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    boss = seed_manager()
    db = SessionLocal()
    people = {n: User(name=n, hourly_rate=Decimal(10), phone=p) for n, p in {
        "Ahmed Benali": "+34611000001", "Juan García": "+34611000002",
        "Андрій Мельник": "+380671112233", "Сергій Мельник": None, "Fatima Zahra": None}.items()}
    gone = User(name="Rachid Ouali", is_active=False, phone="+34699888777")
    cl, other = Client(name="Pedro Ruiz"), Client(name="Lucía Vega")
    db.add_all([*people.values(), gone, cl, other])
    db.flush()
    fields = {n: Location(name=n, client_id=c.id) for n, c in {
        "Huerta Norte": cl, "La Loma": cl, "El Pinar": other}.items()}
    db.add_all(fields.values())
    items = {n: InventoryItem(name=n, stock=q) for n, q in {"Секатор": 5, "Перчатки": 10}.items()}
    db.add_all(items.values())
    db.flush()
    jobs = {}
    for title, field in {"Обрезка": "Huerta Norte", "Полив": "La Loma", "Прополка": "El Pinar"}.items():
        jobs[title] = Task(title=title, client_id=fields[field].client_id, created_by=boss["id"],
                           status=TaskStatus.active, date_start=today_local() - timedelta(days=5),
                           locations=[fields[field]])
    db.add_all(jobs.values())
    db.commit()
    out = {"boss": boss, "gone": gone.id, "clients": {"pedro": cl.id, "lucia": other.id}}
    for kind, rows in {"p": people, "f": fields, "i": items, "j": jobs}.items():
        out[kind] = {name: row.id for name, row in rows.items()}
    db.close()
    return out


@pytest.fixture
def voice_on(tmp_path, monkeypatch):
    for name in ("asr", speech.VAD, *speech.MODELS.values()):
        (tmp_path / name).write_bytes(b"x")
    (tmp_path / "anthropic.key").write_text("test-key\n", encoding="utf-8")
    monkeypatch.setenv("VOICE_DIR", str(tmp_path))
    return tmp_path
