"""Доска #64: название поля правится, перед удалением видно, в какой работе оно стоит
и кто туда сегодня назначен."""
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    Client,
    DayAssignment,
    Location,
    Task,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
_tg = iter(range(640_000, 641_000))
_n = iter(range(1, 1000))


@pytest.fixture(scope="module")
def boss(fresh_db, fake_telegram):
    return seed_manager()


@pytest.fixture()
def farm(boss):
    """Заказчик с полем, активная работа на нём и двое людей."""
    n = next(_n)
    with SessionLocal() as db:
        cl = Client(name=f"Клиент {n}")
        db.add(cl)
        db.flush()
        field = Location(client_id=cl.id, name=f"Поле {n}")
        people = [User(name=f"{name} {n}", hourly_rate=Decimal("10.00"), tg_id=next(_tg))
                  for name in ("Ана", "Богдан")]
        task = Task(title=f"Сбор {n}", client_id=cl.id, status=TaskStatus.active,
                    created_by=boss["id"])
        db.add_all([field, task, *people])
        db.flush()
        db.add(TaskLocation(task_id=task.id, location_id=field.id))
        db.commit()
        return {"client": cl.id, "field": field.id, "task": task.id, "title": task.title,
                "people": [p.id for p in people]}


@pytest.fixture()
def api(client, boss):
    def run(method, farm, tail="", **kw):
        url = f"/api/clients/{farm['client']}/locations/{farm['field']}{tail}"
        return client.request(method, url, headers=init_for(boss), **kw)
    return run


def _place(farm, boss, person, day=TODAY):
    with SessionLocal() as db:
        db.add(DayAssignment(work_date=day, user_id=farm["people"][person], task_id=farm["task"],
                             created_by=boss["id"]))
        db.commit()


def _exists(farm) -> bool:
    with SessionLocal() as db:
        return db.get(Location, farm["field"]) is not None


def _set_status(task_id, status):
    with SessionLocal() as db:
        db.get(Task, task_id).status = status
        db.commit()


def test_use_names_active_job_and_todays_people(api, farm, boss):
    _place(farm, boss, 0)
    _place(farm, boss, 1, TODAY - timedelta(days=1))  # вчерашние — не «сегодня туда»
    r = api("GET", farm, "/use")
    assert r.status_code == 200, r.text
    assert r.json()["jobs"] == [farm["title"]]
    assert r.json()["people_today"] == 1


@pytest.mark.parametrize("status", [TaskStatus.done, TaskStatus.cancelled])
def test_use_skips_finished_job(api, farm, boss, status):
    _set_status(farm["task"], status)
    _place(farm, boss, 0)
    data = api("GET", farm, "/use").json()
    assert data["jobs"] == [] and data["people_today"] == 0


def test_use_is_for_manager_and_own_client(client, farm, api):
    url = f"/api/clients/{farm['client']}/locations/{farm['field']}/use"
    assert client.get(url).status_code == 401
    with SessionLocal() as db:
        tg = db.get(User, farm["people"][0]).tg_id
    assert client.get(url, headers={"X-Telegram-Init-Data": make_init_data(tg)}).status_code == 403
    wrong = dict(farm, client=farm["client"] + 1000)
    assert api("GET", wrong, "/use").status_code == 404


def test_delete_with_seen_refuses_when_use_changed(api, farm, boss):
    """Пока читали вопрос, на поле назначили людей: не удаляем молча, спрашиваем заново."""
    seen = api("GET", farm, "/use").json()["seen"]
    _place(farm, boss, 0)
    r = api("DELETE", farm, params={"seen": seen})
    assert r.status_code == 409, r.text
    assert _exists(farm)
    fresh = api("GET", farm, "/use").json()["seen"]
    assert api("DELETE", farm, params={"seen": fresh}).status_code == 200
    assert not _exists(farm)


def test_field_with_hours_still_not_deleted(api, farm, boss):
    with SessionLocal() as db:
        db.add(WorkEntry(user_id=farm["people"][0], task_id=farm["task"], work_date=TODAY,
                         hours=Decimal(4), rate_snapshot=Decimal(10), entered_by=boss["id"]))
        db.commit()
    seen = api("GET", farm, "/use").json()["seen"]
    assert api("DELETE", farm, params={"seen": seen}).status_code == 400
    assert _exists(farm)


def test_rename_shows_everywhere_and_keeps_hours(client, api, farm, boss):
    _place(farm, boss, 0)
    with SessionLocal() as db:
        db.add(WorkEntry(user_id=farm["people"][0], task_id=farm["task"], work_date=TODAY,
                         hours=Decimal(4), rate_snapshot=Decimal(10), entered_by=boss["id"]))
        db.commit()
        worker = {"id": farm["people"][0], "tg": db.get(User, farm["people"][0]).tg_id}
    assert api("PATCH", farm, json={"name": "  Новое имя "}).status_code == 200
    day = client.get("/api/day", headers=init_for(boss)).json()
    job = next(j for j in day["today"]["jobs"] if j["task_id"] == farm["task"])
    assert job["location_names"] == ["Новое имя"]
    mine = client.get("/api/me/today",
                      headers={"X-Telegram-Init-Data": make_init_data(worker["tg"])})
    assert mine.status_code == 200, mine.text
    assert "Новое имя" in mine.text
    with SessionLocal() as db:
        assert db.query(WorkEntry).filter_by(task_id=farm["task"]).one().hours == 4


@pytest.mark.parametrize("name", ["", "   ", None])
def test_empty_name_refused(api, farm, name):
    assert api("PATCH", farm, json={"name": name}).status_code == 422
    with SessionLocal() as db:
        assert db.get(Location, farm["field"]).name.startswith("Поле")
