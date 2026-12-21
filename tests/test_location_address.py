"""Адрес и ссылка на карту у поля (доска #27): их вводит руководитель,
работник открывает ссылку одним касанием."""
import pytest

from app.db import SessionLocal
from app.models import AuditLog, Client, Location, User
from tests.conftest import init_for, make_init_data, seed_manager

TG_WORKER = 271001


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    db = SessionLocal()
    cl = Client(name="Antonio")
    db.add_all([cl, User(name="Ana", is_active=True, tg_id=TG_WORKER)])
    db.commit()
    loc = Location(client_id=cl.id, name="Campo 3")
    db.add(loc)
    db.commit()
    w = {"boss": boss, "url": f"/api/clients/{cl.id}/locations/{loc.id}",
         "list": f"/api/clients/{cl.id}/locations", "loc": loc.id}
    db.close()
    return w


def _patch(client, world, body):
    return client.patch(world["url"], json=body, headers=init_for(world["boss"]))


def test_1_address_and_link_are_saved_and_audited(client, world):
    r = _patch(client, world, {"address": " Camino del Río, 12 ",
                               "map_url": "https://maps.app.goo.gl/x1"})
    assert r.status_code == 200, r.text
    assert (r.json()["address"], r.json()["map_url"]) == (
        "Camino del Río, 12", "https://maps.app.goo.gl/x1")
    db = SessionLocal()
    logged = {a.field for a in db.query(AuditLog).filter_by(entity="locations",
                                                             entity_id=world["loc"])}
    db.close()
    assert logged == {"address", "map_url"}


@pytest.mark.parametrize("bad", ["javascript:alert(1)", "maps.app.goo.gl/x1", "data:text/html,x"])
def test_2_only_web_links(client, world, bad):
    assert _patch(client, world, {"map_url": bad}).status_code == 422
    r = client.post(world["list"], json={"name": "X", "map_url": bad},
                    headers=init_for(world["boss"]))
    assert r.status_code == 422


def test_3_blank_clears(client, world):
    r = _patch(client, world, {"address": "  ", "map_url": ""})
    assert r.status_code == 200, r.text
    assert (r.json()["address"], r.json()["map_url"]) == (None, None)


def test_4_worker_cannot_change(client, world):
    r = client.patch(world["url"], json={"address": "x"},
                     headers={"X-Telegram-Init-Data": make_init_data(TG_WORKER)})
    assert r.status_code == 403
