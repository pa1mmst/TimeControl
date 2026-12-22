"""/api/users/me отдаёт зону хозяйства и «сегодня» в ней (доска #33).

По ним Mini App считает «сегодня» вместо даты из часов телефона: у руководителя
в Киеве около полуночи уже следующий день, и часы уходили не в тот день.
"""
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest

from app import tz as app_tz
from app.db import SessionLocal
from app.models import Payout, PayoutStatus, User
from app.services import payroll
from tests.conftest import make_init_data

TG_ID = 330001


@pytest.fixture(scope="module")
def scenario(fresh_db, client):
    db = SessionLocal()
    db.add(User(name="Руководитель", is_manager=True, is_active=True, tg_id=TG_ID))
    db.commit()
    db.close()
    return client


def _stop_clock(monkeypatch, module, utc_now):
    instant = datetime.fromisoformat(utc_now).replace(tzinfo=UTC)

    class _Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            # без зоны — часы сервера (UTC)
            return instant.astimezone(tz) if tz else instant.replace(tzinfo=None)

    monkeypatch.setattr(module, "datetime", _Clock)


@pytest.mark.parametrize("utc_now, farm_day", [
    ("2026-01-15T22:30:00", "2026-01-15"),  # 23:30 в Мадриде (в Киеве уже 16-е)
    ("2026-01-15T23:30:00", "2026-01-16"),  # 00:30 в Мадриде, по UTC ещё 15-е
    ("2026-07-15T22:30:00", "2026-07-16"),  # летом Мадрид — UTC+2
])
def test_me_today_is_farm_date(scenario, monkeypatch, utc_now, farm_day):
    _stop_clock(monkeypatch, app_tz, utc_now)
    r = scenario.get("/api/users/me",
                     headers={"X-Telegram-Init-Data": make_init_data(TG_ID)})
    assert r.status_code == 200
    assert r.json()["tz"] == "Europe/Madrid"
    assert r.json()["today"] == farm_day


def test_mark_paid_stamps_farm_date(scenario, monkeypatch):
    """«Выплачено дд.мм» — по Мадриду, а не по часам сервера (UTC)."""
    db = SessionLocal()
    boss = db.query(User).filter(User.tg_id == TG_ID).one()
    payout = Payout(user_id=boss.id, period_start=date(2026, 1, 1), period_end=date(2026, 1, 15),
                    gross=Decimal(10), advances_total=Decimal(0), net=Decimal(10),
                    status=PayoutStatus.accrued)
    db.add(payout)
    db.commit()
    _stop_clock(monkeypatch, payroll, "2026-01-15T23:30:00")  # 00:30 16-го в Мадриде
    payroll.set_payout_status(db, payout=payout, new_status=PayoutStatus.paid, actor_id=boss.id)
    db.refresh(payout)
    assert payout.paid_at == datetime(2026, 1, 16, 0, 30)
    db.close()
