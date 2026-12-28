"""Экран работника (доска #27): что сервер отдаёт человеку о нём самом.

«Было N ч» после правки руководителя, адрес и карта поля, «Сегодня работы нет»,
когда день расставлен без него, и никаких чужих данных.
"""
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    Client,
    DayAssignment,
    Location,
    Task,
    TaskAssignment,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
TG_ANA = 270001
TG_BOB = 270002


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    db = SessionLocal()
    ana = User(name="Ana", hourly_rate=Decimal("10.00"), is_active=True, tg_id=TG_ANA)
    bob = User(name="Bob", hourly_rate=Decimal("20.00"), is_active=True, tg_id=TG_BOB)
    cl = Client(name="Antonio Pérez")
    db.add_all([ana, bob, cl])
    db.commit()
    loc = Location(client_id=cl.id, name="Campo 3", address="Camino del Río, 12",
                   map_url="https://maps.app.goo.gl/x1")
    job = Task(title="Recogida", client_id=cl.id, status=TaskStatus.active,
               created_by=boss["id"], date_start=TODAY)
    other = Task(title="Poda", client_id=cl.id, status=TaskStatus.active,
                 created_by=boss["id"], date_start=TODAY)
    db.add_all([loc, job, other])
    db.commit()
    db.add(TaskLocation(task_id=job.id, location_id=loc.id))
    db.add_all([TaskAssignment(task_id=job.id, user_id=ana.id),
                TaskAssignment(task_id=job.id, user_id=bob.id),
                TaskAssignment(task_id=other.id, user_id=bob.id)])
    entry = WorkEntry(user_id=ana.id, task_id=job.id, location_id=loc.id, work_date=TODAY,
                      hours=Decimal(8), rate_snapshot=Decimal(10), entered_by=ana.id)
    db.add(entry)
    db.commit()
    w = {"boss": boss, "ana": ana.id, "bob": bob.id, "job": job.id, "other": other.id,
         "entry": entry.id}
    db.close()
    return w


def _as(tg_id):
    return {"X-Telegram-Init-Data": make_init_data(tg_id)}


def _history(client, tg_id=TG_ANA):
    r = client.get("/api/me/history", headers=_as(tg_id))
    assert r.status_code == 200, r.text
    return r.json()


def _set_hours(client, world, hours):
    r = client.patch(f"/work-entries/{world['entry']}", json={"hours": hours},
                     headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text


def _jobs(client, tg_id):
    r = client.get("/api/me/today", headers=_as(tg_id))
    assert r.status_code == 200, r.text
    return r.json()["tasks"]


def test_1_untouched_entry_has_no_old_value(client, world):
    assert [e["hours_was"] for e in _history(client)] == [None]


def test_2_first_value_is_shown_after_corrections(client, world):
    _set_hours(client, world, "7")
    _set_hours(client, world, "6")
    row = _history(client)[0]
    assert (Decimal(str(row["hours_was"])), Decimal(str(row["hours"]))) == (8, 6)


def test_3_returned_to_first_value_is_not_a_change(client, world):
    _set_hours(client, world, "8")
    assert _history(client)[0]["hours_was"] is None


def test_4_today_has_field_and_map_but_no_customer_address_or_coworkers(client, world):
    job = _jobs(client, TG_ANA)[0]
    field = dict(job["locations"][0])
    assert field.pop("id")
    assert [field] == [{"name": "Campo 3", "note": None, "voice": None,
                        "map_url": "https://maps.app.goo.gl/x1"}]
    assert "workers" not in job and "Bob" not in str(job)
    assert "Antonio" not in str(job) and "Camino" not in str(job)


def test_4a_no_worker_answer_names_the_customer_or_the_field_data(client, world):
    """Доска #55: ни «Задания», ни карточка работы не отдают заказчика, адрес и культуру."""
    with SessionLocal() as db:
        loc = db.get(Task, world["job"]).locations[0]
        loc.place, loc.crop, loc.lat, loc.lon = "Pla de Corbera", "citrus", 39.162178, -0.387316
        loc.note = "Заезд у колодца"
        loc_id = loc.id
        db.commit()
    link = "https://www.google.com/maps/search/?api=1&query=39.162178,-0.387316"
    try:
        for path in ("/api/me/today", "/api/tasks", f"/api/tasks/{world['job']}", "/api/me/history"):
            r = client.get(path, headers=_as(TG_ANA))
            assert r.status_code == 200, r.text
            for secret in ("Antonio", "Camino", "Corbera", "citrus", "goo.gl"):
                assert secret not in r.text, (path, secret)
        today = _jobs(client, TG_ANA)[0]["locations"]
        assert today == [{"id": loc_id, "name": "Campo 3", "note": "Заезд у колодца",
                          "voice": None, "map_url": link}]
        boss = client.get(f"/api/tasks/{world['job']}", headers=init_for(world["boss"])).json()
        assert boss["locations"][0]["address"] == "Camino del Río, 12"
        assert boss["locations"][0]["crop"] == "citrus"
    finally:
        with SessionLocal() as db:
            loc = db.get(Task, world["job"]).locations[0]
            loc.place = loc.crop = loc.lat = loc.lon = loc.note = None
            db.commit()


def test_5_no_placement_yet_shows_no_assigned_jobs(client, world):
    """Числится на двух работах, но на сегодня никого не назначали (доска #63)."""
    assert _jobs(client, TG_BOB) == []


def test_6_day_placed_without_the_worker_means_no_work(client, world):
    db = SessionLocal()
    db.add(DayAssignment(work_date=TODAY, user_id=world["ana"], task_id=world["job"],
                         created_by=world["boss"]["id"]))
    db.commit()
    db.close()
    assert _jobs(client, TG_BOB) == []
    assert [t["id"] for t in _jobs(client, TG_ANA)] == [world["job"]]


def test_7_worker_sees_only_own_entries_and_money(client, world):
    assert _history(client, TG_BOB) == []
    r = client.get("/api/me/money", headers=_as(TG_BOB))
    assert r.status_code == 200, r.text
    assert Decimal(str(r.json()["earned"])) == 0
