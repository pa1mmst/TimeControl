"""Защита «Закрыть расчёт» (доска #11, шаг 2, ревью): явный period_start прежнего
экрана, устаревший итог, два расчёта в один день, ставка 0, неактивный человек."""
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import Payout, User
from app.tz import today_local
from tests.conftest import init_for, seed_manager
from tests.test_payroll_ledger import D, add_advance, add_entry

TODAY = today_local()
OLD = TODAY - timedelta(days=40)
RECENT = TODAY - timedelta(days=3)


@pytest.fixture(scope="module")
def w(fresh_db, client):
    from app.models import Client, Task
    boss = seed_manager()
    db = SessionLocal()
    c = User(name="Даша", hourly_rate=Decimal("10.00"), is_active=True)
    zero = User(name="Егор", hourly_rate=Decimal("0.00"), is_active=True)
    gone = User(name="Жора", hourly_rate=Decimal("10.00"), is_active=False)
    db.add_all([c, zero, gone])
    db.commit()
    c.tg_id = 100000 + c.id
    cl = Client(name="Ферма")
    db.add(cl)
    db.commit()
    t1 = Task(title="Сбор", client_id=cl.id, created_by=boss["id"])
    t2 = Task(title="Полив", client_id=cl.id, created_by=boss["id"])
    db.add_all([t1, t2])
    db.commit()
    out = {"boss": boss, "c": {"id": c.id}, "zero": zero.id, "gone": gone.id,
           "t1": t1.id, "t2": t2.id}
    db.close()
    return out


def boss_h(w):
    return init_for(w["boss"])


def owed(client, w):
    body = client.get("/api/payroll/owed", headers=boss_h(w)).json()
    body["by"] = {r["user_id"]: r for r in body["rows"]}
    return body


def test_first_close_with_explicit_start_and_older_hours_is_rejected(client, w):
    """Прежний экран слал period_start = 1-е число месяца. Если раньше есть открытое,
    расчёт забрал бы невидимые руководителю суммы и сдвинул «нижнюю границу» счёта."""
    add_entry(w["c"]["id"], w["t1"], OLD, 10, 10, w["boss"]["id"])
    add_entry(w["c"]["id"], w["t1"], RECENT, 10, 10, w["boss"]["id"])
    r = client.post("/api/payroll/close", json={
        "period_start": (TODAY - timedelta(days=10)).isoformat(),
        "period_end": TODAY.isoformat()}, headers=boss_h(w))
    assert r.status_code == 409
    assert "Обновите «Деньги»" in r.json()["detail"]
    db = SessionLocal()
    assert db.query(Payout).count() == 0
    db.close()


def expected_of(o):
    """То, что экран отправляет при закрытии: кому сколько он показал."""
    return {str(r["user_id"]): r["net"] for r in o["rows"] if r["open"]}


def payout_count():
    db = SessionLocal()
    n = db.query(Payout).count()
    db.close()
    return n


def test_stale_expected_is_rejected(client, w):
    seen = expected_of(owed(client, w))
    assert {k: D(v) for k, v in seen.items()} == {str(w["c"]["id"]): 200}
    # пока экран открыт, пришла офлайн-очередь
    add_entry(w["c"]["id"], w["t2"], TODAY, 2, 10, w["boss"]["id"])
    r = client.post("/api/payroll/close", json={
        "period_end": TODAY.isoformat(), "expected": seen}, headers=boss_h(w))
    assert r.status_code == 409, r.text
    assert payout_count() == 0


def test_same_total_but_different_people_is_rejected(client, w):
    """Итог тот же, но поменялось, кому сколько (часы одному, аванс другому) — 409."""
    seen = expected_of(owed(client, w))
    fake = {str(w["c"]["id"]): str(D(seen[str(w["c"]["id"])]) - 20), str(w["gone"]): "20.00"}
    r = client.post("/api/payroll/close", json={
        "period_end": TODAY.isoformat(), "expected": fake}, headers=boss_h(w))
    assert r.status_code == 409, r.text
    assert payout_count() == 0


def test_huge_or_bad_expected_is_a_validation_error(client, w):
    r = client.post("/api/payroll/close", json={
        "period_end": TODAY.isoformat(), "expected": {"1": "1e30"}}, headers=boss_h(w))
    assert r.status_code == 422
    r = client.post("/api/payroll/close", json={
        "period_start": "0001-01-01", "period_end": TODAY.isoformat(), "expected": {}},
        headers=boss_h(w))
    assert r.status_code == 409, r.text
    assert payout_count() == 0


def test_close_with_current_amounts_settles_from_first_entry(client, w):
    add_entry(w["zero"], w["t1"], RECENT, 8, 0, w["boss"]["id"])
    o = owed(client, w)
    assert o["by"][w["zero"]]["open"] is True  # часы при ставке 0 тоже закрываются
    r = client.post("/api/payroll/close", json={
        "period_end": TODAY.isoformat(), "expected": expected_of(o)},
        headers=boss_h(w))
    assert r.status_code == 200, r.text
    by = {p["user_id"]: p for p in r.json()}
    assert D(by[w["c"]["id"]]["net"]) == 220
    assert by[w["c"]["id"]]["period_start"] == OLD.isoformat()
    assert D(by[w["zero"]]["net"]) == 0
    assert D(owed(client, w)["totals"]["net"]) == 0


def test_second_close_same_day_and_worker_last_payout(client, w):
    add_entry(w["c"]["id"], w["t2"], RECENT, 1, 10, w["boss"]["id"])
    r = client.post("/api/payroll/close", json={"period_end": TODAY.isoformat()},
                    headers=boss_h(w))
    assert r.status_code == 200, r.text
    assert [(p["user_id"], D(p["net"])) for p in r.json()] == [(w["c"]["id"], 10)]
    o = owed(client, w)
    assert o["last_close"]["date"] == TODAY.isoformat() and D(o["last_close"]["net"]) == 230
    m = client.get("/api/me/money", headers=init_for(w["c"])).json()
    assert D(m["last_payout"]["amount"]) == 230, m["last_payout"]


def test_closing_again_from_a_stale_screen_is_409(client, w):
    """Второй телефон с тем же старым экраном: закрывать уже нечего — 409, экран обновится."""
    r = client.post("/api/payroll/close", json={
        "period_end": TODAY.isoformat(), "expected": {str(w["c"]["id"]): "10.00"}},
        headers=boss_h(w))
    assert r.status_code == 409, r.text


def test_worker_last_payout_is_paid_only_when_all_same_day_are_paid(client, w):
    db = SessionLocal()
    ids = [p.id for p in db.query(Payout).filter(
        Payout.user_id == w["c"]["id"], Payout.period_end == TODAY).order_by(Payout.id)]
    db.close()
    assert len(ids) == 2
    r = client.patch(f"/api/payroll/payouts/{ids[0]}", json={"status": "paid", "actor_id": w["boss"]["id"]},
                     headers=boss_h(w))
    assert r.status_code == 200
    m = client.get("/api/me/money", headers=init_for(w["c"])).json()
    assert m["last_payout"]["status"] == "accrued"
    client.patch(f"/api/payroll/payouts/{ids[1]}", json={"status": "paid", "actor_id": w["boss"]["id"]},
                     headers=boss_h(w))
    m = client.get("/api/me/money", headers=init_for(w["c"])).json()
    assert m["last_payout"]["status"] == "paid"


def test_inactive_person_with_balance_is_listed_and_closed(client, w):
    assert w["gone"] not in owed(client, w)["by"]
    add_advance(w["gone"], TODAY, 5, w["boss"]["id"])
    o = owed(client, w)
    assert D(o["by"][w["gone"]]["net"]) == -5 and o["by"][w["gone"]]["is_active"] is False
    r = client.post("/api/payroll/close", json={"period_end": TODAY.isoformat(),
                    "expected": expected_of(o)}, headers=boss_h(w))
    assert r.status_code == 200 and [p["user_id"] for p in r.json()] == [w["gone"]]
    assert w["gone"] not in owed(client, w)["by"]
