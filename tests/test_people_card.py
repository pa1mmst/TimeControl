"""Карточка человека (доска #19): всё про человека правится в ней.

/api/users/{id}/summary отдаёт язык, телефон и «вошёл ли в бота» — карточка
показывает их без лишнего окна. Ушедшего можно открыть и вернуть в список;
себя убрать нельзя.
"""
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import InventoryHolding, InventoryItem, Lang, User
from tests.conftest import init_for, seed_manager


@pytest.fixture(scope="module")
def people(fresh_db):
    boss = seed_manager()
    db = SessionLocal()
    w = User(name="Ahmed Benali", hourly_rate=Decimal("12.00"), lang=Lang.es,
             phone="+34 600 000 001", is_active=True, tg_id=None)
    db.add(w)
    db.commit()
    db.add(InventoryItem(name="Escalera", stock=1, holdings=[InventoryHolding(user_id=w.id, qty=2)]))
    db.commit()
    worker = {"id": w.id, "name": w.name}
    db.close()
    return boss, worker


def test_summary_has_card_fields(client, people):
    boss, w = people
    s = client.get(f"/api/users/{w['id']}/summary", headers=init_for(boss))
    assert s.status_code == 200, s.text
    s = s.json()
    assert (s["lang"], s["phone"], s["has_telegram"]) == ("es", "+34 600 000 001", False)
    assert [(i["name"], i["qty"]) for i in s["inventory"]] == [("Escalera", 2)]
    me = client.get(f"/api/users/{boss['id']}/summary", headers=init_for(boss)).json()
    assert me["has_telegram"] is True and me["phone"] is None


def test_deactivate_restore_and_list(client, people):
    boss, w = people
    assert client.delete(f"/api/users/{w['id']}", headers=init_for(boss)).status_code == 200
    active = [u["name"] for u in client.get("/api/users", headers=init_for(boss)).json()]
    assert "Ahmed Benali" not in active
    everyone = client.get("/api/users?include_inactive=true", headers=init_for(boss)).json()
    assert [u["is_active"] for u in everyone if u["name"] == "Ahmed Benali"] == [False]
    # карточка ушедшего открывается, его можно вернуть
    s = client.get(f"/api/users/{w['id']}/summary", headers=init_for(boss)).json()
    assert s["is_active"] is False
    r = client.patch(f"/api/users/{w['id']}", json={"is_active": True}, headers=init_for(boss))
    assert r.status_code == 200 and r.json()["is_active"] is True
    # себя убрать нельзя
    r = client.delete(f"/api/users/{boss['id']}", headers=init_for(boss))
    assert r.status_code == 400
