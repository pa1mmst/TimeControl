"""«Выплачено» (доска #27): руководитель отмечает, что отдал деньги по закрытому
расчёту; работник это видит."""
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import AuditLog, Payout, PayoutStatus, User
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
TG_ANA = 272001


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    db = SessionLocal()
    ana = User(name="Ana", is_active=True, tg_id=TG_ANA)
    bob = User(name="Bob", is_active=True)
    db.add_all([ana, bob])
    db.commit()

    def pay(user, net, days_ago, status=PayoutStatus.accrued):
        p = Payout(user_id=user.id, period_start=TODAY - timedelta(days=days_ago + 7),
                   period_end=TODAY - timedelta(days=days_ago), gross=Decimal(net),
                   advances_total=Decimal(0), net=Decimal(net), status=status)
        db.add(p)
        db.commit()
        return p.id

    w = {
        "boss": boss, "ana": ana.id, "bob": bob.id,
        "first": pay(ana, "100", 1),
        "second": pay(ana, "20", 1),           # тот же день: поправки
        "old_paid": pay(ana, "50", 20, PayoutStatus.paid),
        "minus": pay(bob, "-30", 1),           # отдавать нечего
    }
    db.close()
    return w


def _unpaid(client, world):
    r = client.get("/api/payroll/owed", headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    return r.json()["unpaid"]


def _mark(client, payout_id, headers):
    return client.patch(f"/api/payroll/payouts/{payout_id}",
                        json={"status": "paid", "actor_id": 0}, headers=headers)


def test_1_unpaid_is_one_sum_per_person_and_day(client, world):
    rows = _unpaid(client, world)
    assert [(u["name"], Decimal(str(u["net"])), u["ids"]) for u in rows] == [
        ("Ana", Decimal(120), [world["first"], world["second"]])]


def test_2_worker_cannot_mark(client, world):
    r = _mark(client, world["first"], {"X-Telegram-Init-Data": make_init_data(TG_ANA)})
    assert r.status_code == 403


def test_3_marking_twice_writes_the_journal_once(client, world):
    for payout_id in (world["first"], world["second"]):
        for _ in range(2):
            r = _mark(client, payout_id, init_for(world["boss"]))
            assert r.status_code == 200, r.text
    db = SessionLocal()
    logs = db.query(AuditLog).filter_by(entity="payouts").all()
    assert sorted(a.entity_id for a in logs) == [world["first"], world["second"]]
    assert {a.actor_id for a in logs} == {world["boss"]["id"]}
    db.close()
    assert _unpaid(client, world) == []


def test_4_worker_sees_paid(client, world):
    r = client.get("/api/me/money", headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)})
    assert r.json()["last_payout"]["status"] == "paid"
