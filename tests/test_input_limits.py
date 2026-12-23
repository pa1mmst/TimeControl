"""Что сервер принимает, а что нет (доска #42): даты часов и авансов, 24 ч в сутки,
повтор аванса после потерянного ответа, пустые и нереальные значения."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.db import SessionLocal
from app.limits import MAX_AMOUNT, MAX_BACKDATE_DAYS, MAX_RATE
from app.models import (
    Advance,
    Client,
    Location,
    Task,
    TaskAssignment,
    TaskGroup,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import today_local
from tests.conftest import init_for, seed_manager

TODAY = today_local()
TOMORROW = TODAY + timedelta(days=1)
OLDEST = TODAY - timedelta(days=MAX_BACKDATE_DAYS)
TOO_OLD = OLDEST - timedelta(days=1)


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    db = SessionLocal()
    people = [User(name=n, hourly_rate=Decimal("10.00"), is_active=True,
                   tg_id=100000 + 50 + i)
              for i, n in enumerate(["Ana", "Bogdan", "Carmen", "Diego", "Elena", "Fran"])]
    cl = Client(name="Antonio")
    db.add_all([*people, cl])
    db.commit()
    loc = Location(client_id=cl.id, name="Norte")
    tasks = [Task(title=title, client_id=cl.id, status=TaskStatus.active,
                  created_by=boss["id"], date_start=TODAY - timedelta(days=400))
             for title in ("Mandarinas", "Kiwis", "Kakis")]
    db.add_all([loc, *tasks])
    db.commit()
    for t in tasks:
        for p in people:
            db.add(TaskAssignment(task_id=t.id, user_id=p.id))
    db.commit()
    w = {
        "tg": fake_telegram, "boss": boss, "people": [p.id for p in people],
        "tasks": [t.id for t in tasks], "client": cl.id, "location": loc.id,
    }
    db.close()
    return w


def _boss(w):
    return init_for(w["boss"])


def _who(w, i):
    return {"id": w["people"][i]}


def _rows(model, **where):
    db = SessionLocal()
    q = select(model)
    for k, v in where.items():
        q = q.where(getattr(model, k) == v)
    rows = db.execute(q).scalars().all()
    db.close()
    return rows


def _entry(client, w, person, task, day, hours, headers=None):
    body = {"task_id": w["tasks"][task], "work_date": day.isoformat(), "hours": str(hours),
            "user_id": w["people"][person]}
    return client.post("/work-entries", json=body, headers=headers or _boss(w))


def _person_hours(client, w, person, task, day, hours):
    body = {"work_date": day.isoformat(), "task_id": w["tasks"][task],
            "user_id": w["people"][person], "hours": str(hours)}
    return client.post("/api/day/person-hours", json=body, headers=_boss(w))


def _job_hours(client, w, task, day, hours):
    body = {"work_date": day.isoformat(), "task_id": w["tasks"][task], "hours": str(hours)}
    return client.post("/api/day/hours", json=body, headers=_boss(w))


def _advance(client, w, person, amount, day=TODAY, **extra):
    body = {"user_id": w["people"][person], "amount": amount, "date": day.isoformat(),
            "created_by": w["boss"]["id"], **extra}
    return client.post("/api/payroll/advances", json=body, headers=_boss(w))


def _detail(r, status):
    assert r.status_code == status, r.text
    detail = r.json()["detail"]
    assert isinstance(detail, str) and detail and not detail.startswith("err_"), detail
    return detail


# ---------- даты (находки 5 и 27) ----------

@pytest.mark.parametrize("day", [TOMORROW, TOO_OLD])
def test_hours_outside_allowed_dates_are_rejected(client, world, day):
    for r in (_entry(client, world, 0, 0, day, 8),
              _person_hours(client, world, 0, 0, day, 8),
              _job_hours(client, world, 0, day, 8)):
        _detail(r, 409)
    assert _rows(WorkEntry, work_date=day) == []


def test_oldest_allowed_day_is_accepted(client, world):
    assert _entry(client, world, 0, 0, OLDEST, 8).status_code == 201


def test_group_hours_outside_allowed_dates_are_rejected(client, world):
    db = SessionLocal()
    group = TaskGroup(task_id=world["tasks"][2], reporter_id=world["people"][4])
    db.add(group)
    db.flush()
    db.execute(select(TaskAssignment).where(
        TaskAssignment.task_id == world["tasks"][2],
        TaskAssignment.user_id == world["people"][4])).scalar_one().group_id = group.id
    db.commit()
    gid = group.id
    db.close()
    for day in (TOMORROW, TOO_OLD):
        r = client.post("/work-entries/group", headers=_boss(world),
                        json={"group_id": gid, "work_date": day.isoformat(), "hours": "8"})
        _detail(r, 409)


def test_old_entry_can_still_be_corrected(client, world):
    """Уже записанные часы не заперты границей: исправить их можно."""
    db = SessionLocal()
    e = WorkEntry(user_id=world["people"][0], task_id=world["tasks"][1], work_date=TOO_OLD,
                  hours=Decimal(8), rate_snapshot=Decimal(10), entered_by=world["boss"]["id"])
    db.add(e)
    db.commit()
    eid = e.id
    db.close()
    r = client.patch(f"/work-entries/{eid}", json={"hours": "7"}, headers=_boss(world))
    assert r.status_code == 200, r.text
    r = _person_hours(client, world, 0, 1, TOO_OLD, 6)
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("day", [TOMORROW, TODAY.replace(year=TODAY.year + 1), TOO_OLD])
def test_advance_outside_allowed_dates_is_rejected(client, world, day):
    _detail(_advance(client, world, 0, "20", day=day), 409)
    assert _rows(Advance, date=day) == []


# ---------- 24 часа в сутки (находка 8) ----------

def test_day_limit_across_jobs(client, world):
    day = TODAY - timedelta(days=1)
    assert _entry(client, world, 1, 0, day, 20).status_code == 201
    _detail(_entry(client, world, 1, 1, day, 20), 409)
    _detail(_person_hours(client, world, 1, 1, day, "4.5"), 409)
    assert _person_hours(client, world, 1, 1, day, 4).status_code == 200
    rows = _rows(WorkEntry, user_id=world["people"][1], work_date=day)
    assert sum(e.hours for e in rows) == 24


def test_day_limit_on_correction(client, world):
    day = TODAY - timedelta(days=2)
    first = _entry(client, world, 1, 0, day, 20)
    second = _entry(client, world, 1, 1, day, 4)
    assert first.status_code == second.status_code == 201
    eid = second.json()["id"]
    _detail(client.patch(f"/work-entries/{eid}", json={"hours": "5"}, headers=_boss(world)), 409)
    _detail(_person_hours(client, world, 1, 1, day, 5), 409)
    r = client.patch(f"/work-entries/{first.json()['id']}", json={"hours": "10"},
                     headers=_boss(world))
    assert r.status_code == 200, r.text


def test_over_limit_day_already_recorded_can_only_go_down(client, world):
    """Записанное раньше не переписываем: уменьшить можно, увеличить нельзя."""
    day = TODAY - timedelta(days=3)
    db = SessionLocal()
    rows = [WorkEntry(user_id=world["people"][1], task_id=world["tasks"][i], work_date=day,
                      hours=Decimal(20), rate_snapshot=Decimal(10),
                      entered_by=world["boss"]["id"]) for i in (0, 1)]
    db.add_all(rows)
    db.commit()
    eid = rows[0].id
    db.close()
    url = f"/work-entries/{eid}"
    _detail(client.patch(url, json={"hours": "21"}, headers=_boss(world)), 409)
    assert client.patch(url, json={"hours": "18"}, headers=_boss(world)).status_code == 200


def test_all_by_n_leaves_people_over_limit(client, world):
    day = TODAY - timedelta(days=4)
    assert _job_hours(client, world, 0, day, 8).status_code == 409  # на работе ещё никого
    r = client.post("/api/day/assign", headers=_boss(world),
                    json={"work_date": day.isoformat(), "task_id": world["tasks"][0],
                          "user_ids": world["people"][2:4]})
    assert r.status_code == 200, r.text
    assert _job_hours(client, world, 0, day, 8).status_code == 200
    assert _entry(client, world, 2, 1, day, 10).status_code == 201
    r = _job_hours(client, world, 0, day, 16)
    assert r.status_code == 200, r.text
    assert [p["user_id"] for p in r.json()["over"]] == [world["people"][2]]
    hours = {e.user_id: e.hours for e in _rows(WorkEntry, task_id=world["tasks"][0], work_date=day)}
    assert hours[world["people"][2]] == 8 and hours[world["people"][3]] == 16


def test_group_hours_skip_people_over_limit(client, world):
    day = TODAY - timedelta(days=5)
    assert _entry(client, world, 4, 0, day, 20).status_code == 201
    gid = _rows(TaskGroup, task_id=world["tasks"][2])[0].id
    r = client.post("/work-entries/group", headers=_boss(world),
                    json={"group_id": gid, "work_date": day.isoformat(), "hours": "8"})
    assert r.status_code == 201, r.text
    assert r.json()["created"] == []
    assert r.json()["skipped"] == [{"user_id": world["people"][4], "reason": "day_limit"}]


# ---------- повтор аванса (находка 4) ----------

def test_repeated_advance_is_written_once(client, world):
    first = _advance(client, world, 3, "25", request_id="form-1")
    again = _advance(client, world, 3, "25", request_id="form-1")
    assert first.status_code == again.status_code == 200, again.text
    assert first.json()["repeated"] is False and again.json()["repeated"] is True
    assert first.json()["id"] == again.json()["id"]
    assert len(_rows(Advance, user_id=world["people"][3])) == 1


def test_two_intended_equal_advances(client, world):
    assert _advance(client, world, 4, "25", request_id="form-2").status_code == 200
    assert _advance(client, world, 4, "25", request_id="form-3").status_code == 200
    assert len(_rows(Advance, user_id=world["people"][4])) == 2


def test_advance_request_id_of_another_advance(client, world):
    assert _advance(client, world, 5, "25", request_id="form-4").status_code == 200
    _detail(_advance(client, world, 5, "30", request_id="form-4"), 409)
    assert len(_rows(Advance, user_id=world["people"][5])) == 1


# ---------- два телефона одновременно ----------

def _at_once(*calls):
    with ThreadPoolExecutor(len(calls)) as pool:
        return [f.result() for f in [pool.submit(c) for c in calls]]


def test_day_limit_holds_for_two_phones(client, world):
    for n in range(8):
        day = TODAY - timedelta(days=30 + n)
        res = _at_once(lambda d=day: _entry(client, world, 5, 0, d, 20),
                       lambda d=day: _entry(client, world, 5, 1, d, 20))
        assert sorted(r.status_code for r in res) == [201, 409], [r.text for r in res]
        assert sum(e.hours for e in _rows(WorkEntry, user_id=world["people"][5], work_date=day)) == 20


def test_resent_advance_from_two_requests_at_once(client, world):
    for n in range(8):
        res = _at_once(*[lambda key=f"race-{n}": _advance(client, world, 1, "3", request_id=key)] * 2)
        assert [r.status_code for r in res] == [200, 200], [r.text for r in res]
        assert len({r.json()["id"] for r in res}) == 1
    assert len(_rows(Advance, user_id=world["people"][1])) == 8


# ---------- значения (находка 36) ----------

@pytest.mark.parametrize("amount", ["0", "-50", "1e30", str(MAX_AMOUNT + 1), "0.001"])
def test_bad_advance_amount(client, world, amount):
    _detail(_advance(client, world, 0, amount), 422)
    assert _rows(Advance, user_id=world["people"][0]) == []


def test_bad_advance_amount_on_edit(client, world):
    aid = _advance(client, world, 2, "10").json()["id"]
    url = f"/api/payroll/advances/{aid}"
    for amount in ("0", "-5", None):
        r = client.patch(url, json={"amount": amount, "actor_id": 1}, headers=_boss(world))
        _detail(r, 422)
    assert _rows(Advance, id=aid)[0].amount == 10


@pytest.mark.parametrize("rate", ["-5", "99999999999", str(MAX_RATE + 1), "12.345", None])
def test_bad_rate(client, world, rate):
    url = f"/api/users/{world['people'][0]}"
    _detail(client.patch(url, json={"hourly_rate": rate}, headers=_boss(world)), 422)
    if rate is not None:
        r = client.post("/api/users", json={"name": "New", "hourly_rate": rate},
                        headers=_boss(world))
        _detail(r, 422)
    assert _rows(User, id=world["people"][0])[0].hourly_rate == 10
    assert _rows(User, name="New") == []


def test_zero_rate_is_still_accepted(client, world):
    r = client.post("/api/users", json={"name": "Zero", "hourly_rate": "0"}, headers=_boss(world))
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("value", ["", "   ", None])
def test_empty_required_fields(client, world, value):
    h = _boss(world)
    cid, lid, tid = world["client"], world["location"], world["tasks"][0]
    calls = [
        client.post("/api/users", json={"name": value}, headers=h),
        client.patch(f"/api/users/{world['people'][0]}", json={"name": value}, headers=h),
        client.post("/api/clients", json={"name": value}, headers=h),
        client.patch(f"/api/clients/{cid}", json={"name": value}, headers=h),
        client.post(f"/api/clients/{cid}/locations", json={"name": value}, headers=h),
        client.patch(f"/api/clients/{cid}/locations/{lid}", json={"name": value}, headers=h),
        client.patch(f"/api/tasks/{tid}", json={"title": value}, headers=h),
        client.post("/api/tasks", headers=h,
                    json={"title": value, "client_id": cid, "created_by": 1}),
    ]
    for r in calls:
        assert r.status_code == 422, f"{r.request.method} {r.request.url}: {r.text}"
    assert _rows(User, id=world["people"][0])[0].name == "Ana"


@pytest.mark.parametrize("field", ["lang", "is_manager", "is_active"])
def test_user_flags_cannot_be_emptied(client, world, field):
    r = client.patch(f"/api/users/{world['people'][0]}", json={field: None}, headers=_boss(world))
    _detail(r, 422)


def test_task_status_cannot_be_emptied(client, world):
    r = client.patch(f"/api/tasks/{world['tasks'][0]}", json={"status": None},
                     headers=_boss(world))
    _detail(r, 422)
    r = client.patch(f"/api/clients/{world['client']}", json={"is_active": None},
                     headers=_boss(world))
    _detail(r, 422)


def test_task_end_before_start(client, world):
    h = _boss(world)
    body = {"title": "X", "client_id": world["client"], "created_by": 1,
            "date_start": TODAY.isoformat(),
            "date_end": (TODAY - timedelta(days=1)).isoformat()}
    _detail(client.post("/api/tasks", json=body, headers=h), 400)
    assert _rows(Task, title="X") == []
    tid = world["tasks"][0]
    r = client.patch(f"/api/tasks/{tid}",
                     json={"date_end": (TODAY - timedelta(days=500)).isoformat()}, headers=h)
    _detail(r, 400)
    assert _rows(Task, id=tid)[0].date_end is None


@pytest.mark.parametrize("number", ["1e400", "NaN", "-Infinity"])
def test_not_finite_numbers(client, world, number):
    """Такое шлёт только самодельный запрос, но и на него ответ понятный, не 500."""
    head = {**_boss(world), "Content-Type": "application/json"}
    body = f'{{"user_id": {world["people"][0]}, "amount": {number}, "date": "{TODAY}", "created_by": 1}}'
    _detail(client.post("/api/payroll/advances", content=body, headers=head), 422)
    body = f'{{"amount": {number}}}'  # нет обязательных полей: в ошибке всё тело целиком
    _detail(client.post("/api/payroll/advances", content=body, headers=head), 422)


def test_messages_in_manager_language(client, world):
    db = SessionLocal()
    boss = db.get(User, world["boss"]["id"])
    was, boss.lang = boss.lang, "es"
    db.commit()
    try:
        text = _detail(_advance(client, world, 0, "-1"), 422)
        assert not any("Ѐ" <= ch <= "ӿ" for ch in text), text
    finally:
        boss.lang = was
        db.commit()
        db.close()
