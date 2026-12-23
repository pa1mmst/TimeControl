"""«Работу закончили?» после записи часов и «Закрыть?» после пустых дней (доска #52)."""
from datetime import UTC, datetime, time, timedelta

import pytest

from app.db import SessionLocal
from app.models import AuditLog, Client, Task, TaskStatus
from app.services.day import QUIET_DAYS
from app.tz import TZ
from tests.conftest import init_for, seed_manager
from tests.test_ended import TODAY, _entry, _person, _place, _req, _task, ago


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    db = SessionLocal()
    cl = Client(name="Antonio")
    db.add(cl)
    db.commit()
    w = {"tg": fake_telegram, "boss": boss, "client": cl.id}
    db.close()
    return w


def _day(client, w, ahead=0):
    day = TODAY + timedelta(days=ahead)
    return _req(client, w, "GET", f"/day?work_date={day.isoformat()}")


def _quiet(client, w, ahead=0):
    """task_id -> сколько дней пусто: о каких работах спрашивает «Сегодня»."""
    return {j["task_id"]: j["quiet_days"] for j in _day(client, w, ahead)["quiet_jobs"]}


def _asked(client, w, *jobs):
    """Что из только что записанного спросить: jobs — (работа, сколько дней назад)."""
    res = _req(client, w, "POST", "/day/ask-finished", json={"jobs": [
        {"task_id": t, "work_date": ago(d).isoformat()} for t, d in jobs]})
    return [j["task_id"] for j in res["jobs"]]


def _keep(client, w, *tasks):
    return _req(client, w, "POST", "/day/keep-open", json={"task_ids": list(tasks)})["kept"]


def _log(task_id, field):
    db = SessionLocal()
    rows = db.query(AuditLog).filter_by(entity="tasks", entity_id=task_id, field=field).count()
    db.close()
    return rows


def _status(task_id):
    db = SessionLocal()
    status = db.get(Task, task_id).status
    db.close()
    return status


def _worked(w, title, days, **kw):
    """Работа, на которой последний раз были `days` дней назад."""
    who = _person(f"P {title}")
    job = _task(w, title, people=[who], **kw)
    _place(w, job, who, days)
    _entry(w, job, who, days)
    return job


def test_two_empty_days_then_asked_and_nothing_changes(client, world):
    assert QUIET_DAYS == 2
    recent = _worked(world, "two days ago", 2)   # пуст только вчера
    quiet = _worked(world, "three days ago", 3)  # пусты два полных дня
    long = _worked(world, "ten days ago", 10)
    asked = _quiet(client, world)
    assert recent not in asked and asked[quiet] == 2 and asked[long] == 9
    assert list(asked).index(long) < list(asked).index(quiet)  # дольше пустая — выше
    day = _day(client, world)
    # Ничего не спрятано и не закрыто: в утреннем списке все, статус и часы прежние.
    assert {recent, quiet, long} <= {j["task_id"] for j in day["open_jobs"]}
    assert "old_jobs" not in day
    assert _status(long) == TaskStatus.active


def test_no_asks_again_only_after_two_more_days(client, world):
    job = _worked(world, "keep", 3)
    assert job in _quiet(client, world)
    assert _keep(client, world, job, job) == 1
    assert _keep(client, world, job) == 0  # второе нажатие или второй телефон
    assert _log(job, "keep_open") == 1 and _status(job) == TaskStatus.active
    assert [job in _quiet(client, world, ahead) for ahead in (0, 1, 2, 3)] == [
        False, False, False, True]
    # и пустые дни считаются от людей, а не от «Нет»
    assert _quiet(client, world, 3)[job] == 5
    log = _req(client, world, "GET", "/reports/changes")["items"]
    assert any(i["what"] == "Работа ещё идёт: keep" for i in log), log[:3]


def test_placed_ahead_future_start_and_hours_count_as_busy(client, world):
    who = _person("Ana busy")
    today_job = _task(world, "placed today", people=[who])
    _place(world, today_job, who, 0)
    later = _task(world, "placed tomorrow", people=[who])
    _place(world, later, who, -1)
    soon = _task(world, "starts tomorrow", start=-1, created=60)
    zero = _task(world, "only zero hours", start=30, created=30, people=[who])
    _entry(world, zero, who, 1, "0")  # «не работал(а)» — не работа
    over = _worked(world, "end passed", 5, end=4)
    asked = _quiet(client, world)
    assert not {today_job, later, soon} & set(asked)
    assert zero in asked and over in asked
    assert over not in {j["task_id"] for j in _day(client, world)["open_jobs"]}


def test_new_job_without_people_and_reopened_job_wait_two_days(client, world):
    fresh = _task(world, "new empty", start=None, created=2)
    stale = _task(world, "old empty", start=None, created=3)
    done = _worked(world, "reopened", 20)
    _req(client, world, "PATCH", f"/tasks/{done}", json={"status": "done"})
    _req(client, world, "PATCH", f"/tasks/{done}", json={"status": "active"})
    asked = _quiet(client, world)
    assert fresh not in asked and stale in asked and done not in asked
    assert done in _quiet(client, world, 3)


def test_ask_after_hours(client, world):
    today = _worked(world, "today hours", 0)
    yesterday = _worked(world, "yesterday hours", 1)
    older = _worked(world, "older hours", 2)
    finished = _worked(world, "already done", 0, status=TaskStatus.done)
    goes_on = _worked(world, "goes on", 0)
    _place(world, goes_on, _person("Bea later"), -1)
    moved_on = _worked(world, "placed today after yesterday", 1)
    _place(world, moved_on, _person("Ciro later"), 0)
    idle = _person("Dora idle")
    not_worked = _task(world, "not worked", people=[idle])
    _entry(world, not_worked, idle, 0, "0")
    no_hours = _task(world, "no hours")
    assert _asked(client, world, (today, 0), (yesterday, 1), (older, 2), (finished, 0),
                  (goes_on, 0), (moved_on, 1), (not_worked, 0), (no_hours, 0),
                  (999999, 0)) == [today, yesterday]
    # вечерний ввод по трём работам — один список из трёх, без повторов
    second = _worked(world, "a second", 0)
    third = _worked(world, "b third", 0)
    assert _asked(client, world, (today, 0), (second, 0), (third, 0), (second, 0)) == [
        second, third, today]
    # после «Нет» в этот день больше не спрашиваем
    assert _keep(client, world, today) == 1
    assert _asked(client, world, (today, 0), (second, 0)) == [second]
    # а назавтра после «Нет» — спросим снова
    db = SessionLocal()
    rec = db.query(AuditLog).filter_by(entity="tasks", entity_id=today, field="keep_open").one()
    rec.created_at = datetime.combine(ago(1), time(12), tzinfo=TZ).astimezone(UTC).replace(tzinfo=None)
    db.commit()
    db.close()
    assert _asked(client, world, (today, 0)) == [today]


def test_yes_completes_and_hours_stay(client, world):
    who = _person("Eva yes")
    job = _task(world, "finish me", people=[who])
    _req(client, world, "POST", "/day/assign", json={"task_id": job, "user_ids": [who]})
    _req(client, world, "POST", "/day/hours", json={"task_id": job, "hours": "7"})
    assert _asked(client, world, (job, 0)) == [job]
    _req(client, world, "PATCH", f"/tasks/{job}", json={"status": "done"})
    day = _day(client, world)
    assert job not in {j["task_id"] for j in day["open_jobs"] + day["quiet_jobs"]}
    (card,) = [j for j in day["today"]["jobs"] if j["task_id"] == job]
    assert float(card["people"][0]["hours"]) == 7


@pytest.mark.parametrize("path,body", [
    ("/api/day/ask-finished", {"jobs": [{"task_id": 1, "work_date": TODAY.isoformat()}]}),
    ("/api/day/keep-open", {"task_ids": [1]}),
])
def test_manager_only(client, world, path, body):
    worker = {"id": _person(f"W {path}")}
    r = client.post(path, headers=init_for(worker), json=body)
    assert r.status_code == 403, r.text
