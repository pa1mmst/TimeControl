"""День руководителя (доска #16): расставить людей утром, записать часы вечером,
увидеть сегодня и вчера. API /api/day."""
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    AuditLog,
    Client,
    DayAssignment,
    Task,
    TaskAssignment,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
YESTERDAY = TODAY - timedelta(days=1)


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    db = SessionLocal()
    names = ["Ana", "Bogdan", "Carmen", "Diego", "Elena"]
    people = [User(name=n, hourly_rate=Decimal("10.00"), is_active=True,
                   tg_id=100000 + 50 + i) for i, n in enumerate(names)]
    gone = User(name="Zoe (ушла)", hourly_rate=Decimal("10.00"), is_active=False)
    cl = Client(name="Antonio Pérez")
    db.add_all([*people, gone, cl])
    db.commit()
    start = TODAY - timedelta(days=5)
    mand = Task(title="Recogida de mandarinas", client_id=cl.id, status=TaskStatus.active,
                created_by=boss["id"], date_start=start)
    kiwi = Task(title="Poda de kiwis", client_id=cl.id, status=TaskStatus.active,
                created_by=boss["id"], date_start=start)
    ended = Task(title="Riego (terminado)", client_id=cl.id, status=TaskStatus.active,
                 created_by=boss["id"], date_start=start, date_end=YESTERDAY)
    later = Task(title="Kakis (mañana)", client_id=cl.id, status=TaskStatus.active,
                 created_by=boss["id"], date_start=TODAY + timedelta(days=1))
    draft = Task(title="Borrador", client_id=cl.id, status=TaskStatus.draft,
                 created_by=boss["id"], date_start=start)
    db.add_all([mand, kiwi, ended, later, draft])
    db.commit()
    w = {
        "tg": fake_telegram, "boss": boss, "ids": [p.id for p in people], "gone": gone.id,
        "mand": mand.id, "kiwi": kiwi.id, "ended": ended.id, "later": later.id,
        "draft": draft.id,
    }
    db.close()
    return w


def _get(client, w, **params):
    r = client.get("/api/day", params=params, headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text
    return r.json()


def _post(client, w, path, body, status=200):
    r = client.post("/api/day/" + path, json=body, headers=init_for(w["boss"]))
    assert r.status_code == status, r.text
    return r.json()


def _job(day, task_id):
    return next((j for j in day["jobs"] if j["task_id"] == task_id), None)


def test_01_empty_morning(client, world):
    d = _get(client, world)
    assert d["date"] == TODAY.isoformat()
    assert d["prev_date"] == YESTERDAY.isoformat()
    assert d["today"]["jobs"] == [] and d["today"]["people_count"] == 0
    crew = {c["user_id"] for c in d["crew"]}
    assert set(world["ids"]) <= crew and world["gone"] not in crew
    assert any(c["is_manager"] for c in d["crew"])
    # Только работы, идущие сегодня: без завершённой вчера, завтрашней и черновика
    assert {j["task_id"] for j in d["open_jobs"]} == {world["mand"], world["kiwi"]}


def test_02_worker_cannot_use_day(client, world):
    hdr = {"X-Telegram-Init-Data": make_init_data(100050)}  # работник Ana
    assert client.get("/api/day", headers=hdr).status_code == 403
    r = client.post("/api/day/assign", json={"task_id": world["mand"], "user_ids": [world["ids"][0]]},
                    headers=hdr)
    assert r.status_code == 403


def test_03_assign_many_at_once(client, world):
    a, b, c, d_, e = world["ids"]
    res = _post(client, world, "assign", {"task_id": world["mand"], "user_ids": [a, b, c, d_]})
    assert res == {"placed": 4, "changed": 4, "removed": 0}
    res = _post(client, world, "assign", {"task_id": world["kiwi"], "user_ids": [e]})
    assert res["placed"] == 1

    day = _get(client, world)["today"]
    assert day["people_count"] == 5 and day["with_hours"] == 0
    assert [p["user_id"] for p in _job(day, world["mand"])["people"]] == [a, b, c, d_]
    assert all(p["hours"] is None and p["placed"] for p in _job(day, world["mand"])["people"])

    db = SessionLocal()
    # Расстановка заодно назначает на задание: иначе часы не записать
    assert db.query(TaskAssignment).filter_by(task_id=world["mand"], user_id=a).count() == 1
    assert db.query(AuditLog).filter_by(entity="day_assignments").count() == 5
    db.close()


def test_04_set_mode_moves_and_unticks(client, world):
    a, b, c, d_, e = world["ids"]
    # На киви теперь e и d_: d_ уходит с мандаринов, остальные там же
    res = _post(client, world, "assign", {"task_id": world["kiwi"], "user_ids": [e, d_]})
    assert res == {"placed": 2, "changed": 1, "removed": 0}
    # На мандаринах сняли галочку с c
    res = _post(client, world, "assign", {"task_id": world["mand"], "user_ids": [a, b]})
    assert res == {"placed": 2, "changed": 0, "removed": 1}
    day = _get(client, world)["today"]
    assert [p["user_id"] for p in _job(day, world["mand"])["people"]] == [a, b]
    assert {p["user_id"] for p in _job(day, world["kiwi"])["people"]} == {d_, e}
    # add: одного человека добавить, никого не снимая
    _post(client, world, "assign", {"task_id": world["mand"], "user_ids": [c], "mode": "add"})
    day = _get(client, world)["today"]
    assert [p["user_id"] for p in _job(day, world["mand"])["people"]] == [a, b, c]


def test_05_job_not_running_today_is_refused(client, world):
    a = world["ids"][0]
    for key in ("ended", "later", "draft"):
        r = client.post("/api/day/assign", json={"task_id": world[key], "user_ids": [a]},
                        headers=init_for(world["boss"]))
        assert r.status_code == 409, (key, r.text)
    r = client.post("/api/day/assign", json={"task_id": world["mand"], "user_ids": [world["gone"]]},
                    headers=init_for(world["boss"]))
    assert r.status_code == 404


def test_06_hours_for_everyone_on_a_job(client, world):
    a = world["ids"][0]
    res = _post(client, world, "hours", {"task_id": world["mand"], "hours": "8"})
    assert res == {"people": 3, "created": 3, "changed": 0, "same": 0}
    day = _get(client, world)["today"]
    assert [Decimal(p["hours"]) for p in _job(day, world["mand"])["people"]] == [8, 8, 8]
    assert day["with_hours"] == 3 and Decimal(day["hours_total"]) == 24

    db = SessionLocal()
    e1 = db.query(WorkEntry).filter_by(user_id=a, task_id=world["mand"], work_date=TODAY).one()
    assert e1.entered_by == world["boss"]["id"] and Decimal(e1.rate_snapshot) == 10
    db.close()

    # Повторно то же число — ничего не меняется
    res = _post(client, world, "hours", {"task_id": world["mand"], "hours": "8"})
    assert res["same"] == 3 and res["created"] == 0


def test_07_one_person_differs(client, world):
    c = world["ids"][2]
    _post(client, world, "person-hours", {"task_id": world["mand"], "user_id": c, "hours": "6.5"})
    day = _get(client, world)["today"]
    row = next(p for p in _job(day, world["mand"])["people"] if p["user_id"] == c)
    assert Decimal(row["hours"]) == Decimal("6.5")
    db = SessionLocal()
    log = (db.query(AuditLog).filter_by(entity="work_entries", entity_id=row["entry_id"],
                                       field="hours").one())
    assert (log.old_value, log.new_value, log.actor_id) == ("8.00", "6.50", world["boss"]["id"])
    # Человек видит, что часы поменяли (SPEC п.9)
    assert world["tg"].sent and world["tg"].sent[-1][0] == 100052
    db.close()


def test_08_hours_for_one_person_not_placed(client, world):
    """Легко записать часы одному человеку: без расстановки он ставится на эту работу."""
    db = SessionLocal()
    db.query(DayAssignment).filter_by(work_date=TODAY, user_id=world["ids"][4]).delete()
    db.commit()
    db.close()
    e = world["ids"][4]
    _post(client, world, "person-hours", {"task_id": world["kiwi"], "user_id": e, "hours": "7"})
    day = _get(client, world)["today"]
    row = next(p for p in _job(day, world["kiwi"])["people"] if p["user_id"] == e)
    assert row["placed"] and Decimal(row["hours"]) == 7


def test_09_did_not_work(client, world):
    b, d_ = world["ids"][1], world["ids"][3]
    # С часами: часы 0 через журнал, человек снят с работы на сегодня
    _post(client, world, "person-hours", {"task_id": world["mand"], "user_id": b, "hours": "0"})
    # Без часов: просто снят
    _post(client, world, "person-hours", {"task_id": world["kiwi"], "user_id": d_, "hours": "0"})
    day = _get(client, world)["today"]
    assert b not in {p["user_id"] for p in _job(day, world["mand"])["people"]}
    assert d_ not in {p["user_id"] for p in _job(day, world["kiwi"])["people"]}
    db = SessionLocal()
    entry = db.query(WorkEntry).filter_by(user_id=b, task_id=world["mand"], work_date=TODAY).one()
    assert Decimal(entry.hours) == 0  # запись не удалена (SPEC: записи не удаляются)
    assert db.query(AuditLog).filter_by(entity="work_entries", entity_id=entry.id).count() == 1
    assert db.query(WorkEntry).filter_by(user_id=d_, work_date=TODAY).count() == 0
    db.close()


def test_10_unassign(client, world):
    c = world["ids"][2]
    assert _post(client, world, "unassign", {"user_id": c}) == {"removed": 1}
    assert _post(client, world, "unassign", {"user_id": c}) == {"removed": 0}
    day = _get(client, world)["today"]
    # Часы остались — человек виден на работе с часами (не «расставлен»)
    row = next(p for p in _job(day, world["mand"])["people"] if p["user_id"] == c)
    assert row["placed"] is False and Decimal(row["hours"]) == Decimal("6.5")


def test_11_no_hours_for_future(client, world):
    tomorrow = (TODAY + timedelta(days=1)).isoformat()
    _post(client, world, "hours", {"task_id": world["mand"], "hours": "8",
                                   "work_date": tomorrow}, status=409)
    _post(client, world, "person-hours", {"task_id": world["mand"], "user_id": world["ids"][0],
                                          "hours": "8", "work_date": tomorrow}, status=409)


def test_12_today_becomes_yesterday_and_copy(client, world):
    """Завтра: «вчера» — это сегодняшний день, «как вчера» ставит всех туда же."""
    tomorrow = TODAY + timedelta(days=1)
    d = _get(client, world, work_date=tomorrow.isoformat())
    y = d["yesterday"]
    assert y["date"] == TODAY.isoformat()
    by_user = {p["user_id"]: (j["task_id"], Decimal(str(p["hours"])))
               for j in y["jobs"] for p in j["people"]}
    a, b, c, d_, e = world["ids"]
    assert by_user[a] == (world["mand"], 8)
    assert by_user[e] == (world["kiwi"], 7)
    assert b not in by_user and d_ not in by_user  # «не работал(а)»
    # «Вчера» на работе: открытые работы на завтра — с числом людей вчера, первыми
    assert d["open_jobs"][0]["task_id"] == world["mand"]
    assert d["open_jobs"][0]["yesterday_count"] == 2  # a и c (c — по часам)

    res = _post(client, world, "copy", {"work_date": tomorrow.isoformat()})
    # a — по расстановке, c — по часам без расстановки, e — киви
    assert res["placed"] == 3
    day = _get(client, world, work_date=tomorrow.isoformat())["today"]
    assert {p["user_id"] for p in _job(day, world["mand"])["people"]} == {a, c}
    assert {p["user_id"] for p in _job(day, world["kiwi"])["people"]} == {e}
    # Повтор ничего не делает: все уже стоят
    assert _post(client, world, "copy", {"work_date": tomorrow.isoformat()})["placed"] == 0


def test_13_copy_skips_finished_job_and_empty_day(client, world):
    a = world["ids"][0]
    two_days = TODAY - timedelta(days=2)
    db = SessionLocal()
    db.add(DayAssignment(work_date=two_days, user_id=a, task_id=world["ended"],
                         created_by=world["boss"]["id"]))
    db.commit()
    db.close()
    later = TODAY + timedelta(days=2)
    res = _post(client, world, "copy", {"work_date": later.isoformat(),
                                        "from_date": two_days.isoformat()})
    assert res == {"placed": 0, "skipped_jobs": ["Riego (terminado)"]}
    _post(client, world, "copy", {"work_date": later.isoformat(),
                                  "from_date": (TODAY - timedelta(days=30)).isoformat()},
          status=409)


def test_14_worker_today_shows_the_job_he_is_placed_on(client, world):
    """Работник числится на двух заданиях, а сегодня поставлен на одно — видит его."""
    a = world["ids"][0]
    db = SessionLocal()
    if not db.query(TaskAssignment).filter_by(task_id=world["kiwi"], user_id=a).count():
        db.add(TaskAssignment(task_id=world["kiwi"], user_id=a))
        db.commit()
    db.close()
    hdr = {"X-Telegram-Init-Data": make_init_data(100050)}
    r = client.get("/api/me/today", headers=hdr)
    assert r.status_code == 200, r.text
    assert [t["id"] for t in r.json()["tasks"]] == [world["mand"]]


def test_15_fill_the_rest_keeps_exceptions(client, world):
    """«Записать остальным»: у кого часы уже есть (исключение руководителя или свои),
    тех не трогаем."""
    # На киви сегодня e с 7 ч (тест 08); добавляем Ana без часов.
    a, e = world["ids"][0], world["ids"][4]
    _post(client, world, "assign", {"task_id": world["kiwi"], "user_ids": [a], "mode": "add"})
    res = _post(client, world, "hours", {"task_id": world["kiwi"], "hours": "8", "only_missing": True})
    assert res == {"people": 2, "created": 1, "changed": 0, "same": 1}
    day = _get(client, world)["today"]
    hours = {p["user_id"]: Decimal(str(p["hours"])) for p in _job(day, world["kiwi"])["people"]}
    assert hours == {a: 8, e: 7}


def test_16_placement_audit_names_person_and_day(client, world):
    db = SessionLocal()
    rows = db.query(AuditLog).filter_by(entity="day_assignments").all()
    assert rows and all(r.reason and r.reason.startswith("user_id=") and "work_date=" in r.reason
                        for r in rows)
    # Снятую строку id не получает новая (AUTOINCREMENT): журнал не путает людей
    max_id = db.query(DayAssignment.id).order_by(DayAssignment.id.desc()).first()[0]
    db.close()
    c = world["ids"][2]
    _post(client, world, "assign", {"task_id": world["kiwi"], "user_ids": [c], "mode": "add"})
    _post(client, world, "unassign", {"user_id": c})
    _post(client, world, "assign", {"task_id": world["kiwi"], "user_ids": [c], "mode": "add"})
    db = SessionLocal()
    rec = db.query(DayAssignment).filter_by(work_date=TODAY, user_id=c).one()
    assert rec.id > max_id + 1
    db.close()


def test_17_fix_hours_of_someone_who_left(client, world):
    """Ушедшему можно поправить уже записанные часы, но не записать новые."""
    a = world["ids"][0]
    db = SessionLocal()
    db.get(User, a).is_active = False
    db.commit()
    db.close()
    try:
        _post(client, world, "person-hours", {"task_id": world["kiwi"], "user_id": a, "hours": "5"})
        _post(client, world, "person-hours", {"task_id": world["ended"], "user_id": a, "hours": "5",
                                              "work_date": YESTERDAY.isoformat()}, status=404)
    finally:
        db = SessionLocal()
        db.get(User, a).is_active = True
        db.commit()
        db.close()


def test_18_worker_sees_his_tasks_if_placed_job_was_closed(client, world):
    a = world["ids"][0]
    db = SessionLocal()
    rec = db.query(DayAssignment).filter_by(work_date=TODAY, user_id=a).one()
    placed = rec.task_id
    db.get(Task, placed).status = TaskStatus.done
    db.commit()
    db.close()
    try:
        r = client.get("/api/me/today", headers={"X-Telegram-Init-Data": make_init_data(100050)})
        assert r.status_code == 200
        assert r.json()["tasks"], "пустой «Сегодня» у работника"
    finally:
        db = SessionLocal()
        db.get(Task, placed).status = TaskStatus.active
        db.commit()
        db.close()
