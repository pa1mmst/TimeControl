"""«Должны сейчас» как счёт (доска #11, разбор п. 9, ответ владельца «а»).

Часы и авансы, записанные или исправленные задним числом внутри уже закрытого
расчёта, попадают в следующий расчёт. Повторно закрыть нечего — 400.
"""
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import Advance, Client, Payout, Task, User, WorkEntry
from app.tz import today_local
from tests.conftest import init_for, seed_manager

TODAY = today_local()
DAY1 = TODAY - timedelta(days=20)
DAY2 = TODAY - timedelta(days=19)
DAY3 = TODAY - timedelta(days=5)
DAY0 = DAY1 - timedelta(days=10)  # раньше самого первого расчёта


def D(x) -> Decimal:
    return Decimal(str(x))


@pytest.fixture(scope="module")
def world(fresh_db, client):
    boss = seed_manager()
    db = SessionLocal()
    a = User(name="Анна", hourly_rate=Decimal("10.00"), is_active=True, tg_id=None)
    b = User(name="Борис", hourly_rate=Decimal("20.00"), is_active=True, tg_id=None)
    idle = User(name="Вера", hourly_rate=Decimal("15.00"), is_active=True, tg_id=None)
    gone = User(name="Гена", hourly_rate=Decimal("15.00"), is_active=False, tg_id=None)
    db.add_all([a, b, idle, gone])
    db.commit()
    a.tg_id = 100000 + a.id
    cl = Client(name="Ферма")
    db.add(cl)
    db.commit()
    t1 = Task(title="Сбор", client_id=cl.id, created_by=boss["id"])
    t2 = Task(title="Полив", client_id=cl.id, created_by=boss["id"])
    db.add_all([t1, t2])
    db.commit()
    w = {"boss": boss, "a": {"id": a.id}, "b": {"id": b.id}, "idle": idle.id,
         "gone": gone.id, "t1": t1.id, "t2": t2.id}
    db.close()
    return w


def add_entry(user_id, task_id, day, hours, rate, entered_by):
    db = SessionLocal()
    e = WorkEntry(user_id=user_id, task_id=task_id, work_date=day,
                  hours=D(hours), rate_snapshot=D(rate), entered_by=entered_by)
    db.add(e)
    db.commit()
    eid = e.id
    db.close()
    return eid


def add_advance(user_id, day, amount, by):
    db = SessionLocal()
    db.add(Advance(user_id=user_id, date=day, amount=D(amount), created_by=by))
    db.commit()
    db.close()


def owed(client, w):
    r = client.get("/api/payroll/owed", headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text
    body = r.json()
    body["by"] = {row["user_id"]: row for row in body["rows"]}
    return body


def close(client, w, end, start=None):
    payload = {"period_end": end.isoformat()}
    if start:
        payload["period_start"] = start.isoformat()
    return client.post("/api/payroll/close", json=payload, headers=init_for(w["boss"]))


def test_owed_before_any_payroll(client, world):
    w = world
    boss_id = w["boss"]["id"]
    w["e_b1"] = add_entry(w["b"]["id"], w["t1"], DAY1, 5, 20, boss_id)
    add_entry(w["a"]["id"], w["t1"], DAY1, 8, 10, boss_id)
    add_advance(w["a"]["id"], DAY1, 30, boss_id)
    o = owed(client, w)
    assert o["period_start"] is None and o["last_close"] is None
    a, b = o["by"][w["a"]["id"]], o["by"][w["b"]["id"]]
    assert (D(a["hours"]), D(a["gross"]), D(a["advances_total"]), D(a["net"])) == (8, 80, 30, 50)
    assert D(b["net"]) == 100 and D(b["carried"]) == 0
    assert D(o["totals"]["net"]) == 150
    # активный без часов — в списке с нулём (аванс выдать можно), неактивный без долга — нет
    assert D(o["by"][w["idle"]]["net"]) == 0 and o["by"][w["idle"]]["open"] is False
    assert w["gone"] not in o["by"]


def test_close_settles_everything_and_shows_zero(client, world):
    w = world
    r = close(client, w, DAY2)
    assert r.status_code == 200, r.text
    net = {p["user_id"]: D(p["net"]) for p in r.json()}
    assert net == {w["a"]["id"]: 50, w["b"]["id"]: 100}
    o = owed(client, w)
    assert D(o["totals"]["net"]) == 0
    assert o["last_close"] == {"date": DAY2.isoformat(), "count": 2, "net": "150.00"}
    assert o["period_start"] == (DAY2 + timedelta(days=1)).isoformat()


def test_second_close_with_nothing_new_is_rejected(client, world):
    r = close(client, world, DAY2)
    assert r.status_code == 400
    assert r.json()["detail"] == "Закрывать нечего: всё уже рассчитано"


def test_late_hours_edit_and_advance_go_to_next_payroll(client, world):
    w = world
    boss_id = w["boss"]["id"]
    # часы задним числом внутри закрытого расчёта (офлайн-очередь, забыли записать)
    add_entry(w["a"]["id"], w["t2"], DAY1, 4, 10, boss_id)
    # правка часов внутри закрытого расчёта: 5 → 6
    r = client.patch(f"/work-entries/{w['e_b1']}", json={"hours": "6", "reason": "забыли час"},
                     headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text
    # аванс прошлой датой
    add_advance(w["b"]["id"], DAY1, 10, boss_id)
    o = owed(client, w)
    a, b = o["by"][w["a"]["id"]], o["by"][w["b"]["id"]]
    assert D(a["net"]) == 40 and D(a["carried"]) == 40 and D(a["hours"]) == 0
    assert D(b["gross"]) == 20 and D(b["advances_total"]) == 10
    assert D(b["net"]) == 10 and D(b["carried"]) == 10
    # работник видит то же самое
    m = client.get("/api/me/money", headers=init_for(w["a"])).json()
    assert D(m["to_pay"]) == 40 and D(m["carried"]) == 40
    s = client.get(f"/api/users/{w['b']['id']}/summary", headers=init_for(w["boss"])).json()
    assert D(s["to_pay_period"]) == 10 and D(s["carried"]) == 10


def test_entries_before_first_payroll_stay_out(client, world):
    w = world
    add_entry(w["a"]["id"], w["t1"], DAY0, 8, 10, w["boss"]["id"])
    o = owed(client, w)
    assert D(o["by"][w["a"]["id"]]["net"]) == 40


def test_next_close_includes_corrections_and_open_period(client, world):
    w = world
    add_entry(w["a"]["id"], w["t1"], DAY3, 2, 10, w["boss"]["id"])
    o = owed(client, w)
    a = o["by"][w["a"]["id"]]
    assert D(a["hours"]) == 2 and D(a["net"]) == 60 and D(a["carried"]) == 40
    r = close(client, w, DAY3)
    assert r.status_code == 200, r.text
    net = {p["user_id"]: D(p["net"]) for p in r.json()}
    assert net == {w["a"]["id"]: 60, w["b"]["id"]: 10}
    assert all(p["period_start"] == (DAY2 + timedelta(days=1)).isoformat() for p in r.json())
    o = owed(client, w)
    assert D(o["totals"]["net"]) == 0
    assert o["last_close"]["net"] == "70.00"
    # сумма всех расчётов = все часы × ставка − все авансы (без записи до первого расчёта)
    db = SessionLocal()
    total = sum(D(p.net) for p in db.query(Payout).all())
    db.close()
    assert total == 80 + 40 + 20 - 30 + 120 - 10


def test_close_before_last_payroll_is_rejected(client, world):
    r = close(client, world, DAY2)
    assert r.status_code == 400
    assert "Анна" in r.json()["detail"]


def test_explicit_overlapping_period_is_rejected(client, world):
    w = world
    add_entry(w["b"]["id"], w["t2"], TODAY, 1, 20, w["boss"]["id"])
    r = close(client, w, TODAY, start=DAY3)
    assert r.status_code == 400 and "Борис" in r.json()["detail"]


def test_future_end_is_clamped_to_today(client, world):
    w = world
    r = close(client, w, TODAY + timedelta(days=30))
    assert r.status_code == 200, r.text
    assert [p["period_end"] for p in r.json()] == [TODAY.isoformat()]
    assert D(r.json()[0]["net"]) == 20


def test_owed_is_manager_only(client, world):
    r = client.get("/api/payroll/owed", headers=init_for(world["a"]))
    assert r.status_code == 403

