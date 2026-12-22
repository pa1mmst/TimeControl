"""/api/users/me отдаёт зону хозяйства и «сегодня» в ней (доска #33).

По ним Mini App считает «сегодня» вместо даты из часов телефона: у руководителя
в Киеве около полуночи уже следующий день, и часы уходили не в тот день.
"""
from datetime import UTC, datetime

import pytest

from app import tz as app_tz
from app.db import SessionLocal
from app.models import User
from tests.conftest import make_init_data

TG_ID = 330001


@pytest.fixture(scope="module")
def scenario(fresh_db, client):
    db = SessionLocal()
    db.add(User(name="Руководитель", is_manager=True, is_active=True, tg_id=TG_ID))
    db.commit()
    db.close()
    return client


@pytest.mark.parametrize("utc_now, farm_day", [
    ("2026-01-15T22:30:00", "2026-01-15"),  # 23:30 в Мадриде (в Киеве уже 16-е)
    ("2026-01-15T23:30:00", "2026-01-16"),  # 00:30 в Мадриде, по UTC ещё 15-е
    ("2026-07-15T22:30:00", "2026-07-16"),  # летом Мадрид — UTC+2
])
def test_me_today_is_farm_date(scenario, monkeypatch, utc_now, farm_day):
    instant = datetime.fromisoformat(utc_now).replace(tzinfo=UTC)

    class _Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz)

    monkeypatch.setattr(app_tz, "datetime", _Clock)
    r = scenario.get("/api/users/me",
                     headers={"X-Telegram-Init-Data": make_init_data(TG_ID)})
    assert r.status_code == 200
    assert r.json()["tz"] == "Europe/Madrid"
    assert r.json()["today"] == farm_day
