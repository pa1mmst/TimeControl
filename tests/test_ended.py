"""Отключённые люди, завершённые и старые работы (доска #45, аудит 12, 13, 24–26, 35, 40)."""
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    AuditLog,
    Client,
    DayAssignment,
    Location,
    Task,
    TaskAssignment,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import TZ, today_local
from tests.conftest import init_for, seed_manager

TODAY = today_local()


def ago(days):
    return TODAY - timedelta(days=days)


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


def _person(name, rate="10.00", tg=None, **kw):
    db = SessionLocal()
    u = User(name=name, hourly_rate=Decimal(rate), tg_id=tg, **kw)
    db.add(u)
    db.commit()
    if tg is None:  # init_for считает tg_id по id
        u.tg_id = 100000 + u.id
        db.commit()
    uid = u.id
    db.close()
    return uid


def _task(w, title, *, start=30, end=None, status=TaskStatus.active, people=(), created=30,
          client_id=None):
    db = SessionLocal()
    t = Task(title=title, client_id=client_id or w["client"], status=status,
             created_by=w["boss"]["id"],
             date_start=None if start is None else ago(start),
             date_end=None if end is None else ago(end),
             created_at=datetime.combine(ago(created), time(12)))
    db.add(t)
    db.commit()
    for uid in people:
        db.add(TaskAssignment(task_id=t.id, user_id=uid))
    db.commit()
    tid = t.id
    db.close()
    return tid


def _place(w, task_id, user_id, days=0):
    db = SessionLocal()
    db.add(DayAssignment(work_date=ago(days), user_id=user_id, task_id=task_id,
                         created_by=w["boss"]["id"]))
    db.commit()
    db.close()


def _entry(w, task_id, user_id, days, hours="8"):
    db = SessionLocal()
    db.add(WorkEntry(task_id=task_id, user_id=user_id, work_date=ago(days),
                     hours=Decimal(hours), rate_snapshot=Decimal(10),
                     entered_by=w["boss"]["id"]))
    db.commit()
    db.close()


def _hours(task_id, user_id, days):
    db = SessionLocal()
    e = db.query(WorkEntry).filter_by(task_id=task_id, user_id=user_id,
                                      work_date=ago(days)).one_or_none()
    db.close()
    return None if e is None else e.hours


def _req(client, w, method, path, status=200, **kw):
    url = path if path.startswith("/work-entries") else "/api" + path
    r = client.request(method, url, headers=init_for(w["boss"]), **kw)
    assert r.status_code == status, r.text
    return r.json()


def _backdate(entity, entity_id, field, new_value, days):
    """Как будто отключили или завершили days дней назад (created_at в журнале — UTC)."""
    db = SessionLocal()
    rec = db.query(AuditLog).filter_by(
        entity=entity, entity_id=entity_id, field=field, new_value=new_value
    ).order_by(AuditLog.id.desc()).first()
    local = datetime.combine(ago(days), time(12), tzinfo=TZ)
    rec.created_at = local.astimezone(UTC).replace(tzinfo=None)
    db.commit()
    db.close()


def _person_hours(client, w, task, user, days, hours="8", status=200):
    return _req(client, w, "POST", "/day/person-hours", status, json={
        "work_date": ago(days).isoformat(), "task_id": task, "user_id": user, "hours": hours})


def _job_hours(client, w, task, days, hours="8", status=200):
    return _req(client, w, "POST", "/day/hours", status, json={
        "work_date": ago(days).isoformat(), "task_id": task, "hours": hours})


def _create_entry(client, w, task, user, days, status=201):
    return _req(client, w, "POST", "/work-entries", status, json={
        "task_id": task, "user_id": user, "work_date": ago(days).isoformat(), "hours": "8"})


# ---------- 24: отключённый человек ----------

def test_disabled_today_gets_hours_for_days_worked(client, world):
    a, b, c = _person("Ana 24"), _person("Bea 24"), _person("Ciro 24")
    job = _task(world, "Poda 24", people=[a, b, c])
    for uid in (a, b, c):
        _place(world, job, uid, 0)
        _place(world, job, uid, 1)
    _req(client, world, "DELETE", f"/users/{a}")

    _person_hours(client, world, job, a, 0, "5")
    assert _hours(job, a, 0) == Decimal(5)
    res = _job_hours(client, world, job, 1)
    assert res["people"] == 3 and _hours(job, a, 1) == Decimal(8)
    _create_entry(client, world, job, a, 2)
    assert _hours(job, a, 2) == Decimal(8)


def test_disabled_earlier_gets_no_hours_after_that_day(client, world):
    a, b = _person("Dani 24"), _person("Eva 24")
    job = _task(world, "Riego 24", people=[a, b])
    _req(client, world, "DELETE", f"/users/{a}")
    _backdate("users", a, "is_active", "False", 3)

    _create_entry(client, world, job, a, 3)          # в день отключения — можно
    _person_hours(client, world, job, a, 4)
    err = _person_hours(client, world, job, a, 2, status=404)
    assert "Dani 24" in err["detail"]
    _create_entry(client, world, job, a, 1, status=404)
    _place(world, job, b, 1)
    _place(world, job, a, 1)
    assert _job_hours(client, world, job, 1)["people"] == 1
    assert _hours(job, a, 1) is None

    users = _req(client, world, "GET", "/users", params={"include_inactive": True})
    assert next(u for u in users if u["id"] == a)["left_on"] == ago(3).isoformat()


def test_crew_of_a_disabled_persons_job_can_be_changed(client, world):
    a, b, c = _person("Fito 24"), _person("Gema 24"), _person("Hugo 24")
    job = _task(world, "Uva 24", people=[a, b])
    _place(world, job, a, 0)
    _place(world, job, b, 0)
    _req(client, world, "DELETE", f"/users/{a}")
    for user_ids in ([a, c], [c]):  # экран может прислать отключённого, а может нет
        _req(client, world, "POST", "/day/assign",
             json={"task_id": job, "user_ids": user_ids, "mode": "set"})
        day = _req(client, world, "GET", "/day")
        names = {p["name"] for j in day["today"]["jobs"] if j["task_id"] == job
                 for p in j["people"]}
        assert names == {"Fito 24", "Hugo 24"}
    other = _task(world, "Kiwi 24")
    _req(client, world, "POST", "/day/assign", 404,
         json={"task_id": other, "user_ids": [a]})


def test_disabling_twice_keeps_the_leaving_day(client, world):
    a = _person("Ines 24")
    job = _task(world, "Nabo 24", people=[a])
    _req(client, world, "DELETE", f"/users/{a}")
    _backdate("users", a, "is_active", "False", 40)
    _req(client, world, "DELETE", f"/users/{a}")  # старая карточка, второй телефон
    _create_entry(client, world, job, a, 5, status=404)
    _create_entry(client, world, job, a, 40)


def test_second_disable_record_from_before_does_not_move_the_day(client, world):
    """Такие записи в журнале уже могли накопиться: False → False не считается."""
    a = _person("Jana 24", is_active=False)
    job = _task(world, "Rabano 24", people=[a])
    db = SessionLocal()
    for days, old in ((40, "True"), (0, "False")):
        db.add(AuditLog(actor_id=world["boss"]["id"], entity="users", entity_id=a,
                        field="is_active", old_value=old, new_value="False",
                        created_at=datetime.combine(ago(days), time(12))))
    db.commit()
    db.close()
    _create_entry(client, world, job, a, 5, status=404)


def test_disabled_person_without_rate_is_marked_on_the_day_screen(client, world):
    a = _person("Kai 24", rate="0")
    job = _task(world, "Sandia 24", people=[a])
    _place(world, job, a, 1)
    _req(client, world, "DELETE", f"/users/{a}")
    day = _req(client, world, "GET", "/day")
    (row,) = [p for j in day["yesterday"]["jobs"] if j["task_id"] == job for p in j["people"]]
    assert row["no_rate"] is True


def test_group_entry_skips_disabled_members(client, world):
    boss_group, gone = _person("Lara 24"), _person("Mora 24")
    job = _task(world, "Fresa 24", people=[boss_group, gone])
    group = _req(client, world, "POST", f"/tasks/{job}/groups",
                 json={"reporter_id": boss_group, "member_ids": [gone]})
    _req(client, world, "DELETE", f"/users/{gone}")
    _backdate("users", gone, "is_active", "False", 2)
    r = client.post("/work-entries/group", headers=init_for(world["boss"]), json={
        "group_id": group["id"], "work_date": TODAY.isoformat(), "hours": "8"})
    assert r.status_code == 201, r.text
    assert _hours(job, gone, 0) is None and _hours(job, boss_group, 0) == Decimal(8)
    assert r.json()["skipped"] == [{"user_id": gone, "reason": "inactive"}]


# ---------- 25, 13: завершённая работа ----------

def test_hours_for_a_finished_job_up_to_the_day_it_ended(client, world):
    a, b = _person("Ana 25"), _person("Bea 25")
    job = _task(world, "Ajo 25", people=[a, b])
    _place(world, job, a, 0)
    _place(world, job, b, 3)
    _req(client, world, "PATCH", f"/tasks/{job}", json={"status": "done"})
    _backdate("tasks", job, "status", "done", 2)

    _person_hours(client, world, job, a, 2)
    _create_entry(client, world, job, a, 4)
    _job_hours(client, world, job, 3)
    assert _hours(job, b, 3) == Decimal(8)
    for days in (1, 0):
        _person_hours(client, world, job, b, days, status=409)
        _create_entry(client, world, job, b, days, status=409)
        _job_hours(client, world, job, days, status=409)
    assert _req(client, world, "GET", f"/tasks/{job}/matrix")["hours_until"] == ago(2).isoformat()


def test_worker_cannot_write_hours_at_all(client, world):
    a = _person("Ira 25")
    job = _task(world, "Col 25", people=[a], status=TaskStatus.done)
    _entry(world, job, a, 3)
    r = client.post("/work-entries", headers=init_for({"id": a}), json={
        "task_id": job, "work_date": ago(5).isoformat(), "hours": "8"})
    assert r.status_code == 403, r.text


def test_job_finished_before_this_version(client, world):
    """В журнале нет дня завершения: берём конец работы и последние следы на ней."""
    a, b = _person("Juan 25"), _person("Kira 25")
    job = _task(world, "Higo 25", people=[a, b], status=TaskStatus.done, end=5)
    _place(world, job, a, 3)
    _person_hours(client, world, job, a, 3)
    _create_entry(client, world, job, b, 6)
    _create_entry(client, world, job, b, 2, status=409)


@pytest.mark.parametrize("worked,end,allowed", [
    (20, -60, 20),    # конец впереди: берём последние часы
    (20, 2, 20),      # и прошедший конец не шире того, что видно по часам
    (None, 5, 5),     # следов нет: прошедший конец
    (None, -60, None),
])
def test_old_finished_job_does_not_take_hours_past_its_traces(client, world, worked, end, allowed):
    a, b = _person("Nico 25"), _person("Olga 25")
    job = _task(world, "Apio 25", people=[a, b], status=TaskStatus.done, end=end)
    if worked is not None:
        _entry(world, job, b, worked)
    got = _req(client, world, "GET", f"/tasks/{job}/matrix")["hours_until"]
    assert got == (None if allowed is None else ago(allowed).isoformat())
    _person_hours(client, world, job, a, 0, status=409)


def test_finished_job_returns_to_active(client, world):
    a = _person("Leo 25")
    job = _task(world, "Melon 25", people=[a], end=4)
    _req(client, world, "PATCH", f"/tasks/{job}", json={"status": "done"})
    world["tg"].sent.clear()
    out = _req(client, world, "PATCH", f"/tasks/{job}", json={"status": "active"})
    assert out["status"] == "active" and out["date_end"] is None
    assert world["tg"].sent == []  # это не новое задание для людей
    day = _req(client, world, "GET", "/day")
    assert job in {j["task_id"] for j in day["open_jobs"]}
    _create_entry(client, world, job, a, 0)


# ---------- 26: часы вне дат работы ----------

def test_table_says_who_left_and_when(client, world):
    a = _person("Pia 26")
    job = _task(world, "Lima 26", people=[a], start=3)
    _req(client, world, "DELETE", f"/users/{a}")
    (row,) = _req(client, world, "GET", f"/tasks/{job}/matrix")["rows"]
    assert row["active"] is False and row["left_on"] == TODAY.isoformat()


def test_table_shows_every_day_with_hours(client, world):
    a, b = _person("Ana 26"), _person("Bea 26")
    job = _task(world, "Pera 26", people=[a], start=3, end=1)
    _entry(world, job, a, 10, "5")
    _entry(world, job, a, 0, "6")
    _entry(world, job, b, 2, "7")  # часы без назначения (старые данные)
    m = _req(client, world, "GET", f"/tasks/{job}/matrix")
    assert m["dates"] == [ago(n).isoformat() for n in (10, 3, 2, 1, 0)]
    cells = {r["name"]: {d: v for d, v in r["cells"].items() if v is not None}
             for r in m["rows"]}
    assert {r["name"]: r["assigned"] for r in m["rows"]} == {"Ana 26": True, "Bea 26": False}
    assert {d: float(v) for d, v in cells["Ana 26"].items()} == {
        ago(10).isoformat(): 5, ago(0).isoformat(): 6}
    assert [float(v) for v in cells["Bea 26"].values()] == [7]


# ---------- 35: работа без людей и ещё не начатая ----------

@pytest.mark.parametrize("title,start", [("sin gente", 3), ("manana", -2), ("sin fecha", None)])
def test_job_screen_opens_without_people_or_days(client, world, title, start):
    job = _task(world, title, start=start)
    m = _req(client, world, "GET", f"/tasks/{job}/matrix")
    assert m["rows"] == [] and m["title"] == title and m["client_name"] == "Antonio"
    _req(client, world, "PATCH", f"/tasks/{job}", json={"title": title + " 2"})
    assert _req(client, world, "PATCH", f"/tasks/{job}",
                json={"status": "done"})["status"] == "done"


def test_client_and_fields_of_a_job_can_be_changed(client, world):
    db = SessionLocal()
    other = Client(name="Berta")
    db.add(other)
    db.commit()
    mine = Location(client_id=world["client"], name="Campo A")
    theirs = Location(client_id=other.id, name="Campo B")
    db.add_all([mine, theirs])
    db.commit()
    other_id, mine_id, theirs_id = other.id, mine.id, theirs.id
    db.close()
    job = _task(world, "Cliente 35")
    _req(client, world, "PATCH", f"/tasks/{job}", json={"location_ids": [mine_id]})
    out = _req(client, world, "PATCH", f"/tasks/{job}", json={"client_id": other_id})
    assert out["client_id"] == other_id and out["locations"] == []
    out = _req(client, world, "PATCH", f"/tasks/{job}", json={"location_ids": [theirs_id]})
    assert [x["id"] for x in out["locations"]] == [theirs_id]
    _req(client, world, "PATCH", f"/tasks/{job}", 404, json={"client_id": 999999})
    _req(client, world, "PATCH", f"/tasks/{job}", 422, json={"client_id": None})


# ---------- 13: старые работы уходят из утреннего списка ----------

def test_quiet_jobs_leave_the_morning_list_and_come_back(client, world):
    a = _person("Ana 13")
    quiet = _task(world, "quiet 13", start=60, created=60, people=[a])
    _place(world, quiet, a, 20)
    _entry(world, quiet, a, 20)
    recent = _task(world, "recent 13", start=60, created=60, people=[a])
    _entry(world, recent, a, 14)
    fresh = _task(world, "fresh 13", start=60, created=2)
    soon = _task(world, "starts 13", start=1, created=60)

    def lists():
        day = _req(client, world, "GET", "/day")
        return ({j["task_id"] for j in day["open_jobs"]},
                {j["task_id"] for j in day["old_jobs"]})

    opened, old = lists()
    assert {recent, fresh, soon} <= opened and quiet in old and quiet not in opened
    assert _hours(quiet, a, 20) == Decimal(8)
    _req(client, world, "POST", "/day/assign", json={"task_id": quiet, "user_ids": [a]})
    opened, old = lists()
    assert quiet in opened and quiet not in old


# ---------- 40: «Как вчера» называет, кого не поставило ----------

def test_like_yesterday_names_who_was_not_placed_and_why(client, world):
    src, dst = -20, -21  # свои дни, чтобы не мешали другие тесты
    a, b, c, d = (_person(n) for n in ("Ana 40", "Bea 40", "Ciro 40", "Dora 40"))
    ok = _task(world, "ok 40")
    closed = _task(world, "closed 40", status=TaskStatus.done)
    ended = _task(world, "ended 40", end=1)
    _place(world, ok, a, src)
    _place(world, ok, b, src)
    _place(world, closed, c, src)
    _place(world, ended, d, src)
    _req(client, world, "DELETE", f"/users/{b}")
    res = _req(client, world, "POST", "/day/copy", json={
        "work_date": ago(dst).isoformat(), "from_date": ago(src).isoformat()})
    assert res["placed"] == 1
    assert res["skipped"] == [
        {"name": "Bea 40", "why": "off", "job": "ok 40"},
        {"name": "Ciro 40", "why": "done", "job": "closed 40"},
        {"name": "Dora 40", "why": "dates", "job": "ended 40"},
    ]
