"""«Выплатить» по одному человеку и «Отметить всем» (доска #27, комменты 564 и 599):
выплата — это отданная сумма, можно часть, остаток остаётся долгом."""
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import Advance, AuditLog, Client, Payout, PayoutStatus, Task, User, WorkEntry
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
OLD = TODAY - timedelta(days=10)
TG_ANA = 273001


def D(x) -> Decimal:
    return Decimal(str(x))


@pytest.fixture()
def world(client, fresh_db):
    """Ана: сегодня 10 ч по 10 € и аванс 20 €. Боб: 3 ч по 10 € десять дней назад."""
    db = SessionLocal()
    for model in (AuditLog, Payout, Advance, WorkEntry, Task, Client, User):
        db.query(model).delete()
    db.commit()
    db.close()
    boss = seed_manager()
    db = SessionLocal()
    ana = User(name="Ana", hourly_rate=D(10), is_active=True, tg_id=TG_ANA)
    bob = User(name="Bob", hourly_rate=D(10), is_active=True)
    cl = Client(name="Finca")
    db.add_all([ana, bob, cl])
    db.commit()
    task = Task(title="Poda", client_id=cl.id, created_by=boss["id"])
    db.add(task)
    db.commit()
    w = {"boss": boss, "ana": ana.id, "bob": bob.id, "task": task.id}
    db.close()
    _hours(w, "ana", TODAY, 10)
    _advance(w, "ana", TODAY, 20)
    _hours(w, "bob", OLD, 3)
    return w


def _hours(w, who, day, hours):
    db = SessionLocal()
    db.add(WorkEntry(user_id=w[who], task_id=w["task"], work_date=day, hours=D(hours),
                     rate_snapshot=D(10), entered_by=w["boss"]["id"]))
    db.commit()
    db.close()


def _advance(w, who, day, amount):
    db = SessionLocal()
    db.add(Advance(user_id=w[who], date=day, amount=D(amount), created_by=w["boss"]["id"]))
    db.commit()
    db.close()


def _owed(client, w):
    r = client.get("/api/payroll/owed", headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text
    body = r.json()
    body["by"] = {row["user_id"]: row for row in body["rows"]}
    return body


def _pay(client, w, amounts, expected, headers=None):
    body = {"amounts": {str(w[k]): str(v) for k, v in amounts.items()},
            "expected": {str(w[k]): str(v) for k, v in expected.items()}}
    return client.post("/api/payroll/pay", json=body, headers=headers or init_for(w["boss"]))


def _payouts():
    db = SessionLocal()
    rows = [(p.user_id, p.net, p.status) for p in db.query(Payout).order_by(Payout.id)]
    db.close()
    return rows


def test_part_payment_leaves_the_rest_as_debt(client, world):
    w = world
    r = _pay(client, w, {"ana": 50}, {"ana": 80})
    assert r.status_code == 200, r.text
    [p] = r.json()
    assert (D(p["net"]), p["status"], p["period_end"]) == (50, "paid", TODAY.isoformat())
    o = _owed(client, w)
    assert D(o["by"][w["ana"]]["net"]) == 30
    db = SessionLocal()
    [log] = db.query(AuditLog).filter_by(entity="payouts").all()
    assert (log.field, log.actor_id, D(log.old_value), D(log.new_value)) == (
        "payment", w["boss"]["id"], 80, 50)
    db.close()
    # Остаток платится вторым разом — и долга нет.
    assert _pay(client, w, {"ana": 30}, {"ana": 30}).status_code == 200
    assert D(_owed(client, w)["by"][w["ana"]]["net"]) == 0


def test_paying_one_person_keeps_the_others_hours(client, world):
    """Первая в истории выплата не должна отрезать чужие более ранние часы."""
    w = world
    before = _owed(client, w)["by"][w["bob"]]
    assert _pay(client, w, {"ana": 80}, {"ana": 80}).status_code == 200
    after = _owed(client, w)["by"][w["bob"]]
    assert D(after["net"]) == 30 == D(before["net"])
    # и его открытый период не сдвинулся: это всё ещё его часы, а не «прошлые»
    assert (D(after["hours"]), D(after["carried"])) == (3, 0)


def test_double_press_pays_once(client, world):
    w = world
    assert _pay(client, w, {"ana": 50}, {"ana": 80}).status_code == 200
    again = _pay(client, w, {"ana": 50}, {"ana": 80})
    assert again.status_code == 409, again.text
    assert len(_payouts()) == 1


@pytest.mark.parametrize("amount", ["80.01", "0", "-5"])
def test_only_more_than_zero_and_not_more_than_owed(client, world, amount):
    r = _pay(client, world, {"ana": amount}, {"ana": 80})
    assert r.status_code == 400, r.text
    assert _payouts() == []


def test_advance_bigger_than_pay_cannot_be_paid_and_is_not_lost(client, world):
    w = world
    _advance(w, "bob", OLD, 50)
    assert _pay(client, w, {"bob": 1}, {"bob": -20}).status_code == 400
    _hours(w, "bob", TODAY, 5)
    assert D(_owed(client, w)["by"][w["bob"]]["net"]) == 30


def test_worker_cannot_pay(client, world):
    r = _pay(client, world, {"ana": 80}, {"ana": 80},
             headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)})
    assert r.status_code == 403


def test_everyone_at_once_is_all_or_nothing(client, world):
    w = world
    stale = _pay(client, w, {"ana": 80, "bob": 30}, {"ana": 80, "bob": 20})
    assert stale.status_code == 409, stale.text
    assert _payouts() == []
    r = _pay(client, w, {"ana": 80, "bob": 30}, {"ana": 80, "bob": 30})
    assert r.status_code == 200, r.text
    o = _owed(client, w)
    assert D(o["totals"]["net"]) == 0
    assert o["period_start"] == (TODAY + timedelta(days=1)).isoformat()


def test_hours_recorded_after_payment_are_new_hours(client, world):
    """Заплатили днём, вечером записали сегодняшние часы: это часы, а не «с прошлого»."""
    w = world
    assert _pay(client, w, {"bob": 30}, {"bob": 30}).status_code == 200
    _hours(w, "bob", TODAY, 6)
    row = _owed(client, w)["by"][w["bob"]]
    assert (D(row["hours"]), D(row["net"]), D(row["carried"])) == (6, 60, 0)


def test_second_payment_the_same_day_does_not_reopen_paid_days(client, world):
    w = world
    assert _pay(client, w, {"ana": 50}, {"ana": 80}).status_code == 200
    assert _pay(client, w, {"ana": 30}, {"ana": 30}).status_code == 200
    row = _owed(client, w)["by"][w["ana"]]
    assert (D(row["hours"]), D(row["net"]), D(row["carried"])) == (0, 0, 0)


def test_worker_sees_paid_and_what_is_still_owed(client, world):
    w = world
    assert _pay(client, w, {"ana": 50}, {"ana": 80}).status_code == 200
    r = client.get("/api/me/money", headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)})
    body = r.json()
    assert D(body["to_pay"]) == 30
    last = body["last_payout"]
    assert (last["status"], last["date"], D(last["amount"])) == ("paid", TODAY.isoformat(), 50)


def test_parts_on_different_days_are_not_added_up_for_the_worker(client, world):
    w = world
    db = SessionLocal()
    db.get(User, w["bob"]).tg_id = TG_ANA + 1
    db.commit()
    db.close()
    assert _pay(client, w, {"bob": 10}, {"bob": 30}).status_code == 200
    db = SessionLocal()
    first = db.query(Payout).one()
    first.paid_at = first.paid_at - timedelta(days=1)
    db.commit()
    db.close()
    assert _pay(client, w, {"bob": 20}, {"bob": 20}).status_code == 200
    r = client.get("/api/me/money", headers={"X-Telegram-Init-Data": make_init_data(TG_ANA + 1)})
    last = r.json()["last_payout"]
    assert (last["date"], D(last["amount"])) == (TODAY.isoformat(), 20)


def test_money_handed_over_at_once_is_shown_as_one_sum(client, world):
    """У Аны есть часы за сегодня, у Боба нет: их периоды кончаются в разные дни."""
    w = world
    assert _pay(client, w, {"ana": 80, "bob": 30}, {"ana": 80, "bob": 30}).status_code == 200
    last = _owed(client, w)["last_close"]
    assert (last["date"], D(last["net"])) == (TODAY.isoformat(), 110)


def test_two_payments_the_same_day_are_one_sum_for_the_worker(client, world):
    """Выплата, потом вечерние часы и ещё выплата: работник видит всё, что получил."""
    w = world
    db = SessionLocal()
    db.get(User, w["bob"]).tg_id = TG_ANA + 1
    db.commit()
    db.close()
    assert _pay(client, w, {"bob": 30}, {"bob": 30}).status_code == 200
    _hours(w, "bob", TODAY, 6)
    assert _pay(client, w, {"bob": 60}, {"bob": 60}).status_code == 200
    r = client.get("/api/me/money", headers={"X-Telegram-Init-Data": make_init_data(TG_ANA + 1)})
    last = r.json()["last_payout"]
    assert (last["date"], D(last["amount"])) == (TODAY.isoformat(), 90)


def test_late_hours_after_payment_are_owed(client, world):
    w = world
    assert _pay(client, w, {"bob": 30}, {"bob": 30}).status_code == 200
    _hours(w, "bob", TODAY - timedelta(days=1), 2)
    row = _owed(client, w)["by"][w["bob"]]
    assert D(row["net"]) == 20


def test_payment_does_not_hide_an_old_unpaid_close(client, world):
    w = world
    db = SessionLocal()
    db.add(Payout(user_id=w["bob"], period_start=OLD, period_end=OLD, gross=D(30),
                  advances_total=D(0), net=D(30), status=PayoutStatus.accrued))
    db.commit()
    db.close()
    assert _pay(client, w, {"ana": 80}, {"ana": 80}).status_code == 200
    assert [(u["name"], D(u["net"])) for u in _owed(client, w)["unpaid"]] == [("Bob", 30)]


def test_hours_backdated_before_the_first_payment_are_owed(client, world):
    """Первая запись в payouts — выплата, а не расчёт: старых «уже посчитанных»
    дней нет, и часы любым прошлым числом не пропадают."""
    w = world
    assert _pay(client, w, {"bob": 30}, {"bob": 30}).status_code == 200
    _hours(w, "ana", OLD - timedelta(days=1), 2)
    _hours(w, "bob", OLD - timedelta(days=1), 4)
    o = _owed(client, w)
    assert D(o["by"][w["ana"]]["net"]) == 100  # 120 часами − 20 аванса
    assert D(o["by"][w["bob"]]["net"]) == 40
    # Общий расчёт после выплаты ничего не отрезает и не уводит в минус.
    r = client.post("/api/payroll/close", json={
        "period_end": TODAY.isoformat(), "expected": {str(w["ana"]): "100", str(w["bob"]): "40"},
    }, headers=init_for(w["boss"]))
    assert r.status_code in (200, 201), r.text
    assert all(D(row["net"]) == 0 for row in _owed(client, w)["by"].values())
