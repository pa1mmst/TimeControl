"""Доска #30: часы, которые записал руководитель, сразу видны работнику.

Руководитель расставил людей и нажал «Всем по 8 ч» — у работника на «Сегодня»
стоит «Записано сегодня: 8 ч», а на «Часы» (история) есть строка за сегодня.
Вечером по испанскому времени (в UTC это уже или ещё другой день) — так же.
"""
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

from app import tz
from app.db import SessionLocal
from app.models import Client, Task, TaskStatus, User
from tests.conftest import init_for, make_init_data, seed_manager

TG_NAT = 280001
TG_OLD = 280002


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    db = SessionLocal()
    nat = User(name="Natalia", hourly_rate=Decimal("10.00"), is_active=True, tg_id=TG_NAT)
    old = User(name="Olga", hourly_rate=Decimal("10.00"), is_active=True, tg_id=TG_OLD)
    cl = Client(name="Antonio Pérez")
    db.add_all([nat, old, cl])
    db.commit()
    start = tz.today_local() - timedelta(days=5)
    job = Task(title="Recogida", client_id=cl.id, status=TaskStatus.active,
               created_by=boss["id"], date_start=start)
    db.add(job)
    db.commit()
    w = {"boss": boss, "nat": nat.id, "old": old.id, "job": job.id}
    db.close()
    return w


def _worker(client, path, tg_id=TG_NAT):
    r = client.get(path, headers={"X-Telegram-Init-Data": make_init_data(tg_id)})
    assert r.status_code == 200, r.text
    return r.json()


def _manager_writes_hours(client, world, d: date, user_ids):
    h = init_for(world["boss"])
    r = client.post("/api/day/assign", headers=h, json={
        "work_date": d.isoformat(), "task_id": world["job"], "user_ids": user_ids})
    assert r.status_code == 200, r.text
    r = client.post("/api/day/hours", headers=h, json={
        "work_date": d.isoformat(), "task_id": world["job"], "hours": "8"})
    assert r.status_code == 200, r.text


def _freeze_madrid(monkeypatch, local_hour: int):
    """Сейчас в Мадриде local_hour:30 сегодняшнего (реального) дня."""
    real = tz.today_local()
    madrid_now = datetime(real.year, real.month, real.day, local_hour, 30, tzinfo=tz.TZ)

    class _Fake(datetime):
        @classmethod
        def now(cls, tz_=None):
            return madrid_now.astimezone(tz_) if tz_ else madrid_now.replace(tzinfo=None)

    monkeypatch.setattr(tz, "datetime", _Fake)
    return madrid_now


def test_1_late_evening_hours_show_on_today_and_hours(client, world, monkeypatch):
    # 23:30 в Мадриде — в UTC зимой 22:30, летом 21:30; сегодня по Мадриду не меняется.
    now = _freeze_madrid(monkeypatch, 23)
    today = now.date()
    assert today == tz.today_local()
    _manager_writes_hours(client, world, today, [world["nat"]])

    tasks = _worker(client, "/api/me/today")["tasks"]
    assert [t["id"] for t in tasks] == [world["job"]]
    assert Decimal(str(tasks[0]["my_hours_today"])) == 8
    hist = _worker(client, "/api/me/history")
    assert [(r["date"], Decimal(str(r["hours"]))) for r in hist] == [(today.isoformat(), 8)]


def test_2_hours_stay_on_today_when_the_job_is_closed_afterwards(client, world):
    db = SessionLocal()
    db.get(Task, world["job"]).status = TaskStatus.done
    db.commit()
    db.close()
    data = _worker(client, "/api/me/today")
    assert [t["id"] for t in data["tasks"]] == [world["job"]]
    assert Decimal(str(data["hours_today"])) == 8


def test_3_worker_without_hours_sees_none(client, world):
    data = _worker(client, "/api/me/today", TG_OLD)
    assert data["tasks"] == [] and Decimal(str(data["hours_today"])) == 0


def test_4_today_card_draws_the_hours_the_server_sends():
    """Сервер отдавал my_hours_today и после #27, но экран «Сегодня» его не рисовал —
    именно так записанные руководителем часы «не появились». Браузер не нужен:
    достаточно, что карточка работы читает это поле."""
    from pathlib import Path

    src = (Path(__file__).resolve().parent.parent / "webapp" / "src" / "60_today.js").read_text(
        encoding="utf-8")
    assert "tk.my_hours_today" in src and "today-hours" in src
