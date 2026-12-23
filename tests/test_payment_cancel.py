"""Отмена выплат и авансов, список «что отдали», отчёт по выплатам (доска #43).

Отменённая запись не удаляется: остаётся в списке с тем, кто и когда отменил,
и не участвует ни в одной сумме.
"""
import threading
from datetime import datetime, timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    Advance,
    AuditLog,
    Client,
    Payout,
    PayoutStatus,
    Task,
    User,
    WorkEntry,
)
from app.services import payroll as svc
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
OLD = TODAY - timedelta(days=10)
TG_ANA = 275001


def D(x) -> Decimal:
    return Decimal(str(x))


@pytest.fixture()
def world(client, fresh_db):
    """Ана: ставка 10 €, записей пока нет."""
    db = SessionLocal()
    for model in (AuditLog, Payout, Advance, WorkEntry, Task, Client, User):
        db.query(model).delete()
    db.commit()
    db.close()
    boss = seed_manager()
    db = SessionLocal()
    ana = User(name="Ana", hourly_rate=D(10), is_active=True, tg_id=TG_ANA)
    cl = Client(name="Finca")
    db.add_all([ana, cl])
    db.commit()
    task = Task(title="Poda", client_id=cl.id, created_by=boss["id"])
    db.add(task)
    db.commit()
    w = {"boss": boss, "ana": ana.id, "task": task.id}
    db.close()
    return w


def hours(w, day, h):
    db = SessionLocal()
    db.add(WorkEntry(user_id=w["ana"], task_id=w["task"], work_date=day, hours=D(h),
                     rate_snapshot=D(10), entered_by=w["boss"]["id"]))
    db.commit()
    db.close()


def advance(client, w, amount, day=TODAY, **extra):
    r = client.post("/api/payroll/advances", headers=init_for(w["boss"]), json={
        "user_id": w["ana"], "amount": str(amount), "date": day.isoformat(),
        "created_by": w["boss"]["id"], **extra})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def owed(client, w):
    r = client.get("/api/payroll/owed", headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text
    return D(next((row["net"] for row in r.json()["rows"] if row["user_id"] == w["ana"]), 0))


def money_screen(client, w):
    """Строка Аны на экране «Деньги»: то, что видит руководитель."""
    r = client.get("/api/payroll/weeks", headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text
    return next(row for row in r.json()["rows"] if row["user_id"] == w["ana"])


def check_sums(client, w, expected):
    """Долг одинаков по счёту, на экране «Деньги» и в разбивке по неделям."""
    assert owed(client, w) == D(expected)
    row = money_screen(client, w)
    assert D(row["owed_now"]) == D(expected)
    assert D(row["to_pay"]) == max(D(expected), D(0))


def pay(client, w, amount):
    total = owed(client, w)
    r = client.post("/api/payroll/pay", headers=init_for(w["boss"]), json={
        "amounts": {str(w["ana"]): str(amount)}, "expected": {str(w["ana"]): str(total)}})
    assert r.status_code == 200, r.text
    return r.json()[0]["id"]


def cancel(client, w, kind, record_id, headers=None):
    return client.post(f"/api/payroll/{kind}/{record_id}/cancel",
                       headers=headers or init_for(w["boss"]))


def history(client, w, **params):
    r = client.get("/api/payroll/history", headers=init_for(w["boss"]), params=params)
    assert r.status_code == 200, r.text
    return r.json()


def audit(entity, field):
    db = SessionLocal()
    rows = [(a.entity_id, a.old_value, a.new_value, a.actor_id) for a in db.query(AuditLog)
            .filter(AuditLog.entity == entity, AuditLog.field == field).order_by(AuditLog.id)]
    db.close()
    return rows


# ---------- отмена выплаты ----------

def test_cancel_full_payment_returns_debt(client, world):
    hours(world, TODAY, 8)
    pid = pay(client, world, 80)
    check_sums(client, world, 0)

    r = cancel(client, world, "payouts", pid)

    assert r.status_code == 200, r.text
    assert r.json()["cancelled_at"]
    check_sums(client, world, 80)
    # запись осталась: в списке, отменённая, с тем, кто и когда
    item = history(client, world)["items"][0]
    assert (item["kind"], D(item["amount"]), item["name"]) == ("payout", 80, "Ana")
    assert item["cancelled_at"] and item["cancelled_by"] == world["boss"]["name"]
    assert audit("payouts", "cancelled") == [(pid, "80.00", None, world["boss"]["id"])]
    # долг снова виден и выплатить его можно
    pay(client, world, 80)
    check_sums(client, world, 0)


def test_cancel_partial_payment_and_it_is_visible(client, world):
    hours(world, TODAY, 8)
    pid = pay(client, world, 50)
    check_sums(client, world, 30)

    item = history(client, world)["items"][0]
    assert (D(item["amount"]), item["date"], item["cancelled_at"]) == (50, TODAY.isoformat(), None)
    mine = client.get("/api/me/money", headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)}).json()
    assert [(p["kind"], D(p["amount"])) for p in mine["payments"]] == [("payout", 50)]

    assert cancel(client, world, "payouts", pid).status_code == 200
    check_sums(client, world, 80)
    mine = client.get("/api/me/money", headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)}).json()
    assert mine["payments"][0]["cancelled_at"]
    assert "cancelled_by" not in mine["payments"][0]


def test_cancel_one_of_two_payments(client, world):
    hours(world, TODAY, 10)
    first = pay(client, world, 30)
    second = pay(client, world, 70)
    check_sums(client, world, 0)

    assert cancel(client, world, "payouts", first).status_code == 200

    check_sums(client, world, 30)
    by_id = {i["id"]: i for i in history(client, world)["items"]}
    assert by_id[first]["cancelled_at"] and not by_id[second]["cancelled_at"]


def test_cancel_payment_after_new_hours(client, world):
    hours(world, OLD, 10)
    pid = pay(client, world, 100)
    hours(world, TODAY, 5)
    check_sums(client, world, 50)

    assert cancel(client, world, "payouts", pid).status_code == 200

    check_sums(client, world, 150)
    # часы открытого периода снова считаются с начала: выплаты как не было
    db = SessionLocal()
    assert svc.open_starts(db) == {}
    assert D(svc.owed_for_user(db, world["ana"])["hours"]) == 15
    db.close()


def test_cancelled_week_is_waiting_again(client, world):
    hours(world, TODAY, 8)
    pid = pay(client, world, 80)
    assert money_screen(client, world)["status"] == "paid"

    cancel(client, world, "payouts", pid)

    row = money_screen(client, world)
    assert (row["status"], row["paid_on"], D(row["week_pay"])) == ("waiting", None, 80)
    assert [D(d["pay"]) for d in row["due"]] == [80]


def test_cancel_twice_from_two_phones(client, world):
    hours(world, TODAY, 8)
    pid = pay(client, world, 80)
    results, start = [], threading.Barrier(2)

    def phone():
        start.wait()
        results.append(cancel(client, world, "payouts", pid).status_code)

    threads = [threading.Thread(target=phone) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert results == [200, 200]
    assert len(audit("payouts", "cancelled")) == 1
    check_sums(client, world, 80)


def test_cancel_closed_period_marked_paid(client, world):
    hours(world, OLD, 10)
    r = client.post("/api/payroll/close", headers=init_for(world["boss"]),
                    json={"period_end": OLD.isoformat()})
    pid = r.json()[0]["id"]
    # пока деньги не отданы, отменять нечего
    assert cancel(client, world, "payouts", pid).status_code == 409
    assert history(client, world)["items"] == []
    r = client.patch(f"/api/payroll/payouts/{pid}", headers=init_for(world["boss"]),
                     json={"status": "paid", "actor_id": world["boss"]["id"]})
    assert r.status_code == 200, r.text
    assert [i["id"] for i in history(client, world)["items"]] == [pid]

    assert cancel(client, world, "payouts", pid).status_code == 200

    check_sums(client, world, 100)
    unpaid = client.get("/api/payroll/owed", headers=init_for(world["boss"])).json()["unpaid"]
    assert unpaid == []
    # отменённый расчёт нельзя снова отметить выплаченным
    r = client.patch(f"/api/payroll/payouts/{pid}", headers=init_for(world["boss"]),
                     json={"status": "accrued", "actor_id": world["boss"]["id"]})
    assert r.status_code == 409


def test_cancel_unknown_and_foreign(client, world):
    assert cancel(client, world, "payouts", 9999).status_code == 404
    assert cancel(client, world, "advances", 9999).status_code == 404
    hours(world, TODAY, 1)
    pid = pay(client, world, 10)
    aid = advance(client, world, 5)
    worker = {"X-Telegram-Init-Data": make_init_data(TG_ANA)}
    assert cancel(client, world, "payouts", pid, worker).status_code == 403
    assert cancel(client, world, "advances", aid, worker).status_code == 403
    assert client.get("/api/payroll/history", headers=worker).status_code == 403


# ---------- отмена аванса ----------

def test_cancel_advance_before_payment(client, world):
    hours(world, TODAY, 8)
    aid = advance(client, world, 20)
    check_sums(client, world, 60)

    r = cancel(client, world, "advances", aid)

    assert r.status_code == 200, r.text
    check_sums(client, world, 80)
    assert D(money_screen(client, world)["advances"]) == 0
    item = history(client, world)["items"][0]
    assert (item["kind"], D(item["amount"])) == ("advance", 20)
    assert item["cancelled_by"] == world["boss"]["name"]
    assert audit("advances", "cancelled") == [(aid, "20.00", None, world["boss"]["id"])]


def test_cancel_advance_after_payment(client, world):
    hours(world, TODAY, 10)
    aid = advance(client, world, 20)
    pid = pay(client, world, 80)
    check_sums(client, world, 0)

    assert cancel(client, world, "advances", aid).status_code == 200

    check_sums(client, world, 20)
    # вернувшиеся 20 € выплачиваются, и счёт снова ноль
    pay(client, world, 20)
    check_sums(client, world, 0)
    # и отмена той первой выплаты после всего этого сходится
    assert cancel(client, world, "payouts", pid).status_code == 200
    check_sums(client, world, 80)


def test_cancel_advance_bigger_than_earnings(client, world):
    hours(world, TODAY, 1)
    aid = advance(client, world, 25)
    check_sums(client, world, -15)

    cancel(client, world, "advances", aid)

    check_sums(client, world, 10)


def test_cancel_advance_written_off_by_old_close(client, world):
    """Старый общий расчёт «списал» перебор аванса: отмена не должна превратить его в долг."""
    hours(world, OLD, 1)
    aid = advance(client, world, 20, day=OLD)
    r = client.post("/api/payroll/close", headers=init_for(world["boss"]),
                    json={"period_end": OLD.isoformat()})
    assert D(r.json()[0]["net"]) == -10
    check_sums(client, world, 0)

    cancel(client, world, "advances", aid)

    # отработано 10 €, ничего не отдавали
    check_sums(client, world, 10)
    assert [(old, new) for _, old, new, _ in audit("payouts", "written_off")] == [
        ("-10.00", "0.00")]


def close(client, w, day):
    r = client.post("/api/payroll/close", headers=init_for(w["boss"]),
                    json={"period_end": day.isoformat()})
    assert r.status_code == 200, r.text
    return r.json()[0]["id"]


@pytest.mark.parametrize("later_day", [TODAY, OLD], ids=["after", "backdated"])
def test_cancel_written_off_advance_keeps_later_advance(client, world, later_day):
    """Ревью #43: аванс, выданный после старого расчёта, не «заслоняет» ошибочный."""
    hours(world, OLD, 5)
    wrong = advance(client, world, 100, day=OLD)
    close(client, world, OLD)
    later = advance(client, world, 100, day=later_day)

    cancel(client, world, "advances", wrong)

    # отработано 50 €, отдано 100 €
    check_sums(client, world, -50)
    cancel(client, world, "advances", later)
    check_sums(client, world, 50)


@pytest.mark.parametrize("order", [(0, 1), (1, 0)])
def test_cancel_both_advances_of_an_old_negative_close(client, world, order):
    hours(world, OLD, 5)
    ids = [advance(client, world, 10, day=OLD), advance(client, world, 100, day=OLD)]
    close(client, world, OLD)
    given = [10, 100]

    cancel(client, world, "advances", ids[order[0]])
    check_sums(client, world, max(50 - given[order[1]], 0))
    cancel(client, world, "advances", ids[order[1]])
    check_sums(client, world, 50)


def test_two_closes_of_one_day_are_one_handout(client, world):
    """Ревью #43: +100 и поправка −30 в один день — отдали 70 одной суммой."""
    hours(world, OLD, 10)
    first = close(client, world, OLD)
    aid = advance(client, world, 30, day=OLD)
    second = close(client, world, OLD)
    for pid in (first, second):
        client.patch(f"/api/payroll/payouts/{pid}", headers=init_for(world["boss"]),
                     json={"status": "paid", "actor_id": world["boss"]["id"]})

    items = [i for i in history(client, world)["items"] if i["kind"] == "payout"]
    assert [D(i["amount"]) for i in items] == [70]
    assert D(preview(client, world, OLD, TODAY)[world["ana"]]["paid"]) == 70

    assert cancel(client, world, "payouts", items[0]["id"]).status_code == 200

    check_sums(client, world, 70)  # аванс настоящий, выплаты не было
    items = [i for i in history(client, world)["items"] if i["kind"] == "payout"]
    assert [(D(i["amount"]), bool(i["cancelled_at"])) for i in items] == [(70, True)]
    cancel(client, world, "advances", aid)
    check_sums(client, world, 100)


def mark_paid(client, w, *ids):
    for pid in ids:
        r = client.patch(f"/api/payroll/payouts/{pid}", headers=init_for(w["boss"]),
                         json={"status": "paid", "actor_id": w["boss"]["id"]})
        assert r.status_code == 200, r.text


def given(client, w):
    return [(D(i["amount"]), bool(i["cancelled_at"]))
            for i in history(client, w)["items"] if i["kind"] == "payout"]


def test_cancel_advance_netted_into_a_handout_keeps_the_handout(client, world):
    """Ревью #43: минус второго расчёта дня вычли из отданной суммы, а не списали."""
    hours(world, OLD, 10)
    first = close(client, world, OLD)
    aid = advance(client, world, 30, day=OLD)
    mark_paid(client, world, first, close(client, world, OLD))

    cancel(client, world, "advances", aid)

    assert given(client, world) == [(70, False)]  # отдали 70, не 100
    check_sums(client, world, 30)


def test_cancelled_close_does_not_shift_later_write_off(client, world):
    """Ревью #43: отменённый расчёт свои авансы всё-таки зачёл."""
    hours(world, OLD, 10)
    advance(client, world, 50, day=OLD)
    first = close(client, world, OLD)
    mark_paid(client, world, first)
    second_advance = advance(client, world, 100, day=OLD)
    close(client, world, OLD)

    cancel(client, world, "payouts", first)
    cancel(client, world, "advances", second_advance)

    check_sums(client, world, 50)  # заработано 100, настоящий аванс 50


def test_write_off_skips_advance_the_close_could_not_see(client, world):
    """Ревью #43: аванс с датой позже конца расчёта записан раньше, но не зачтён им."""
    hours(world, OLD, 5)
    db = SessionLocal()
    for amount, day in ((30, TODAY), (100, OLD)):
        db.add(Advance(user_id=world["ana"], amount=D(amount), date=day,
                       created_by=world["boss"]["id"]))
    db.commit()
    first_id = db.query(Advance.id).filter(Advance.amount == D(30)).scalar()
    db.close()
    close(client, world, OLD)
    close(client, world, TODAY)

    cancel(client, world, "advances", first_id)

    check_sums(client, world, 0)  # отдано 100 против 50 заработанных: минус списан раньше


def test_closes_marked_on_different_days_stay_apart(client, world):
    hours(world, OLD, 10)
    first = close(client, world, OLD)
    db = SessionLocal()
    db.query(WorkEntry).one().hours = D(12)  # поправка задним числом: ещё 20 €
    db.commit()
    db.close()
    second = close(client, world, OLD)
    mark_paid(client, world, first, second)
    db = SessionLocal()
    db.get(Payout, first).paid_at = datetime.combine(OLD, datetime.min.time())
    db.commit()
    db.close()

    assert given(client, world) == [(20, False), (100, False)]
    assert cancel(client, world, "payouts", second).status_code == 200
    assert given(client, world) == [(20, True), (100, False)]
    check_sums(client, world, 20)


def test_cancelled_advance_is_not_editable_or_resent(client, world):
    hours(world, TODAY, 8)
    aid = advance(client, world, 20, request_id="key-1")
    cancel(client, world, "advances", aid)

    r = client.post("/api/payroll/advances", headers=init_for(world["boss"]), json={
        "user_id": world["ana"], "amount": "20", "date": TODAY.isoformat(),
        "created_by": world["boss"]["id"], "request_id": "key-1"})
    assert r.status_code == 409
    r = client.patch(f"/api/payroll/advances/{aid}", headers=init_for(world["boss"]),
                     json={"amount": "30", "actor_id": world["boss"]["id"]})
    assert r.status_code == 409
    check_sums(client, world, 80)


def test_advance_issue_and_edit_are_audited(client, world):
    aid = advance(client, world, 20, request_id="key-2")
    advance(client, world, 20, request_id="key-2")  # повтор того же — не вторая запись
    client.patch(f"/api/payroll/advances/{aid}", headers=init_for(world["boss"]),
                 json={"amount": "30", "actor_id": world["boss"]["id"]})

    assert audit("advances", "created") == [(aid, None, "20.00", world["boss"]["id"])]
    assert audit("advances", "amount") == [(aid, "20.00", "30.00", world["boss"]["id"])]


# ---------- список ----------

def test_history_newest_first_with_limit_and_person(client, world):
    hours(world, OLD, 10)
    old = advance(client, world, 5, day=OLD)
    pid = pay(client, world, 50)
    r = history(client, world, limit=1)
    assert [(i["kind"], i["id"]) for i in r["items"]] == [("payout", pid)] and r["more"]
    r = history(client, world, user_id=world["ana"])
    assert [(i["kind"], i["id"]) for i in r["items"]] == [("payout", pid), ("advance", old)]
    assert not r["more"]
    assert history(client, world, user_id=world["boss"]["id"])["items"] == []


def test_history_payment_date_is_the_day_money_was_given(client, world):
    hours(world, OLD, 10)
    pid = pay(client, world, 100)
    db = SessionLocal()
    db.get(Payout, pid).paid_at = datetime.combine(OLD, datetime.min.time())
    db.commit()
    db.close()
    assert history(client, world)["items"][0]["date"] == OLD.isoformat()


# ---------- «Отчёты → Выплаты» ----------

def preview(client, w, start, end):
    r = client.get("/api/payroll/preview", headers=init_for(w["boss"]),
                   params={"start": start.isoformat(), "end": end.isoformat()})
    assert r.status_code == 200, r.text
    return {row["user_id"]: row for row in r.json()}


def test_report_does_not_show_paid_money_as_due(client, world):
    hours(world, TODAY, 6)
    pay(client, world, 60)

    row = preview(client, world, TODAY - timedelta(days=6), TODAY)[world["ana"]]

    assert (D(row["gross"]), D(row["paid"]), D(row["owed_now"])) == (60, 60, 0)
    assert "net" not in row


def test_report_owed_matches_money_screen_including_old_debt(client, world):
    hours(world, OLD, 10)
    advance(client, world, 30, day=OLD)

    # за эти дни записей нет, но долг есть — строка с ним всё равно видна
    row = preview(client, world, TODAY, TODAY)[world["ana"]]

    assert (D(row["hours"]), D(row["gross"]), D(row["advances_total"])) == (0, 0, 0)
    assert D(row["owed_now"]) == D(money_screen(client, world)["to_pay"]) == 70


def test_report_ignores_cancelled(client, world):
    hours(world, TODAY, 8)
    aid = advance(client, world, 20)
    pid = pay(client, world, 60)
    cancel(client, world, "payouts", pid)
    cancel(client, world, "advances", aid)

    row = preview(client, world, TODAY, TODAY)[world["ana"]]

    assert (D(row["advances_total"]), D(row["paid"]), D(row["owed_now"])) == (0, 0, 80)


def test_user_report_skips_cancelled_payouts(client, world):
    hours(world, TODAY, 8)
    cancel(client, world, "payouts", pay(client, world, 80))
    r = client.get(f"/api/reports/user/{world['ana']}", headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    assert r.json()["payouts"] == []


def test_status_of_cancelled_payment_is_frozen(client, world):
    hours(world, TODAY, 8)
    pid = pay(client, world, 80)
    cancel(client, world, "payouts", pid)
    r = client.patch(f"/api/payroll/payouts/{pid}", headers=init_for(world["boss"]),
                     json={"status": "accrued", "actor_id": world["boss"]["id"]})
    assert r.status_code == 409
    db = SessionLocal()
    assert db.get(Payout, pid).status == PayoutStatus.paid
    db.close()
