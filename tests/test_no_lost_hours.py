"""Доска #46: часы не теряются без интернета и при долго открытом приложении.

- вход, сделанный утром, действует и вечером; устаревший отличим от поддельного;
- отправка из телефона доходит позже: повтор не создаёт вторую запись и не
  переписывает то, что поменяли с тех пор;
- повтор после сбоя не создаёт вторую работу, человека, заказчика, поле или вещь.
"""
import hashlib
import hmac
import json
import os
import time
from datetime import timedelta
from urllib.parse import urlencode

import pytest

from app.db import SessionLocal
from app.models import AuditLog, Task, User, WorkEntry
from app.tz import today_local
from tests.conftest import init_for, seed_manager

TODAY = today_local().isoformat()


def _ago(days: int) -> str:
    """Свой день каждому тесту «Всем по»: часы на других работах не мешают."""
    return (today_local() - timedelta(days=days)).isoformat()


def _signed(tg_id: int, age_seconds: int) -> dict:
    pairs = {"user": json.dumps({"id": tg_id}), "auth_date": str(int(time.time()) - age_seconds)}
    check = "\n".join(f"{k}={pairs[k]}" for k in sorted(pairs))
    secret = hmac.new(b"WebAppData", os.environ["BOT_TOKEN"].encode(), hashlib.sha256).digest()
    pairs["hash"] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    return {"X-Telegram-Init-Data": urlencode(pairs)}


@pytest.fixture(scope="module")
def world(client, fake_telegram):
    boss = seed_manager()
    h = init_for(boss)

    def person(name):
        return client.post("/api/users", json={"name": name, "hourly_rate": "10"}, headers=h).json()

    petr, oleg, ivan = person("Пётр"), person("Олег"), person("Иван")
    customer = client.post("/api/clients", json={"name": "Ферма"}, headers=h).json()
    return {"h": h, "boss": boss, "petr": petr, "oleg": oleg, "ivan": ivan, "client": customer}


def _job(client, w, title, *people, day=TODAY):
    task = client.post("/api/tasks", json={
        "title": title, "client_id": w["client"]["id"], "status": "active",
        "created_by": w["boss"]["id"],
    }, headers=w["h"]).json()
    r = client.post("/api/day/assign", json={
        "work_date": day, "task_id": task["id"], "user_ids": [p["id"] for p in people],
    }, headers=w["h"])
    assert r.status_code == 200, r.text
    return task["id"]


def _hours(user, task_id, day=TODAY) -> list[str]:
    with SessionLocal() as db:
        rows = db.query(WorkEntry).filter(
            WorkEntry.user_id == user["id"], WorkEntry.task_id == task_id,
            WorkEntry.work_date == day).all()
        return [f"{r.hours:.2f}" for r in rows]


# ---------- 10: вход утром, часы вечером ----------

def test_login_from_the_morning_still_works_in_the_evening(client, world):
    headers = _signed(100000 + world["boss"]["id"], 14 * 3600)
    assert client.get("/api/day", headers=headers).status_code == 200


def test_day_old_login_is_refused_and_marked_as_expired(client, world):
    r = client.get("/api/day", headers=_signed(100000 + world["boss"]["id"], 25 * 3600))
    assert r.status_code == 401
    assert r.headers.get("X-Auth") == "expired"


def test_forged_login_is_refused_and_not_marked_as_expired(client, world):
    headers = _signed(100000 + world["boss"]["id"], 60)
    headers["X-Telegram-Init-Data"] = headers["X-Telegram-Init-Data"][:-4] + "0000"
    r = client.get("/api/day", headers=headers)
    assert r.status_code == 401
    assert "X-Auth" not in r.headers


# ---------- 14: отправка из телефона ----------

def test_person_hours_resent_makes_one_record(client, world):
    task = _job(client, world, "Повтор", world["petr"])
    body = {"work_date": TODAY, "task_id": task, "user_id": world["petr"]["id"],
            "hours": "8.00", "seen": None}
    for _ in range(2):
        r = client.post("/api/day/person-hours", json=body, headers=world["h"])
        assert r.status_code == 200, r.text
    assert _hours(world["petr"], task) == ["8.00"]


def test_person_hours_do_not_overwrite_a_later_change(client, world):
    """Ввели 8 без связи, а с другого телефона уже записали 6 — 6 остаётся."""
    task = _job(client, world, "Другой телефон", world["petr"])
    person = {"work_date": TODAY, "task_id": task, "user_id": world["petr"]["id"]}
    client.post("/api/day/person-hours", json={**person, "hours": "6"}, headers=world["h"])
    r = client.post("/api/day/person-hours", json={**person, "hours": "8", "seen": None},
                    headers=world["h"])
    assert r.status_code == 409
    assert "Пётр" in r.json()["detail"] and "6" in r.json()["detail"]
    assert _hours(world["petr"], task) == ["6.00"]
    # увидел 6 и поправил на 8 — проходит
    r = client.post("/api/day/person-hours", json={**person, "hours": "8", "seen": "6"},
                    headers=world["h"])
    assert r.status_code == 200, r.text
    assert _hours(world["petr"], task) == ["8.00"]


def test_delayed_person_hours_do_not_double_the_day_on_another_job(client, world):
    """8 ч на работе X набраны без связи, а человека тем временем записали на Y."""
    petr, day = world["petr"], _ago(10)
    first = _job(client, world, "Было на экране", petr, day=day)
    second = _job(client, world, "Переставили", petr, day=day)
    client.post("/api/day/person-hours", json={"work_date": day, "task_id": second,
                                               "user_id": petr["id"], "hours": "8"},
                headers=world["h"])
    late = {"work_date": day, "task_id": first, "user_id": petr["id"], "hours": "8",
            "seen": None, "seen_other": "0"}
    r = client.post("/api/day/person-hours", json=late, headers=world["h"])
    assert r.status_code == 409
    assert "Пётр" in r.json()["detail"]
    assert _hours(petr, first, day) == []
    # видел 8 ч на другой работе и всё равно записал 2 — это вторая работа за день
    r = client.post("/api/day/person-hours", json={**late, "hours": "2", "seen_other": "8"},
                    headers=world["h"])
    assert r.status_code == 200, r.text
    assert _hours(petr, first, day) == ["2.00"]


def test_delayed_all_by_does_not_raise_hours_over_a_new_second_job(client, world):
    """4 ч уже на работе, «всем по 8» ждёт связи, а на другой работе появились ещё 4."""
    petr, day = world["petr"], _ago(12)
    first = _job(client, world, "Первая", petr, day=day)
    job = {"work_date": day, "task_id": first, "hours": "4"}
    assert client.post("/api/day/hours", json=job, headers=world["h"]).status_code == 200
    second = client.post("/api/tasks", json={
        "title": "Вторая", "client_id": world["client"]["id"], "status": "active",
        "created_by": world["boss"]["id"], "date_start": day, "user_ids": [petr["id"]],
    }, headers=world["h"]).json()["id"]
    # запись из задания: человек остаётся расставленным на первой работе
    r = client.post("/work-entries", json={"task_id": second, "work_date": day, "hours": "4",
                                           "user_id": petr["id"]}, headers=world["h"])
    assert r.status_code == 201, r.text
    uid = str(petr["id"])
    late = {**job, "hours": "8", "seen": {uid: "4"}, "seen_other": {uid: "0"}}
    r = client.post("/api/day/hours", json=late, headers=world["h"])
    # на работе больше никого: писать некому, но и не удваиваем
    assert r.status_code == 200, r.text
    assert [k["name"] for k in r.json()["kept"]] == ["Пётр"]
    assert _hours(petr, first, day) == ["4.00"]


def test_edit_of_an_entry_does_not_overwrite_a_later_change(client, world):
    petr, day = world["petr"], _ago(11)
    task = _job(client, world, "Правка", petr, day=day)
    entry = client.post("/work-entries", json={
        "task_id": task, "work_date": day, "hours": "5", "user_id": petr["id"],
    }, headers=world["h"]).json()
    path = f"/work-entries/{entry['id']}"
    assert client.patch(path, json={"hours": "6"}, headers=world["h"]).status_code == 200
    r = client.patch(path, json={"hours": "8", "was": "5"}, headers=world["h"])
    assert r.status_code == 409
    assert _hours(petr, task, day) == ["6.00"]
    assert client.patch(path, json={"hours": "8", "was": "6"}, headers=world["h"]).status_code == 200


def test_all_by_resent_writes_once_and_only_for_the_people_on_screen(client, world):
    petr, oleg, ivan = world["petr"], world["oleg"], world["ivan"]
    day = _ago(2)
    task = _job(client, world, "Всем по", petr, oleg, day=day)
    body = {"work_date": day, "task_id": task, "hours": "8",
            "seen": {str(petr["id"]): None, str(oleg["id"]): None}}
    # пока ждали связи: Ивана добавили, а Олегу записали 5 ч с другого телефона
    client.post("/api/day/assign", json={"work_date": day, "task_id": task,
                                         "user_ids": [ivan["id"]], "mode": "add"},
                headers=world["h"])
    client.post("/api/day/person-hours", json={"work_date": day, "task_id": task,
                                               "user_id": oleg["id"], "hours": "5"},
                headers=world["h"])
    for _ in range(2):
        r = client.post("/api/day/hours", json=body, headers=world["h"])
        assert r.status_code == 200, r.text
    assert [k["name"] for k in r.json()["kept"]] == ["Олег"]
    assert _hours(petr, task, day) == ["8.00"]
    assert _hours(oleg, task, day) == ["5.00"]
    assert _hours(ivan, task, day) == []


def test_all_by_names_the_person_moved_away_meanwhile(client, world):
    petr, oleg = world["petr"], world["oleg"]
    day = _ago(3)
    task = _job(client, world, "Откуда", petr, oleg, day=day)
    _job(client, world, "Куда", oleg, day=day)
    client.post("/api/day/unassign", json={"work_date": day, "task_id": task, "user_id": oleg["id"]},
                headers=world["h"])
    r = client.post("/api/day/hours", json={
        "work_date": day, "task_id": task, "hours": "7",
        "seen": {str(petr["id"]): None, str(oleg["id"]): None}}, headers=world["h"])
    assert r.status_code == 200, r.text
    assert [k["name"] for k in r.json()["kept"]] == ["Олег"]
    assert _hours(petr, task, day) == ["7.00"]
    assert _hours(oleg, task, day) == []


def test_day_view_says_whose_hours_all_by_would_keep(client, world):
    petr, oleg = world["petr"], world["oleg"]
    day = (today_local() - timedelta(days=1)).isoformat()
    task = _job(client, world, "Отдельные", petr, oleg, day=day)
    client.post("/api/day/hours", json={"work_date": day, "task_id": task, "hours": "8"},
                headers=world["h"])
    client.post("/api/day/person-hours", json={"work_date": day, "task_id": task,
                                               "user_id": oleg["id"], "hours": "6"},
                headers=world["h"])
    view = client.get("/api/day", headers=world["h"]).json()
    job = next(j for j in view["yesterday"]["jobs"] if j["task_id"] == task)
    assert {p["name"]: p["own"] for p in job["people"]} == {"Пётр": False, "Олег": True}


# ---------- 32: повтор создания ----------

def _twice(client, w, path, body):
    first = client.post(path, json=body, headers=w["h"])
    second = client.post(path, json=body, headers=w["h"])
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert first.json()["repeated"] is False
    assert second.json()["repeated"] is True
    assert second.json()["id"] == first.json()["id"]
    return first.json()


def _count(model, **where) -> int:
    with SessionLocal() as db:
        return db.query(model).filter_by(**where).count()


def test_task_with_people_is_created_once(client, world):
    petr, oleg = world["petr"], world["oleg"]
    task = _twice(client, world, "/api/tasks", {
        "title": "Подрезка", "client_id": world["client"]["id"], "status": "active",
        "created_by": world["boss"]["id"], "user_ids": [petr["id"], oleg["id"]],
        "request_id": "task-1"})
    assert _count(Task, title="Подрезка") == 1
    r = client.get(f"/api/tasks/{task['id']}", headers=world["h"])
    assert sorted(a["user"]["name"] for a in r.json()["assignments"]) == ["Олег", "Пётр"]


def test_task_is_not_created_without_its_people(client, world):
    r = client.post("/api/tasks", json={
        "title": "Без людей не бывает", "client_id": world["client"]["id"],
        "created_by": world["boss"]["id"], "user_ids": [world["petr"]["id"], 999999],
    }, headers=world["h"])
    assert r.status_code == 404
    assert _count(Task, title="Без людей не бывает") == 0


def test_same_key_with_other_data_is_refused(client, world):
    body = {"name": "Мария", "hourly_rate": "11", "request_id": "person-1"}
    _twice(client, world, "/api/users", body)
    r = client.post("/api/users", json={**body, "name": "Мария Л."}, headers=world["h"])
    assert r.status_code == 409
    assert "не записано" in r.json()["detail"]
    assert _count(User, name="Мария") == 1 and _count(User, name="Мария Л.") == 0
    with SessionLocal() as db:
        assert db.query(AuditLog).filter_by(entity="users", new_value="Мария").count() == 1


def test_customer_field_and_item_are_created_once(client, world):
    customer = _twice(client, world, "/api/clients", {"name": "Сады", "request_id": "client-1"})
    _twice(client, world, f"/api/clients/{customer['id']}/locations",
           {"name": "Поле у реки", "request_id": "loc-1"})
    item = _twice(client, world, "/api/inventory",
                  {"name": "Секатор", "qty": 10, "request_id": "item-1"})
    assert item["total"] == 10
    r = client.get(f"/api/clients/{customer['id']}/locations", headers=world["h"])
    assert [x["name"] for x in r.json()] == ["Поле у реки"]
    items = client.get("/api/inventory", headers=world["h"]).json()
    assert [(i["name"], i["total"]) for i in items if i["name"] == "Секатор"] == [("Секатор", 10)]


def test_resent_inventory_movements_move_once(client, world):
    item = client.post("/api/inventory", json={"name": "Ящики", "qty": 10},
                       headers=world["h"]).json()
    base = f"/api/inventory/{item['id']}"

    def twice(action, body):
        out = [client.post(f"{base}/{action}", json=body, headers=world["h"]) for _ in range(2)]
        assert [r.status_code for r in out] == [200, 200], [r.text for r in out]
        return out[1].json()

    assert twice("restock", {"qty": 5, "request_id": "r-1"})["stock"] == 15
    petr = world["petr"]["id"]
    # после первого раза на складе меньше, чем просят: повтор не отказ, а то же самое
    assert twice("give", {"user_ids": [petr], "qty": 8, "request_id": "g-1"})["stock"] == 7
    assert twice("return", {"user_id": petr, "qty": 3, "request_id": "b-1"})["stock"] == 10
    assert twice("write-off", {"qty": 4, "request_id": "w-1"})["stock"] == 6


def test_key_of_a_deleted_field_does_not_point_at_a_new_one(client, world):
    base = f"/api/clients/{world['client']['id']}/locations"
    body = {"name": "Временное", "request_id": "loc-del"}
    first = client.post(base, json=body, headers=world["h"]).json()
    client.delete(f"{base}/{first['id']}", headers=world["h"])
    other = client.post(base, json={"name": "Другое"}, headers=world["h"]).json()
    again = client.post(base, json=body, headers=world["h"]).json()
    assert again["name"] == "Временное" and again["id"] != other["id"]
