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
from tests.conftest import init_for, make_init_data, seed_manager, send_notices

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


def test_04_second_field_adds_and_set_mode_unticks(client, world):
    a, b, c, d_, e = world["ids"]
    # На киви теперь e и d_: d_ остаётся и на мандаринах — полей за день бывает несколько (доска #57)
    res = _post(client, world, "assign", {"task_id": world["kiwi"], "user_ids": [e, d_]})
    assert res == {"placed": 2, "changed": 1, "removed": 0}
    day = _get(client, world)["today"]
    assert [p["user_id"] for p in _job(day, world["mand"])["people"]] == [a, b, c, d_]
    assert day["people_count"] == 5  # человек на двух полях — один человек
    assert [j["task_id"] for j in day["jobs"]] == [world["mand"], world["kiwi"]]  # по порядку
    # На мандаринах сняли галочки с c и d_: на киви d_ остаётся
    res = _post(client, world, "assign", {"task_id": world["mand"], "user_ids": [a, b]})
    assert res == {"placed": 2, "changed": 0, "removed": 2}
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
    assert res == {"people": 3, "created": 3, "changed": 0, "same": 0, "kept": [], "over": []}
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
    assert (log.old_value, log.new_value, log.actor_id) == ("8.00", "6.5", world["boss"]["id"])
    # Человек видит, что часы поменяли (SPEC п.9)
    send_notices()
    assert 100052 in [c for c, _, _ in world["tg"].sent]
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
    body = {"task_id": world["mand"], "user_id": c}
    assert _post(client, world, "unassign", {**body, "task_id": world["kiwi"]}) == {"removed": 0}
    assert _post(client, world, "unassign", body) == {"removed": 1}
    assert _post(client, world, "unassign", body) == {"removed": 0}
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

    # «Сегодня туда же» — по одному полю: a — по расстановке, c — по часам без расстановки
    db = SessionLocal()
    tasks = db.query(Task).count()
    db.close()
    same = {"work_date": tomorrow.isoformat(), "task_id": world["mand"]}
    for _ in range(2):  # повтор ничего не меняет
        assert _post(client, world, "copy", same) == {"placed": 2, "skipped": []}
        day = _get(client, world, work_date=tomorrow.isoformat())["today"]
        assert {p["user_id"] for p in _job(day, world["mand"])["people"]} == {a, c}
        assert _job(day, world["kiwi"]) is None
    db = SessionLocal()
    assert db.query(Task).count() == tasks  # задание то же
    db.close()


def test_13_copy_refuses_finished_job_and_empty_day(client, world):
    a = world["ids"][0]
    db = SessionLocal()
    db.add(DayAssignment(work_date=YESTERDAY, user_id=a, task_id=world["ended"],
                         created_by=world["boss"]["id"]))
    db.commit()
    db.close()
    _post(client, world, "copy", {"task_id": world["ended"]}, status=409)  # сегодня не идёт
    _post(client, world, "copy", {"task_id": world["kiwi"]}, status=409)   # вчера там никого
    db = SessionLocal()
    db.query(DayAssignment).filter_by(work_date=YESTERDAY, task_id=world["ended"]).delete()
    db.commit()
    db.close()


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


def test_15_hours_for_everyone_keep_own_and_exceptions(client, world):
    """«Всем по N» не трогает: часы, которые записал сам работник; исключения
    руководителя; людей с часами на другой работе в этот день (ревью #16)."""
    d3 = (TODAY - timedelta(days=3)).isoformat()
    a, b, c, d_, e = world["ids"]
    _post(client, world, "assign", {"work_date": d3, "task_id": world["mand"],
                                    "user_ids": [a, b, c, d_], "mode": "set"})
    db = SessionLocal()
    db.add(WorkEntry(user_id=d_, task_id=world["mand"], work_date=TODAY - timedelta(days=3),
                     hours=Decimal(10), rate_snapshot=Decimal(10), entered_by=d_))
    db.add(WorkEntry(user_id=e, task_id=world["kiwi"], work_date=TODAY - timedelta(days=3),
                     hours=Decimal(8), rate_snapshot=Decimal(10), entered_by=world["boss"]["id"]))
    db.commit()
    db.close()
    _post(client, world, "assign", {"work_date": d3, "task_id": world["mand"],
                                    "user_ids": [e], "mode": "add"})

    res = _post(client, world, "hours", {"work_date": d3, "task_id": world["mand"], "hours": "8"})
    assert (res["people"], res["created"], res["changed"]) == (3, 3, 0), res
    assert [(k["user_id"], k["hours"] and Decimal(str(k["hours"]))) for k in res["kept"]] == [(d_, 10), (e, None)], res

    _post(client, world, "person-hours", {"work_date": d3, "task_id": world["mand"],
                                          "user_id": c, "hours": "6"})
    res = _post(client, world, "hours", {"work_date": d3, "task_id": world["mand"], "hours": "9"})
    assert (res["people"], res["changed"]) == (2, 2), res
    assert {k["user_id"] for k in res["kept"]} == {c, d_, e}

    db = SessionLocal()
    got = {w.user_id: Decimal(w.hours) for w in db.query(WorkEntry).filter_by(
        task_id=world["mand"], work_date=TODAY - timedelta(days=3))}
    db.close()
    assert got == {a: 9, b: 9, c: 6, d_: 10}


def test_16_fix_hours_on_finished_job(client, world):
    """Часы на завершённой работе: поправить можно, новые — только до дня завершения."""
    a, b = world["ids"][0], world["ids"][1]
    db = SessionLocal()
    cl_id = db.get(Task, world["mand"]).client_id
    done = Task(title="Desbroce (hecho)", client_id=cl_id, status=TaskStatus.done, created_by=world["boss"]["id"],
                date_start=TODAY - timedelta(days=5))
    db.add(done)
    db.commit()
    db.add(WorkEntry(user_id=a, task_id=done.id, work_date=YESTERDAY, hours=Decimal(8),
                     rate_snapshot=Decimal(10), entered_by=world["boss"]["id"]))
    db.commit()
    done_id = done.id
    db.close()
    y = YESTERDAY.isoformat()
    _post(client, world, "person-hours", {"work_date": y, "task_id": done_id, "user_id": a,
                                          "hours": "7.5"})
    # Новые — за дни до завершения можно (доска #45), позже — нет.
    _post(client, world, "person-hours", {"work_date": TODAY.isoformat(), "task_id": done_id,
                                          "user_id": b, "hours": "8"}, status=409)
    _post(client, world, "person-hours", {"work_date": y, "task_id": done_id, "user_id": b,
                                          "hours": "8"})
    db = SessionLocal()
    assert Decimal(db.query(WorkEntry).filter_by(user_id=a, task_id=done_id).one().hours) == Decimal("7.5")
    assert not db.query(DayAssignment).filter_by(task_id=done_id).count()
    db.close()


def test_17_worker_today_no_old_jobs_when_placed_job_is_not_listed(client, world):
    """Поставлен на работу, которая сегодня не идёт, — прочие свои задания «сегодняшними»
    не видит (доска #63)."""
    b = world["ids"][1]
    db = SessionLocal()
    db.query(DayAssignment).filter_by(work_date=TODAY, user_id=b).delete()
    db.add(DayAssignment(work_date=TODAY, user_id=b, task_id=world["ended"],
                         created_by=world["boss"]["id"]))
    if not db.query(TaskAssignment).filter_by(task_id=world["kiwi"], user_id=b).count():
        db.add(TaskAssignment(task_id=world["kiwi"], user_id=b))
    db.commit()
    db.close()
    r = client.get("/api/me/today", headers={"X-Telegram-Init-Data": make_init_data(100051)})
    assert r.status_code == 200, r.text
    assert world["kiwi"] not in [t["id"] for t in r.json()["tasks"]]
    assert world["ended"] not in [t["id"] for t in r.json()["tasks"]]


def test_18_hours_for_everyone_keeps_only_the_tapped_one(client, world):
    """Двое: одному руководитель поставил 6,5 отдельно, другому «всем по 8».
    «Всем по 9» меняет второго, первый остаётся (ревью #16)."""
    d4 = (TODAY - timedelta(days=4)).isoformat()
    a, b = world["ids"][0], world["ids"][1]
    _post(client, world, "assign", {"work_date": d4, "task_id": world["kiwi"],
                                    "user_ids": [a, b], "mode": "set"})
    _post(client, world, "person-hours", {"work_date": d4, "task_id": world["kiwi"],
                                          "user_id": b, "hours": "6.5"})
    res = _post(client, world, "hours", {"work_date": d4, "task_id": world["kiwi"], "hours": "8"})
    assert (res["people"], res["created"]) == (1, 1), res
    res = _post(client, world, "hours", {"work_date": d4, "task_id": world["kiwi"], "hours": "9"})
    assert (res["people"], res["changed"]) == (1, 1), res
    assert [k["user_id"] for k in res["kept"]] == [b], res


def test_19_worker_today_job_without_start_date(client, world):
    """Работа без даты начала идёт уже сейчас — и у руководителя, и у работника."""
    c = world["ids"][2]
    db = SessionLocal()
    t = Task(title="Sin fecha", client_id=db.get(Task, world["mand"]).client_id,
             status=TaskStatus.active, created_by=world["boss"]["id"], date_start=None)
    db.add(t)
    db.commit()
    tid = t.id
    db.close()
    _post(client, world, "assign", {"task_id": tid, "user_ids": [c], "mode": "set"})
    r = client.get("/api/me/today", headers={"X-Telegram-Init-Data": make_init_data(100052)})
    assert r.status_code == 200, r.text
    # Сегодня c на этой работе; «Recogida» тоже видна — там у него уже есть часы (test_07)
    assert tid in [x["id"] for x in r.json()["tasks"]]


def test_20_hours_for_everyone_one_person_job(client, world):
    """Один человек на работе: «Всем по 9» меняет его 8 на 9."""
    d6 = (TODAY - timedelta(days=5)).isoformat()
    a = world["ids"][0]
    _post(client, world, "assign", {"work_date": d6, "task_id": world["kiwi"],
                                    "user_ids": [a], "mode": "set"})
    assert _post(client, world, "hours", {"work_date": d6, "task_id": world["kiwi"],
                                          "hours": "8"})["created"] == 1
    res = _post(client, world, "hours", {"work_date": d6, "task_id": world["kiwi"], "hours": "9"})
    assert (res["people"], res["changed"], res["kept"]) == (1, 1, []), res


def test_21_hours_not_from_all_are_kept(client, world):
    """«Всем по N» меняет только то, что записала сама: исправленные в задании часы
    и часы человека, которого сняли и поставили снова, остаются (ревью #16)."""
    d2 = (TODAY - timedelta(days=2)).isoformat()
    e = world["ids"][4]
    _post(client, world, "assign", {"work_date": d2, "task_id": world["kiwi"],
                                    "user_ids": [e], "mode": "set"})
    assert _post(client, world, "hours", {"work_date": d2, "task_id": world["kiwi"],
                                          "hours": "8"})["created"] == 1
    res = _post(client, world, "hours", {"work_date": d2, "task_id": world["kiwi"], "hours": "9"})
    assert (res["people"], res["changed"], res["kept"]) == (1, 1, []), res
    # Исправили в задании (PATCH /work-entries) — «Всем по» его больше не меняет
    a = world["ids"][0]
    _post(client, world, "assign", {"work_date": d2, "task_id": world["kiwi"],
                                    "user_ids": [a], "mode": "add"})
    _post(client, world, "hours", {"work_date": d2, "task_id": world["kiwi"], "hours": "9"})
    db = SessionLocal()
    entry_id = db.query(WorkEntry).filter_by(user_id=a, task_id=world["kiwi"],
                                             work_date=TODAY - timedelta(days=2)).one().id
    db.close()
    r = client.patch(f"/work-entries/{entry_id}", json={"hours": "6"}, headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    res = _post(client, world, "hours", {"work_date": d2, "task_id": world["kiwi"], "hours": "8"})
    assert (res["people"], res["changed"]) == (1, 1) and [k["user_id"] for k in res["kept"]] == [a], res
    # Сняли с работы и вернули — его часы остаются как есть
    _post(client, world, "unassign", {"work_date": d2, "task_id": world["kiwi"], "user_id": e})
    _post(client, world, "assign", {"work_date": d2, "task_id": world["kiwi"],
                                    "user_ids": [e], "mode": "add"})
    res = _post(client, world, "hours", {"work_date": d2, "task_id": world["kiwi"], "hours": "7"})
    assert res["people"] == 0 and {k["user_id"] for k in res["kept"]} == {a, e}, res


def test_22_placement_log_names_person_and_day(client, world):
    """Журнал расстановки говорит, кого и на какой день, даже когда строку сняли."""
    a = world["ids"][0]
    d = YESTERDAY
    _post(client, world, "assign", {"work_date": d.isoformat(), "task_id": world["kiwi"],
                                    "user_ids": [a], "mode": "add"})
    _post(client, world, "unassign", {"work_date": d.isoformat(), "task_id": world["kiwi"],
                                      "user_id": a})
    db = SessionLocal()
    rows = (db.query(AuditLog).filter_by(entity="day_assignments")
            .filter(AuditLog.reason == f"user={a} date={d.isoformat()}")
            .order_by(AuditLog.id).all())
    assert rows and rows[-1].new_value is None and rows[-1].old_value == str(world["kiwi"])
    assert not db.query(AuditLog).filter_by(entity="day_assignments").filter(
        AuditLog.reason.is_(None)).count()
    db.close()


def test_23_fix_hours_of_someone_who_left(client, world):
    """Ушедшему уже записанные часы поправить можно, новые — нет, на работу не ставим."""
    gone = world["gone"]
    db = SessionLocal()
    db.add(WorkEntry(user_id=gone, task_id=world["mand"], work_date=YESTERDAY, hours=Decimal(8),
                     rate_snapshot=Decimal(10), entered_by=world["boss"]["id"]))
    db.commit()
    db.close()
    y = YESTERDAY.isoformat()
    _post(client, world, "person-hours", {"work_date": y, "task_id": world["mand"],
                                          "user_id": gone, "hours": "6"})
    _post(client, world, "person-hours", {"work_date": y, "task_id": world["kiwi"],
                                          "user_id": gone, "hours": "6"}, status=404)
    db = SessionLocal()
    assert Decimal(db.query(WorkEntry).filter_by(user_id=gone, work_date=YESTERDAY).one().hours) == 6
    assert not db.query(DayAssignment).filter_by(user_id=gone).count()
    db.close()
