"""Доска #57: одним действием на поле (что, где, кто), несколько полей в день,
часы по каждому полю."""
import threading
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    AuditLog,
    Client,
    DayAssignment,
    Location,
    Task,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
_tg = iter(range(630_000, 631_000))
_n = iter(range(1, 1000))


@pytest.fixture(scope="module")
def boss(fresh_db, fake_telegram):
    return seed_manager()


@pytest.fixture()
def farm(boss):
    """Своё хозяйство на каждый тест: заказчик, два поля, трое людей."""
    n = next(_n)
    with SessionLocal() as db:
        cl = Client(name=f"Клиент {n}")
        db.add(cl)
        db.flush()
        fields = [Location(client_id=cl.id, name=f"Поле {n}-{i}") for i in (1, 2)]
        people = [User(name=f"{name} {n}", hourly_rate=Decimal("10.00"), tg_id=next(_tg))
                  for name in ("Ана", "Богдан", "Вера")]
        db.add_all([*fields, *people])
        db.commit()
        return {"client": cl.id, "fields": [f.id for f in fields], "people": [p.id for p in people],
                "tg": [p.tg_id for p in people], "title": f"Сбор {n}"}


@pytest.fixture()
def call(client, boss):
    def run(path, body, status=200):
        r = client.post("/api/day/" + path, json=body, headers=init_for(boss))
        assert r.status_code == status, r.text
        return r.json()
    return run


@pytest.fixture()
def day(client, boss):
    def run(d=TODAY):
        r = client.get("/api/day", params={"work_date": d.isoformat()}, headers=init_for(boss))
        assert r.status_code == 200, r.text
        return r.json()
    return run


def _body(farm, field=0, people=(0, 1), **kw):
    return {"title": farm["title"], "client_id": farm["client"],
            "location_id": None if field is None else farm["fields"][field],
            "user_ids": [farm["people"][i] for i in people], **kw}


def _job(view, task_id, which="today"):
    return next((j for j in view[which]["jobs"] if j["task_id"] == task_id), None)


def _hours(user_id, d=TODAY) -> dict[int, Decimal]:
    with SessionLocal() as db:
        return {e.task_id: Decimal(e.hours) for e in db.query(WorkEntry).filter_by(
            user_id=user_id, work_date=d)}


def test_one_request_makes_the_job_and_places_people(call, day, farm):
    res = call("job", _body(farm))
    assert res["created"]
    job = _job(day(), res["task_id"])
    assert [p["user_id"] for p in job["people"]] == farm["people"][:2]
    assert job["title"] == farm["title"] and job["client_name"] and len(job["location_names"]) == 1
    with SessionLocal() as db:
        task = db.get(Task, res["task_id"])
        assert (task.status, task.date_start, task.date_end) == (TaskStatus.active, TODAY, None)
        assert db.query(AuditLog).filter_by(entity="tasks", entity_id=task.id, field="created").count() == 1


def test_same_work_on_the_same_field_continues(call, farm, boss):
    first = call("job", _body(farm))
    # другой день, лишний пробел и регистр — та же работа
    again = call("job", _body(farm, title="  " + farm["title"].upper() + " ",
                              work_date=(TODAY + timedelta(days=1)).isoformat()))
    assert again["task_id"] == first["task_id"] and not again["created"]
    # другое поле, без поля — другие задания
    ids = {first["task_id"], call("job", _body(farm, 1))["task_id"],
           call("job", _body(farm, None))["task_id"]}
    assert len(ids) == 3
    assert call("job", _body(farm, None))["task_id"] in ids
    with SessionLocal() as db:
        db.get(Task, first["task_id"]).status = TaskStatus.done
        db.commit()
    assert call("job", _body(farm))["task_id"] not in ids  # закончили — новое


def test_people_are_added_not_moved(call, day, farm):
    a = call("job", _body(farm, 0, (0, 1)))["task_id"]
    b = call("job", _body(farm, 1, (0, 1, 2)))["task_id"]
    call("job", _body(farm, 0, (2,)))
    view = day()
    assert len(_job(view, a)["people"]) == len(_job(view, b)["people"]) == 3
    assert [j["task_id"] for j in view["today"]["jobs"]][-2:] == [a, b]


def test_repeat_after_lost_answer(call, day, farm):
    first = call("job", _body(farm))
    # тех же людей второй раз не ставит, а изменённых в форме — прибавляет
    for people in ((0, 1), (0, 1, 2)):
        assert call("job", _body(farm, 0, people)) == {"task_id": first["task_id"], "created": False}
    assert len(_job(day(), first["task_id"])["people"]) == 3


def test_two_phones_make_one_job(client, boss, farm):
    codes = []

    def press():
        codes.append(client.post("/api/day/job", json=_body(farm), headers=init_for(boss)).status_code)

    threads = [threading.Thread(target=press) for _ in range(4)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    assert codes == [200] * 4
    with SessionLocal() as db:
        assert db.query(Task).filter_by(title=farm["title"]).count() == 1
        assert db.query(DayAssignment).join(Task).filter(Task.title == farm["title"]).count() == 2


def test_refusals_leave_no_job(client, call, boss, farm):
    with SessionLocal() as db:
        gone = User(name="Ушёл", is_active=False)
        db.add_all([gone, other := Client(name="Чужой")])
        db.commit()
        gone_id, other_id = gone.id, other.id
    call("job", _body(farm, user_ids=[gone_id]), status=404)
    call("job", _body(farm, client_id=other_id), status=404)  # поле другого заказчика
    call("job", _body(farm, user_ids=[]), status=422)
    call("job", _body(farm, title="  "), status=422)
    r = client.post("/api/day/job", json=_body(farm),
                    headers={"X-Telegram-Init-Data": make_init_data(farm["tg"][0])})
    assert r.status_code == 403
    with SessionLocal() as db:
        assert not db.query(Task).filter_by(title=farm["title"]).count()


def test_worker_sees_every_field_of_today(client, call, farm):
    a = call("job", _body(farm, 1))["task_id"]
    b = call("job", _body(farm, 0))["task_id"]
    r = client.get("/api/me/today", headers={"X-Telegram-Init-Data": make_init_data(farm["tg"][0])})
    assert [t["id"] for t in r.json()["tasks"]] == [a, b]
    assert [t["locations"][0]["id"] for t in r.json()["tasks"]] == farm["fields"][::-1]


def test_screen_offers_recent_work_fields_and_people(call, day, farm):
    task = call("job", _body(farm, 1, work_date=(TODAY - timedelta(days=3)).isoformat()))["task_id"]
    view = day(TODAY - timedelta(days=1))
    assert view["recent_titles"][0] == farm["title"] and view["recent_fields"][0] == farm["fields"][1]
    # не вчера, а в последний рабочий день: после выходных люди тоже отмечены
    assert view["last_crew"] == {"date": (TODAY - timedelta(days=3)).isoformat(),
                                 "user_ids": sorted(farm["people"][:2])}
    assert view["again"]["date"] == (TODAY - timedelta(days=3)).isoformat()
    assert [j["task_id"] for j in view["again"]["jobs"]] == [task]
    with SessionLocal() as db:
        db.get(Task, task).status = TaskStatus.done  # поле закончили — название осталось
        db.commit()
    view = day(TODAY - timedelta(days=1))
    assert view["recent_titles"][0] == farm["title"] and view["again"]["jobs"] == []
    # «туда же» нечего, но в этот день там были — работа остаётся на экране (доска #71)
    last = view["last_day"]
    assert last["date"] == (TODAY - timedelta(days=3)).isoformat()
    [job] = [j for j in last["jobs"] if j["task_id"] == task]
    assert job["done"] is True and len(job["people"]) == 2


def test_last_day_is_every_job_of_yesterday(call, day, farm):
    """Доска #71: было вчера — значит есть в ответе, закончена работа или нет."""
    past = {"work_date": (TODAY - timedelta(days=1)).isoformat()}
    a = call("job", _body(farm, 0, (0, 1), **past))["task_id"]
    b = call("job", _body(farm, 1, **past))["task_id"]
    with SessionLocal() as db:
        db.get(Task, a).status = TaskStatus.done
        db.commit()
    view = day()
    # вчера работали — отдельного «последнего дня» нет, это «вчера»
    assert view["last_day"] is None
    done = {j["task_id"]: j["done"] for j in view["yesterday"]["jobs"]}
    assert done[a] is True and done[b] is False


def test_same_field_again_after_a_day_off(call, day, farm):
    """Понедельник после пустого воскресенья: «Сегодня туда же» берёт последний рабочий день."""
    past = {"work_date": (TODAY - timedelta(days=5)).isoformat()}
    task = call("job", _body(farm, 0, (0, 1), **past))["task_id"]
    monday = TODAY - timedelta(days=3)
    assert call("copy", {"task_id": task, "work_date": monday.isoformat()}) == {"placed": 2, "skipped": []}
    view = day(monday)
    assert len(_job(view, task)["people"]) == 2 and view["again"]["jobs"] == []


# ---------- часы: окошко со всеми полями ----------

def _split(call, farm, task, hours, other, people=(0, 1), seen=None, status=200):
    ids = [str(farm["people"][i]) for i in people]
    return call("hours", {"task_id": task, "hours": hours, "whole_day": True,
                          "seen": {i: seen for i in ids}, "seen_other": {i: other for i in ids}},
                status)


def test_hours_of_two_fields_are_separate_rows(client, call, day, boss, farm):
    a, b = (call("job", _body(farm, i))["task_id"] for i in (0, 1))
    assert _split(call, farm, a, "6", "0")["created"] == 2
    res = _split(call, farm, b, "2", "6")
    assert res["created"] == 2 and res["kept"] == []
    assert _hours(farm["people"][0]) == {a: 6, b: 2}
    # отчёт: часы каждого поля отдельно
    r = client.get("/api/reports/summary", params={"start": TODAY.isoformat(), "end": TODAY.isoformat()},
                   headers=init_for(boss))
    text = r.text
    assert r.status_code == 200 and all(f'"{name}"' in text for name in
                                        (j["location_names"][0] for j in day()["today"]["jobs"]
                                         if j["task_id"] in (a, b)))
    # поправили оба числа ещё раз: переписывается, а не удваивается
    _split(call, farm, a, "4", "2", seen="6")
    _split(call, farm, b, "4", "4", seen="2")
    assert _hours(farm["people"][0]) == {a: 4, b: 4}


def test_window_does_not_double_a_day_written_meanwhile(call, farm):
    a, b = (call("job", _body(farm, i))["task_id"] for i in (0, 1))
    call("person-hours", {"task_id": a, "user_id": farm["people"][0], "hours": "8"})
    # окошко открыли раньше: на экране на первом поле было пусто
    res = _split(call, farm, b, "4", "0")
    assert [k["user_id"] for k in res["kept"]] == [farm["people"][0]]
    assert _hours(farm["people"][0]) == {a: 8} and _hours(farm["people"][1]) == {b: 4}


def test_all_by_without_the_window_still_keeps_a_written_day(call, farm):
    """Прежняя версия приложения: «Всем по 8» на втором поле день не удваивает."""
    a, b = (call("job", _body(farm, i))["task_id"] for i in (0, 1))
    call("hours", {"task_id": a, "hours": "8"})
    res = call("hours", {"task_id": b, "hours": "8", "seen": {str(farm["people"][0]): None},
                         "seen_other": {str(farm["people"][0]): "8"}})
    assert len(res["kept"]) == 1 and _hours(farm["people"][0]) == {a: 8}


def test_window_refuses_more_than_a_day(call, farm):
    a, b = (call("job", _body(farm, i))["task_id"] for i in (0, 1))
    _split(call, farm, a, "13", "0")
    assert len(_split(call, farm, b, "12", "13")["over"]) == 2
    assert _hours(farm["people"][0]) == {a: 13}


def test_not_on_one_field_leaves_the_other(call, day, farm):
    a, b = (call("job", _body(farm, i, (0,)))["task_id"] for i in (0, 1))
    call("person-hours", {"task_id": a, "user_id": farm["people"][0], "hours": "0"})
    view = day()
    assert _job(view, a) is None and [p["user_id"] for p in _job(view, b)["people"]] == farm["people"][:1]


def test_day_is_filled_only_when_every_field_has_hours(call, day, farm):
    before = day()["today"]
    a, b = (call("job", _body(farm, i, (0,)))["task_id"] for i in (0, 1))
    _split(call, farm, a, "4", "0", (0,))
    now = day()["today"]
    assert now["with_hours"] == before["with_hours"]
    assert now["people_count"] == before["people_count"] + 1
    _split(call, farm, b, "4", "4", (0,))
    assert day()["today"]["with_hours"] == before["with_hours"] + 1
