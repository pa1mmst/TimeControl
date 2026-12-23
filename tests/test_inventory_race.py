"""Инвентарь с двух телефонов (доска #47, аудит #41, находки 33 и 44).

Два запроса приходят одновременно: «на складе» + «на руках» = «всего», одна вещь — одна
карточка, вещь на руках не удаляется без явного подтверждения.
"""
import time
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pytest
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session
from sqlalchemy.sql.dml import Update

from app.db import SessionLocal
from app.models import InventoryHolding, InventoryItem, User
from app.services import inventory as svc
from tests.conftest import init_for, seed_manager


@pytest.fixture(scope="module")
def crew(fresh_db):
    boss = seed_manager()
    db = SessionLocal()
    people = [User(name=n, hourly_rate=Decimal("11.00"), is_active=True)
              for n in ("Ahmed", "Fatima", "Juan")]
    db.add_all(people)
    db.commit()
    ids = [u.id for u in people]
    db.close()
    return boss, ids


@pytest.fixture(autouse=True)
def slow_log(monkeypatch):
    """Журнал пишется между чтением остатка и commit: пауза здесь даёт второму запросу
    прочитать то же самое, и гонка повторяется каждый раз, а не изредка."""
    log = svc._log

    def slow(*args, **kwargs):
        time.sleep(0.1)
        log(*args, **kwargs)

    monkeypatch.setattr(svc, "_log", slow)


def _at_once(*calls):
    with ThreadPoolExecutor(len(calls)) as pool:
        return [f.result() for f in [pool.submit(c) for c in calls]]


def _post(client, boss, url, body):
    return lambda: client.post(url, headers=init_for(boss), json=body)


def _new(client, boss, name, qty, holder_id=None):
    r = client.post("/api/inventory", headers=init_for(boss),
                    json={"name": name, "qty": qty, "holder_id": holder_id})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _cards(client, boss, name):
    items = client.get("/api/inventory", headers=init_for(boss)).json()
    return [i for i in items if i["name"].casefold() == name.casefold()]


def _counts(client, boss, name):
    """(на складе, на руках, всего) единственной карточки."""
    [i] = _cards(client, boss, name)
    assert sum(h["qty"] for h in i["holders"]) == i["given"]
    return i["stock"], i["given"], i["total"]


def test_two_phones_give_more_than_there_is(client, crew):
    boss, ids = crew
    url = f"/api/inventory/{_new(client, boss, 'Секатор', 10)}/give"
    res = _at_once(_post(client, boss, url, {"user_ids": [ids[0]], "qty": 6}),
                   _post(client, boss, url, {"user_ids": [ids[1]], "qty": 6}))
    assert sorted(r.status_code for r in res) == [200, 400], [r.text for r in res]
    assert _counts(client, boss, "Секатор") == (4, 6, 10)


def test_two_phones_give_to_one_person(client, crew):
    boss, ids = crew
    url = f"/api/inventory/{_new(client, boss, 'Перчатки', 10)}/give"
    body = {"user_ids": [ids[0]], "qty": 3}
    res = _at_once(_post(client, boss, url, body), _post(client, boss, url, body))
    assert [r.status_code for r in res] == [200, 200], [r.text for r in res]
    assert _counts(client, boss, "Перчатки") == (4, 6, 10)


@pytest.mark.parametrize(("name", "first", "second", "after"), [
    # было: 10 на складе, у Ahmed 4
    ("Ведро", ("return", {"user_id": 0, "qty": 4}), ("give", {"user_ids": [1], "qty": 3}),
     (11, 3, 14)),
    ("Нож", ("restock", {"qty": 5}), ("restock", {"qty": 7}), (22, 4, 26)),
    ("Ящик", ("restock", {"qty": 5}), ("write-off", {"qty": 2}), (13, 4, 17)),
    ("Пила", ("write-off", {"qty": 3, "from_user_id": 0}),
     ("write-off", {"qty": 1, "from_user_id": 0}), (10, 0, 10)),
    ("Лопата", ("return", {"all": True}), ("restock", {"qty": 1}), (15, 0, 15)),
])
def test_two_phones_keep_the_counts(client, crew, name, first, second, after):
    boss, ids = crew
    item = _new(client, boss, name, 4, holder_id=ids[0])
    _new(client, boss, name, 10)

    def call(action, body):
        body = dict(body)
        if "user_id" in body:
            body["user_id"] = ids[body["user_id"]]
        if "from_user_id" in body:
            body["from_user_id"] = ids[body["from_user_id"]]
        if "user_ids" in body:
            body["user_ids"] = [ids[n] for n in body["user_ids"]]
        return _post(client, boss, f"/api/inventory/{item}/{action}", body)

    res = _at_once(call(*first), call(*second))
    assert [r.status_code for r in res] == [200, 200], [r.text for r in res]
    assert _counts(client, boss, name) == after


@pytest.mark.parametrize("holder", [False, True])
def test_two_phones_add_the_same_thing(client, crew, holder):
    boss, ids = crew
    name = "Грабли у людей" if holder else "Грабли"
    body = {"name": name, "qty": 2, "holder_id": ids[2] if holder else None}
    res = _at_once(_post(client, boss, "/api/inventory", body),
                   _post(client, boss, "/api/inventory", {**body, "name": name.upper()}))
    assert [r.status_code for r in res] == [200, 200], [r.text for r in res]
    assert sorted(r.json()["merged"] for r in res) == [False, True]
    assert _counts(client, boss, name)[2] == 4


def test_two_phones_rename_to_the_same_name(client, crew):
    boss, _ = crew
    a, b = _new(client, boss, "Тачка", 1), _new(client, boss, "Тележка", 1)
    res = _at_once(*[lambda i=i: client.patch(f"/api/inventory/{i}", headers=init_for(boss),
                                              json={"name": "Тачка садовая"}) for i in (a, b)])
    assert sorted(r.status_code for r in res) == [200, 409], [r.text for r in res]
    assert len(_cards(client, boss, "Тачка садовая")) == 1


def test_delete_while_another_phone_gives(client, crew):
    """Либо успели выдать — и удаление отказано, либо удалили — и выдавать нечего."""
    boss, ids = crew
    item = _new(client, boss, "Секатор новый", 5)
    give, delete = _at_once(
        _post(client, boss, f"/api/inventory/{item}/give", {"user_ids": [ids[1]]}),
        lambda: client.delete(f"/api/inventory/{item}", headers=init_for(boss)))
    assert (give.status_code, delete.status_code) in ((200, 409), (404, 200)), \
        (give.text, delete.text)
    db = SessionLocal()
    held = db.query(InventoryHolding).filter_by(item_id=item).count()
    assert held == (1 if give.status_code == 200 else 0)
    assert (db.get(InventoryItem, item) is None) == (delete.status_code == 200)
    db.close()


# ---------- удаление вещи на руках (находка 44) ----------

def test_delete_held_needs_explicit_confirm(client, crew):
    boss, ids = crew
    item = _new(client, boss, "Бензопила", 2, holder_id=ids[0])
    r = client.delete(f"/api/inventory/{item}", headers=init_for(boss))
    assert r.status_code == 409, r.text
    assert "2 шт." in r.json()["detail"]
    assert _counts(client, boss, "Бензопила") == (0, 2, 2)
    r = client.delete(f"/api/inventory/{item}?confirm_held=true", headers=init_for(boss))
    assert r.status_code == 200, r.text
    assert _cards(client, boss, "Бензопила") == []


def test_delete_after_taking_back(client, crew):
    boss, ids = crew
    item = _new(client, boss, "Топор", 1, holder_id=ids[0])
    assert client.post(f"/api/inventory/{item}/return", headers=init_for(boss),
                       json={"all": True}).status_code == 200
    assert client.delete(f"/api/inventory/{item}",
                         headers=init_for(boss)).status_code == 200


def test_busy_database_is_409_not_500(client, crew, monkeypatch):
    boss, _ = crew
    item = _new(client, boss, "Лейка", 1)
    execute = Session.execute

    def locked(self, statement, *args, **kwargs):
        if isinstance(statement, Update):
            raise OperationalError("UPDATE", {}, Exception("database is locked"))
        return execute(self, statement, *args, **kwargs)

    monkeypatch.setattr(Session, "execute", locked)
    r = client.post(f"/api/inventory/{item}/restock", headers=init_for(boss), json={"qty": 1})
    assert r.status_code == 409, r.text
