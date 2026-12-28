"""Доска #63: под «Сегодня» у работника только поля, куда его назначили на сегодня.

Поле почти каждый день новое. Пока руководитель никого не расставил, старые незакрытые
работы человека «сегодняшними» не показываются (и их голосовое «как проехать» не слышно).
"""
from datetime import timedelta
from decimal import Decimal

import pytest

from app.bot import router as bot_router
from app.db import SessionLocal
from app.models import (
    Client,
    DayAssignment,
    FieldVoice,
    Location,
    Task,
    TaskAssignment,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
BEFORE = TODAY - timedelta(days=2)
TG_ANA, TG_BOB = 630001, 630002


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    with SessionLocal() as db:
        cl = Client(name="Antonio")
        ana = User(name="Ana", hourly_rate=Decimal("10.00"), is_active=True, tg_id=TG_ANA)
        bob = User(name="Bob", hourly_rate=Decimal("10.00"), is_active=True, tg_id=TG_BOB)
        db.add_all([cl, ana, bob])
        db.flush()
        old_field = Location(client_id=cl.id, name="Старое поле")
        new_field = Location(client_id=cl.id, name="Новое поле")
        old = Task(title="Позавчера", client_id=cl.id, status=TaskStatus.active,
                   created_by=boss["id"], date_start=BEFORE, locations=[old_field])
        new = Task(title="Сегодня", client_id=cl.id, status=TaskStatus.active,
                   created_by=boss["id"], date_start=TODAY, locations=[new_field])
        db.add_all([old, new])
        db.flush()
        for loc in (old_field, new_field):
            db.add(FieldVoice(location_id=loc.id, rev=1, seconds=2, audio=b"x"))
        db.add(TaskAssignment(task_id=old.id, user_id=ana.id))
        db.add(TaskAssignment(task_id=new.id, user_id=bob.id))
        db.add(DayAssignment(work_date=BEFORE, user_id=ana.id, task_id=old.id,
                             created_by=boss["id"]))
        db.add(WorkEntry(user_id=ana.id, task_id=old.id, work_date=BEFORE, hours=Decimal(8),
                         rate_snapshot=Decimal(10), entered_by=boss["id"]))
        db.commit()
        return {"boss": boss, "ana": ana.id, "bob": bob.id, "old": old.id, "new": new.id,
                "old_field": old_field.id, "new_field": new_field.id}


def _as(tg_id):
    return {"X-Telegram-Init-Data": make_init_data(tg_id)}


def _get(client, path, tg_id=TG_ANA):
    r = client.get(path, headers=_as(tg_id))
    assert r.status_code == 200, r.text
    return r.json()


def _shown(client, tg_id=TG_ANA):
    data = _get(client, "/api/me/today", tg_id)
    return [t["id"] for t in data["tasks"]], data["day_planned"]


def _voice(client, loc_id, tg_id=TG_ANA):
    return client.get(f"/api/voice/{loc_id}", headers=_as(tg_id)).status_code


def _day(client, world, path, **body):
    r = client.post(f"/api/day/{path}", headers=init_for(world["boss"]),
                    json={"work_date": TODAY.isoformat(), **body})
    assert r.status_code == 200, r.text


def test_1_morning_before_anyone_is_placed(client, world):
    assert _shown(client) == ([], False)
    assert _voice(client, world["old_field"]) == 404


def test_2_day_planned_without_this_person(client, world):
    _day(client, world, "assign", task_id=world["new"], user_ids=[world["bob"]])
    assert _shown(client) == ([], True)
    assert _shown(client, TG_BOB) == ([world["new"]], True)
    assert _voice(client, world["old_field"]) == 404


def test_3_placed_sees_only_that_field(client, world):
    _day(client, world, "assign", task_id=world["new"],
         user_ids=[world["bob"], world["ana"]])
    assert _shown(client) == ([world["new"]], True)
    assert _voice(client, world["new_field"]) == 200
    assert _voice(client, world["old_field"]) == 404


def test_4_past_hours_and_money_stay(client, world):
    history = _get(client, "/api/me/history")
    assert [(r["date"], Decimal(str(r["hours"]))) for r in history] == [(BEFORE.isoformat(), 8)]
    assert Decimal(str(_get(client, "/api/me/money")["to_pay"])) == 80


def test_5_removed_from_the_job_is_not_sent_there(client, world):
    r = client.delete(f"/api/tasks/{world['new']}/assignments/{world['ana']}",
                      headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    assert _shown(client) == ([], True)
    assert _voice(client, world["new_field"]) == 404


def test_6_placed_on_a_job_closed_since_shows_no_old_one(client, world):
    _day(client, world, "assign", task_id=world["new"], user_ids=[world["ana"]], mode="add")
    with SessionLocal() as db:
        db.get(Task, world["new"]).status = TaskStatus.done
        db.commit()
    assert _shown(client) == ([], True)
    assert _voice(client, world["old_field"]) == 404


def test_7_only_assigned_person_did_not_come_day_stays_planned(client, world):
    with SessionLocal() as db:
        db.query(DayAssignment).filter(DayAssignment.work_date == TODAY).delete()
        db.get(Task, world["new"]).status = TaskStatus.active
        db.commit()
    assert _shown(client) == ([], False)
    _day(client, world, "person-hours", task_id=world["new"], user_id=world["bob"], hours="0")
    assert _shown(client) == ([], False)  # ничего не записано: дня ещё нет
    _day(client, world, "assign", task_id=world["new"], user_ids=[world["bob"]])
    _day(client, world, "person-hours", task_id=world["new"], user_id=world["bob"], hours="8")
    _day(client, world, "person-hours", task_id=world["new"], user_id=world["bob"], hours="0")
    with SessionLocal() as db:
        assert not db.query(DayAssignment).filter(DayAssignment.work_date == TODAY).count()
    assert _shown(client) == ([], True)


@pytest.mark.parametrize("text", ["/start", "/today", "Сегодня", "8"])
def test_8_bot_reply_to_a_worker_names_no_field(client, world, monkeypatch, text):
    sent = []
    monkeypatch.setattr(bot_router, "WEBHOOK_SECRET", "s63")
    monkeypatch.setattr(bot_router, "send_message",
                        lambda chat_id, reply, **kw: sent.append((reply, kw)))
    r = client.post("/bot/webhook", headers={"X-Telegram-Bot-Api-Secret-Token": "s63"},
                    json={"message": {"chat": {"id": TG_ANA}, "from": {"id": TG_ANA},
                                      "text": text}})
    assert r.status_code == 200, r.text
    assert len(sent) == 1
    for secret in ("Старое поле", "Позавчера", "Новое поле"):
        assert secret not in str(sent)
