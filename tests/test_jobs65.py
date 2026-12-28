"""Доска #65: в «Завершённых» дата, поиск, новые сверху и порциями; работу, созданную по
ошибке (без единой записи часов), можно удалить, и её номер другой работе не достаётся."""
from datetime import datetime, timedelta
from decimal import Decimal
from threading import Thread

import pytest

from app.db import SessionLocal
from app.models import (
    AuditLog,
    Client,
    DayAssignment,
    Location,
    Task,
    TaskAssignment,
    TaskGroup,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager, send_notices

TODAY = today_local()
_tg = iter(range(650_000, 660_000))
_n = iter(range(1, 10_000))


@pytest.fixture(scope="module")
def boss(fresh_db, fake_telegram):
    return seed_manager()


def _job(boss, *, title=None, field=None, client=None, status=TaskStatus.active, people=2,
         placed=(), **task_kw):
    """Работа с полем и людьми; placed — дни, на которые люди расставлены."""
    n = next(_n)
    with SessionLocal() as db:
        cl = Client(name=client or f"Клиент {n}")
        db.add(cl)
        db.flush()
        loc = Location(client_id=cl.id, name=field or f"Поле {n}")
        users = [User(name=f"Работник {n}-{i}", hourly_rate=Decimal("10.00"), tg_id=next(_tg))
                 for i in range(people)]
        task = Task(title=title or f"Сбор {n}", client_id=cl.id, status=status,
                    created_by=boss["id"], **task_kw)
        db.add_all([loc, task, *users])
        db.flush()
        db.add(TaskLocation(task_id=task.id, location_id=loc.id))
        for u in users:
            db.add(TaskAssignment(task_id=task.id, user_id=u.id))
            for d in placed:
                db.add(DayAssignment(work_date=d, user_id=u.id, task_id=task.id,
                                     created_by=boss["id"]))
        db.commit()
        return {"task": task.id, "title": task.title, "field": loc.name, "field_id": loc.id,
                "client": cl.name, "client_id": cl.id, "people": [u.id for u in users],
                "tg": [u.tg_id for u in users]}


def _hours(boss, job, day, hours="8", person=0, **kw):
    with SessionLocal() as db:
        db.add(WorkEntry(user_id=job["people"][person], task_id=job["task"], work_date=day,
                         hours=Decimal(hours), rate_snapshot=Decimal("10.00"),
                         entered_by=boss["id"], **kw))
        db.commit()


def _as(job):
    """Заголовки работника этой работы."""
    return {"X-Telegram-Init-Data": make_init_data(job["tg"][0])}


@pytest.fixture()
def call(client, boss):
    def run(method, url, **kw):
        return client.request(method, url, headers=init_for(boss), **kw)
    return run


def _get(call, job):
    r = call("GET", f"/api/tasks/{job['task']}")
    assert r.status_code == 200, r.text
    return r.json()


def _delete(call, job, seen=None):
    return call("DELETE", f"/api/tasks/{job['task']}",
                params={} if seen is None else {"seen": seen})


# ---------- К: удалить работу, созданную по ошибке ----------

def test_job_without_hours_is_deleted_with_placement_and_people(call, boss):
    job = _job(boss, placed=[TODAY])
    card = _get(call, job)
    assert card["has_hours"] is False and card["delete_seen"]

    r = _delete(call, job, card["delete_seen"])
    assert r.status_code == 200, r.text

    with SessionLocal() as db:
        for model in (DayAssignment, TaskAssignment, TaskLocation):
            assert db.query(model).filter(model.task_id == job["task"]).count() == 0
        assert db.get(Location, job["field_id"]) is not None
        assert db.get(Client, job["client_id"]) is not None
    assert call("GET", f"/api/tasks/{job['task']}").status_code == 404
    assert call("GET", f"/api/tasks/{job['task']}/matrix").status_code == 404
    for url in ("/api/tasks", "/api/tasks?status=active"):
        assert job["task"] not in [t["id"] for t in call("GET", url).json()]
    day = call("GET", "/api/day").json()
    assert job["task"] not in [j["task_id"] for j in day["today"]["jobs"]]
    assert job["task"] not in [j["task_id"] for j in day["open_jobs"]]


def test_delete_tells_todays_people_not_to_go_and_is_journaled(call, boss, fake_telegram):
    job = _job(boss, placed=[TODAY])
    send_notices()
    fake_telegram.sent.clear()

    assert _delete(call, job).status_code == 200
    send_notices()

    told = {chat: text for chat, text, _ in fake_telegram.sent}
    assert set(told) == set(job["tg"])
    assert all("ехать не нужно" in x and job["title"] in x for x in told.values()), told
    rows = call("GET", "/api/reports/changes").json()["items"]
    assert any("удален" in r["what"].lower() and job["title"] in r["what"] for r in rows), rows


def test_tomorrows_people_are_told_too(call, boss, fake_telegram):
    job = _job(boss, placed=[TODAY + timedelta(days=1)])
    send_notices()
    fake_telegram.sent.clear()
    assert _delete(call, job).status_code == 200
    send_notices()
    assert {chat for chat, _, _ in fake_telegram.sent} == set(job["tg"])


def test_repeated_create_of_a_deleted_job_is_not_reported_as_created(call, boss):
    base = _job(boss)
    body = {"title": "Повтор-65", "client_id": base["client_id"], "created_by": boss["id"],
            "status": "active", "request_id": "r65-repeat"}
    task = call("POST", "/api/tasks", json=body).json()["id"]
    assert call("DELETE", f"/api/tasks/{task}").status_code == 200
    r = call("POST", "/api/tasks", json=body)
    assert r.status_code == 404 and "удалили" in r.json()["detail"], r.text


def test_past_placement_is_removed_silently(call, boss, fake_telegram):
    job = _job(boss, placed=[TODAY - timedelta(days=3)])
    send_notices()
    fake_telegram.sent.clear()
    assert _delete(call, job).status_code == 200
    send_notices()
    assert fake_telegram.sent == []


@pytest.mark.parametrize("hours", ["8", "0"])
def test_job_with_any_hours_is_not_deleted(call, boss, hours):
    job = _job(boss)
    _hours(boss, job, TODAY, hours)
    assert _get(call, job)["has_hours"] is True
    r = _delete(call, job)
    assert r.status_code == 409, r.text
    assert "часы" in r.json()["detail"].lower()
    assert _get(call, job)["status"] == "active"


def test_done_job_without_hours_can_be_deleted(call, boss):
    job = _job(boss, status=TaskStatus.done)
    assert _delete(call, job).status_code == 200


def test_delete_asks_again_if_the_job_changed_meanwhile(call, boss):
    job = _job(boss, people=1)
    seen = _get(call, job)["delete_seen"]
    other = _job(boss, people=1)["people"][0]
    assert call("POST", f"/api/tasks/{job['task']}/assignments",
                json={"user_id": other}).status_code == 200
    r = _delete(call, job, seen)
    assert r.status_code == 409, r.text
    assert _get(call, job)["assignments"]
    assert _delete(call, job, _get(call, job)["delete_seen"]).status_code == 200


def test_second_delete_is_not_an_error(call, boss):
    job = _job(boss)
    assert _delete(call, job).status_code == 200
    assert _delete(call, job).status_code == 200
    with SessionLocal() as db:
        assert db.query(AuditLog).filter(
            AuditLog.entity == "tasks", AuditLog.entity_id == job["task"],
            AuditLog.field == "deleted").count() == 1


def test_only_manager_deletes(client, boss):
    job = _job(boss)
    r = client.delete(f"/api/tasks/{job['task']}", headers=_as(job))
    assert r.status_code == 403


def test_deleted_job_id_is_not_given_to_the_next_job(call, boss):
    """SQLite выдаёт id удалённой последней строки заново: часы из телефона, ждавшие
    отправки, уехали бы в чужую работу."""
    job = _job(boss)
    assert _delete(call, job).status_code == 200
    assert _job(boss)["task"] > job["task"]


@pytest.mark.parametrize("send", ["person", "job", "entry", "assign", "add", "group",
                                  "edit", "summary", "copy"])
def test_hours_and_changes_for_a_deleted_job_are_refused(call, boss, send):
    job = _job(boss, placed=[TODAY])
    who, task = job["people"][0], job["task"]
    assert _delete(call, job).status_code == 200
    day = TODAY.isoformat()
    method, url, body = {
        "person": ("POST", "/api/day/person-hours",
                   {"task_id": task, "user_id": who, "hours": "8", "work_date": day, "seen": None}),
        "job": ("POST", "/api/day/hours",
                {"task_id": task, "hours": "8", "work_date": day, "seen": {str(who): None}}),
        "entry": ("POST", "/work-entries",
                  {"task_id": task, "user_id": who, "hours": "8", "work_date": day}),
        "assign": ("POST", "/api/day/assign",
                   {"task_id": task, "user_ids": [who], "work_date": day}),
        "add": ("POST", f"/api/tasks/{task}/assignments", {"user_id": who}),
        "group": ("POST", f"/api/tasks/{task}/groups", {"reporter_id": who, "member_ids": []}),
        "edit": ("PATCH", f"/api/tasks/{task}", {"status": "active"}),
        "summary": ("GET", f"/work-entries/task/{task}/summary", None),
        "copy": ("POST", "/api/day/copy", {"task_id": task, "work_date": day}),
    }[send]
    r = call(method, url, json=body)
    assert r.status_code == 404, r.text
    assert "удалили" in r.json()["detail"], r.text
    with SessionLocal() as db:
        assert db.query(WorkEntry).filter(WorkEntry.task_id == task).count() == 0
        assert db.query(DayAssignment).filter(DayAssignment.task_id == task).count() == 0


def test_stale_group_of_a_deleted_job_takes_no_hours(call, boss):
    job = _job(boss, people=2)
    group = call("POST", f"/api/tasks/{job['task']}/groups",
                 json={"reporter_id": job["people"][0], "member_ids": job["people"]}).json()
    assert _delete(call, job).status_code == 200
    r = call("POST", "/work-entries/group",
             json={"group_id": group["id"], "hours": "8", "work_date": TODAY.isoformat()})
    assert r.status_code == 404 and "удалили" in r.json()["detail"], r.text
    with SessionLocal() as db:
        assert db.get(TaskGroup, group["id"]).task_id == job["task"]  # номер не освободился


@pytest.mark.parametrize("path", ["/work-entries", "/api/day/person-hours"])
def test_delete_and_hours_at_the_same_moment(call, boss, path):
    """Одно из двух: часы записаны и работа жива — или работа удалена и часов нет."""
    for _ in range(8):
        job = _job(boss, people=1, placed=[TODAY])
        body = {"task_id": job["task"], "user_id": job["people"][0], "hours": "8",
                "work_date": TODAY.isoformat()}
        got: dict[str, int] = {}

        def delete(j=job, out=got):
            out["delete"] = _delete(call, j).status_code

        def write(b=body, out=got):
            out["hours"] = call("POST", path, json=b).status_code

        threads = [Thread(target=delete), Thread(target=write)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        with SessionLocal() as db:
            entries = db.query(WorkEntry).filter(WorkEntry.task_id == job["task"]).count()
            gone = db.get(Task, job["task"]).deleted_at is not None
        assert (entries, gone) in ((1, False), (0, True)), (got, entries, gone)
        assert got["delete"] == (409 if entries else 200), got
        assert got["hours"] in ((200, 201) if entries else (404,)), got


# ---------- Ж: завершённые работы ----------

def _done(boss, **kw):
    return _job(boss, status=TaskStatus.done, **kw)


def _finished(call, **params):
    r = call("GET", "/api/tasks/finished", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def test_dates_come_from_hours_then_placement_then_creation(call, boss):
    worked = _done(boss, field="Дата-часы", placed=[TODAY - timedelta(days=30)])
    _hours(boss, worked, TODAY - timedelta(days=9))
    _hours(boss, worked, TODAY - timedelta(days=7), person=1)
    _hours(boss, worked, TODAY - timedelta(days=1), "0")  # «не был» — не работа
    planned = _done(boss, field="Дата-расстановка",
                    placed=[TODAY - timedelta(days=5), TODAY - timedelta(days=4)])
    created = _done(boss, field="Дата-создания",
                    created_at=datetime.combine(TODAY - timedelta(days=20), datetime.min.time()))
    started = _done(boss, field="Дата-начала", date_start=TODAY - timedelta(days=2))

    items = {i["id"]: i for i in _finished(call, q="Дата-")["items"]}

    def when(job):
        i = items[job["task"]]
        return i["date_from"], i["date_to"], i["date_kind"]

    def iso(days):
        return (TODAY - timedelta(days=days)).isoformat()

    assert when(worked) == (iso(9), iso(7), "worked")
    assert when(planned) == (iso(5), iso(4), "placed")
    assert when(created) == (iso(20), iso(20), "created")
    assert when(started) == (iso(2), iso(2), "created")
    order = [i["id"] for i in _finished(call, q="Дата-")["items"]]
    assert order == [started["task"], planned["task"], worked["task"], created["task"]]


def test_search_by_job_field_and_client_ignores_case(call, boss):
    job = _done(boss, title="Обрезка ИСКОМАЯ", field="Участок У Реки", client="Заказчик Мандарин")
    other = _done(boss, title="Полив", field="Дальнее", client="Другой")
    for q in ("искомая", "у реки", "МАНДАРИН", "  обрезка   мандарин "):
        assert [i["id"] for i in _finished(call, q=q)["items"]] == [job["task"]], q
    assert _finished(call, q="искомая дальнее")["items"] == []
    ids = [i["id"] for i in _finished(call)["items"]]
    assert job["task"] in ids and other["task"] in ids


def test_field_and_client_are_those_of_the_recorded_hours(call, boss):
    """Поле у работы потом сменили: часы остались на прежнем (доска #50)."""
    job = _done(boss, title="Переезд", field="Старое поле 65", client="Старый заказчик 65")
    _hours(boss, job, TODAY - timedelta(days=3), job_fields=str(job["field_id"]))
    new = _job(boss, field="Новое поле 65", client="Новый заказчик 65")
    with SessionLocal() as db:
        db.query(TaskLocation).filter(TaskLocation.task_id == job["task"]).delete()
        db.add(TaskLocation(task_id=job["task"], location_id=new["field_id"]))
        db.get(Task, job["task"]).client_id = new["client_id"]
        db.commit()
    for q in ("Старое поле 65", "Старый заказчик 65"):
        (item,) = _finished(call, q=q)["items"]
        assert item["id"] == job["task"]
        assert item["location_names"] == ["Старое поле 65"]
        assert item["client_name"] == "Старый заказчик 65"


def test_finished_are_given_in_portions(call, boss):
    jobs = [_done(boss, title="Порция-65", date_start=TODAY - timedelta(days=i))
            for i in range(35)]
    page = _finished(call, q="Порция-65")
    assert (len(page["items"]), page["total"]) == (30, 35)
    assert [i["id"] for i in page["items"]] == [j["task"] for j in jobs[:30]]
    assert len(_finished(call, q="Порция-65", limit=60)["items"]) == 35


def test_finished_only_done_and_only_for_manager(client, call, boss):
    done = _done(boss, title="Только-65")
    _job(boss, title="Только-65")
    _job(boss, title="Только-65", status=TaskStatus.cancelled)
    deleted = _done(boss, title="Только-65")
    assert _delete(call, deleted).status_code == 200
    assert [i["id"] for i in _finished(call, q="Только-65")["items"]] == [done["task"]]
    assert client.get("/api/tasks/finished", headers=_as(done)).status_code == 403
