"""Инвентарь с количеством (доска #19, решение владельца 18.12.2026).

Закупают партией (20 секаторов) и выдают сразу бригаде: склад, у кого сколько, всего;
выдать нескольким по N, передать часть, вернуть часть / всё / от всех, докупить,
списать. Миграция c7d2e4a9b1f3 превращает «одна строка — одна штука» в количества
и обратно.
"""
import os
import sqlite3
import subprocess
import sys
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import AuditLog, InventoryHolding, User
from tests.conftest import init_for, seed_manager

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(scope="module")
def crew(fresh_db):
    boss = seed_manager()
    db = SessionLocal()
    people = [User(name=n, hourly_rate=Decimal("11.00"), is_active=True)
              for n in ("Ahmed", "Fatima", "Juan", "Taras")]
    gone = User(name="Gone", hourly_rate=Decimal("10.00"), is_active=False)
    db.add_all(people + [gone])
    db.commit()
    ids = {u.name: u.id for u in people + [gone]}
    db.close()
    return boss, ids


def _h(boss):
    return init_for(boss)


def _holders(item):
    return {h["name"]: h["qty"] for h in item["holders"]}


def test_add_batch_and_merge_same_name(client, crew):
    boss, _ = crew
    r = client.post("/api/inventory", json={"name": "  Секатор  ", "qty": 20}, headers=_h(boss))
    assert r.status_code == 200, r.text
    item = r.json()
    assert (item["name"], item["stock"], item["total"], item["merged"]) == ("Секатор", 20, 20, False)
    # то же имя другим регистром — не дубль, а «докупили»
    r = client.post("/api/inventory", json={"name": "секатор", "qty": 5}, headers=_h(boss))
    assert r.json()["id"] == item["id"] and r.json()["stock"] == 25 and r.json()["merged"] is True
    names = [i["name"] for i in client.get("/api/inventory", headers=_h(boss)).json()]
    assert names.count("Секатор") == 1
    # пустое имя и 0 штук — нельзя
    assert client.post("/api/inventory", json={"name": "   ", "qty": 1},
                       headers=_h(boss)).status_code == 400
    assert client.post("/api/inventory", json={"name": "X", "qty": 0},
                       headers=_h(boss)).status_code == 422


def _item(client, boss, name):
    return next(i for i in client.get("/api/inventory", headers=_h(boss)).json()
                if i["name"] == name)


def test_give_to_several_each(client, crew):
    boss, ids = crew
    it = _item(client, boss, "Секатор")
    r = client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                    json={"user_ids": [ids["Ahmed"], ids["Fatima"], ids["Juan"], ids["Ahmed"]],
                          "qty": 2})
    assert r.status_code == 200, r.text
    it = r.json()
    assert it["stock"] == 19 and it["given"] == 6 and it["total"] == 25
    assert _holders(it) == {"Ahmed": 2, "Fatima": 2, "Juan": 2}
    # ещё по 1 тому же человеку — складывается
    it = client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                     json={"user_ids": [ids["Ahmed"]]}).json()
    assert _holders(it)["Ahmed"] == 3 and it["stock"] == 18
    # на журнал — одна запись на одно действие
    db = SessionLocal()
    gives = db.query(AuditLog).filter(AuditLog.entity == "inventory",
                                      AuditLog.entity_id == it["id"],
                                      AuditLog.field == "give").all()
    db.close()
    assert len(gives) == 2 and "Fatima ×2" in gives[0].new_value


def test_give_not_enough_is_all_or_nothing(client, crew):
    boss, ids = crew
    it = _item(client, boss, "Секатор")
    r = client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                    json={"user_ids": [ids["Taras"], ids["Juan"]], "qty": 10})
    assert r.status_code == 400
    assert "18" in r.json()["detail"] and "20" in r.json()["detail"]
    assert _item(client, boss, "Секатор") == it
    # ушедшему и никому — нельзя
    assert client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                       json={"user_ids": [ids["Gone"]]}).status_code == 404
    assert client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                       json={"user_ids": []}).status_code == 422
    assert _item(client, boss, "Секатор") == it


def test_pass_part_from_person(client, crew):
    boss, ids = crew
    it = _item(client, boss, "Секатор")
    r = client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                    json={"user_ids": [ids["Taras"]], "qty": 2, "from_user_id": ids["Ahmed"]})
    assert r.status_code == 200, r.text
    it = r.json()
    assert _holders(it) == {"Ahmed": 1, "Fatima": 2, "Juan": 2, "Taras": 2}
    assert it["stock"] == 18  # склад не тронут
    # больше, чем у человека, — нельзя; самому себе — нельзя
    r = client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                    json={"user_ids": [ids["Juan"]], "qty": 5, "from_user_id": ids["Ahmed"]})
    assert r.status_code == 400 and "Ahmed" in r.json()["detail"]
    assert client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                       json={"user_ids": [ids["Ahmed"]],
                             "from_user_id": ids["Ahmed"]}).status_code == 400
    # отдал последнюю штуку — строки у него больше нет
    it = client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                     json={"user_ids": [ids["Juan"]], "from_user_id": ids["Ahmed"]}).json()
    assert "Ahmed" not in _holders(it)
    db = SessionLocal()
    assert not db.query(InventoryHolding).filter(InventoryHolding.user_id == ids["Ahmed"]).count()
    db.close()


def test_return_part_all_and_everyone(client, crew):
    boss, ids = crew
    it = _item(client, boss, "Секатор")  # Fatima 2, Juan 3, Taras 2, склад 18
    it = client.post(f"/api/inventory/{it['id']}/return", headers=_h(boss),
                     json={"user_id": ids["Juan"], "qty": 1}).json()
    assert _holders(it)["Juan"] == 2 and it["stock"] == 19
    it = client.post(f"/api/inventory/{it['id']}/return", headers=_h(boss),
                     json={"user_id": ids["Taras"]}).json()
    assert "Taras" not in _holders(it) and it["stock"] == 21
    r = client.post(f"/api/inventory/{it['id']}/return", headers=_h(boss),
                    json={"user_id": ids["Taras"]})
    assert r.status_code == 400
    r = client.post(f"/api/inventory/{it['id']}/return", headers=_h(boss),
                    json={"user_id": ids["Fatima"], "qty": 9})
    assert r.status_code == 400
    # пустой запрос — не «у всех»; «Забрать у всех» — только явно
    assert client.post(f"/api/inventory/{it['id']}/return", headers=_h(boss),
                       json={}).status_code == 400
    assert client.post(f"/api/inventory/{it['id']}/return", headers=_h(boss),
                       json={"all": True, "user_id": ids["Juan"]}).status_code == 400
    it = client.post(f"/api/inventory/{it['id']}/return", headers=_h(boss),
                     json={"all": True}).json()
    assert it["holders"] == [] and it["stock"] == 25 == it["total"]


def test_restock_write_off_rename_delete(client, crew):
    boss, ids = crew
    it = _item(client, boss, "Секатор")
    it = client.post(f"/api/inventory/{it['id']}/restock", headers=_h(boss),
                     json={"qty": 5}).json()
    assert it["stock"] == 30
    it = client.post(f"/api/inventory/{it['id']}/give", headers=_h(boss),
                     json={"user_ids": [ids["Juan"]], "qty": 3}).json()
    it = client.post(f"/api/inventory/{it['id']}/write-off", headers=_h(boss),
                     json={"qty": 1, "from_user_id": ids["Juan"]}).json()
    assert _holders(it) == {"Juan": 2} and it["total"] == 29
    it = client.post(f"/api/inventory/{it['id']}/write-off", headers=_h(boss),
                     json={"qty": 27}).json()
    assert it["stock"] == 0 and it["total"] == 2
    assert client.post(f"/api/inventory/{it['id']}/write-off", headers=_h(boss),
                       json={"qty": 1}).status_code == 400
    r = client.patch(f"/api/inventory/{it['id']}", headers=_h(boss),
                     json={"name": "Секатор Felco", "notes": "красные ручки"})
    assert r.json()["name"] == "Секатор Felco" and r.json()["notes"] == "красные ручки"
    # переименовать в уже существующее имя — нельзя (иначе «докупили» попадёт не туда)
    other = client.post("/api/inventory", json={"name": "Ведро"}, headers=_h(boss)).json()
    r = client.patch(f"/api/inventory/{other['id']}", headers=_h(boss), json={"name": "секатор felco"})
    assert r.status_code == 409
    client.delete(f"/api/inventory/{other['id']}", headers=_h(boss))
    # что у человека на руках — карточка и «Мой инвентарь» видят количество
    s = client.get(f"/api/users/{ids['Juan']}/summary", headers=_h(boss)).json()
    assert s["inventory"] == [{"id": it["id"], "name": "Секатор Felco", "qty": 2}]
    assert client.delete(f"/api/inventory/{it['id']}?confirm_held=true",
                         headers=_h(boss)).status_code == 200
    db = SessionLocal()
    assert not db.query(InventoryHolding).count()
    db.close()
    assert client.post(f"/api/inventory/{it['id']}/restock", headers=_h(boss),
                       json={"qty": 1}).status_code == 404


def test_add_straight_to_person(client, crew):
    boss, ids = crew
    r = client.post("/api/inventory", headers=_h(boss),
                    json={"name": "Лестница", "qty": 2, "holder_id": ids["Taras"]})
    assert r.status_code == 200 and _holders(r.json()) == {"Taras": 2} and r.json()["stock"] == 0
    s = client.get(f"/api/users/{ids['Taras']}/summary", headers=_h(boss)).json()
    assert [(i["name"], i["qty"]) for i in s["inventory"]] == [("Лестница", 2)]


def test_worker_cannot_touch_inventory(client, crew):
    _, ids = crew
    db = SessionLocal()
    db.get(User, ids["Juan"]).tg_id = 100000 + ids["Juan"]  # как init_for
    db.commit()
    db.close()
    r = client.post("/api/inventory/1/give", json={"user_ids": [ids["Juan"]]},
                    headers=init_for({"id": ids["Juan"]}))
    assert r.status_code == 403


# ---------- миграция c7d2e4a9b1f3 ----------

def _alembic(db_path, *args):
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{db_path}", "DB_PATH": str(db_path)}
    r = subprocess.run([sys.executable, "-m", "alembic", *args], cwd=ROOT,
                       capture_output=True, text=True, env=env, check=False)
    assert r.returncode == 0, f"alembic {args}:\n{r.stdout}\n{r.stderr}"


def test_migration_merges_pieces_and_back(tmp_path):
    db = tmp_path / "inv.db"
    _alembic(db, "upgrade", "b3c1d7e9f016")
    con = sqlite3.connect(db)
    con.executemany("INSERT INTO users (id, name, lang, hourly_rate, is_manager, is_active) "
                    "VALUES (?, ?, 'ru', 10, 0, 1)", [(1, "Ahmed"), (2, "Taras")])
    con.executemany("INSERT INTO inventory_items (id, name, holder_id, notes) VALUES (?, ?, ?, ?)", [
        (1, "Секатор", 1, None),
        (2, "Лестница", None, "3 м"),
        (3, "секатор ", 1, "Felco"),
        (4, " Секатор", 2, ""),
        (5, "Секатор", None, "Felco"),
        (6, "Секатор", None, None),
        (7, "Лестница", 2, "5 м"),     # другая заметка — отдельный предмет, не сливаем
        (8, "Секатор", 99, None),      # человека нет в базе — на склад
        (9, "  ", None, None),         # пустое имя
    ])
    con.commit()
    con.close()

    _alembic(db, "upgrade", "head")
    con = sqlite3.connect(db)
    items = con.execute("SELECT id, name, notes, stock FROM inventory_items ORDER BY id").fetchall()
    assert items == [(1, "Секатор", None, 2), (2, "Лестница", "3 м", 1), (3, "секатор", "Felco", 1),
                     (7, "Лестница", "5 м", 0), (9, "(без названия)", None, 1)]
    hold = con.execute("SELECT item_id, user_id, qty FROM inventory_holdings "
                       "ORDER BY item_id, user_id").fetchall()
    assert hold == [(1, 1, 1), (1, 2, 1), (3, 1, 1), (7, 2, 1)]
    cols = [r[1] for r in con.execute("PRAGMA table_info(inventory_items)")]
    assert "holder_id" not in cols and "stock" in cols
    # база держит правила: штук не меньше нуля, у человека — больше нуля, без дублей
    for bad in ("UPDATE inventory_items SET stock = -1 WHERE id = 1",
                "INSERT INTO inventory_holdings (item_id, user_id, qty) VALUES (2, 1, 0)",
                "INSERT INTO inventory_holdings (item_id, user_id, qty) VALUES (1, 1, 1)"):
        with pytest.raises(sqlite3.IntegrityError):
            con.execute(bad)
    # предмет, у которого не осталось ни одной штуки
    con.execute("INSERT INTO inventory_items (id, name, stock) VALUES (20, 'Пусто', 0)")
    con.commit()
    con.close()

    _alembic(db, "downgrade", "b3c1d7e9f016")
    con = sqlite3.connect(db)
    rows = con.execute("SELECT name, holder_id, notes FROM inventory_items").fetchall()
    con.close()
    key = lambda r: (r[0], r[1] or 0, r[2] or "")
    assert sorted(rows, key=key) == sorted([
        ("Секатор", None, None), ("Секатор", None, None), ("Секатор", 1, None), ("Секатор", 2, None),
        ("секатор", None, "Felco"), ("секатор", 1, "Felco"),
        ("Лестница", None, "3 м"), ("Лестница", 2, "5 м"),
        ("(без названия)", None, None),
    ], key=key)
