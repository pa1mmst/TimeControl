"""Расчёт по неделям (доска #29): неделя — разбивка того же счёта «должны сейчас»."""
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    Advance,
    AuditLog,
    Client,
    DayAssignment,
    Location,
    Payout,
    PayoutStatus,
    Setting,
    Task,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.services import payroll as svc
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

# 2026-12-21 — понедельник. Среда 23.12 — «сегодня» в сценариях со сдвигом недели.
MON = date(2026, 12, 21)
TODAY = date(2026, 12, 23)
TG_ANA = 274001


def D(x) -> Decimal:
    return Decimal(str(x))


@pytest.fixture()
def world(client, fresh_db):
    db = SessionLocal()
    for model in (Setting, AuditLog, Payout, Advance, WorkEntry, DayAssignment, TaskLocation,
                  Task, Location, Client, User):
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
    return w


def hours(w, who, day, h, rate=10, *, entered=None):
    """entered — каким днём часы записали (по умолчанию тем же, утром: раньше выплат дня)."""
    db = SessionLocal()
    db.add(WorkEntry(user_id=w[who], task_id=w["task"], work_date=day, hours=D(h),
                     rate_snapshot=D(rate), entered_by=w["boss"]["id"],
                     created_at=datetime.combine(entered or day, datetime.min.time())
                     + timedelta(hours=8)))
    db.commit()
    db.close()


def advance(w, who, day, amount):
    db = SessionLocal()
    db.add(Advance(user_id=w[who], date=day, amount=D(amount), created_by=w["boss"]["id"]))
    db.commit()
    db.close()


def payout(w, who, net, *, paid=True, day=None, gross=None, for_week=None):
    """Выплата как её пишет «Выплатить» (paid) или старый расчёт (accrued)."""
    db = SessionLocal()
    day = day or TODAY
    db.add(Payout(
        user_id=w[who], period_start=date(2026, 11, 1), period_end=day,
        gross=D(net if gross is None else gross), advances_total=D(0), net=D(net),
        status=PayoutStatus.paid if paid else PayoutStatus.accrued,
        paid_at=datetime(day.year, day.month, day.day, 12) if paid else None,
        for_week=for_week,
    ))
    db.commit()
    db.close()


def weeks(w, who, today=TODAY, ws=0):
    db = SessionLocal()
    try:
        data = svc.weekly_by_user(db, today, ws, [w[who]])[w[who]]
        owed = svc.owed_by_user(db, today, [w[who]]).get(w[who], {"net": D(0)})["net"]
    finally:
        db.close()
    # R11: остатки по неделям минус «выдано вперёд» = «должны сейчас» из счёта.
    assert data["owed"] == owed
    return data, {x["start"]: x for x in data["weeks"]}


def test_cents_of_fractional_hours_still_match_the_ledger(world):
    """7,25 ч по 13,33 €: сумма за день — 96,6425; по неделям до копейки так же, как в счёте."""
    for i in range(7):
        hours(world, "ana", MON + timedelta(days=i - 6), "7.25", "13.33")
    data, _ = weeks(world, "ana", today=MON)   # weeks() сверяет с owed_by_user
    assert sum(w["gross"] for w in data["weeks"]) == data["owed"]
    # «Выплатить» за неделю не упирается в копейку: сумма совпадает с «должны сейчас»
    assert svc.person_week(data, svc.week_start_of(MON))["to_pay"] == data["owed"]


def test_paid_week_stays_paid_when_later_weeks_add_cents(world):
    """7,75 ч × 12,50 € = 96,875: часы следующей недели не открывают оплаченную на 0,01."""
    hours(world, "ana", date(2026, 12, 8), "7.75", "12.50")
    hours(world, "ana", date(2026, 12, 15), "7.75", "12.50")
    data, _ = weeks(world, "ana")
    pay_mid = svc.person_week(data, date(2026, 12, 14))["week_pay"]
    payout(world, "ana", pay_mid, day=date(2026, 12, 20), for_week=date(2026, 12, 14))
    hours(world, "ana", date(2026, 12, 22), "7.75", "12.50")
    _, by = weeks(world, "ana")
    assert (by[date(2026, 12, 14)]["remaining"], by[date(2026, 12, 14)]["status"]) == (D(0), "paid")


@pytest.mark.parametrize("paid_hours, rate, other_day, other_hours, other_rate", [
    ("8.25", "12.86", date(2026, 12, 21), "7.25", "12.50"),   # часы в более новой неделе
    ("7.25", "13.33", date(2026, 12, 7), "0.25", "13.33"),    # задним числом в более старой
])
def test_rounding_cent_does_not_reopen_paid_week(
        world, paid_hours, rate, other_day, other_hours, other_rate):
    w2 = date(2026, 12, 14)
    hours(world, "ana", w2, paid_hours, rate)
    if other_day < w2:
        hours(world, "ana", MON, 8)
    data, _ = weeks(world, "ana")
    payout(world, "ana", svc.person_week(data, w2)["week_pay"], day=date(2026, 12, 22),
           for_week=w2)
    hours(world, "ana", other_day, other_hours, other_rate)
    data, by = weeks(world, "ana")   # weeks(): копейка из «должны сейчас» не пропала
    assert by[w2]["status"] == "paid"
    assert svc.person_week(data, w2)["week_pay"] == D(0)
    db = SessionLocal()
    row = next(r for r in svc.weekly_overview(db, w2)["rows"] if r["user_id"] == world["ana"])
    db.close()
    assert w2 not in [d["week_start"] for d in row["due"]]   # и кнопки «за неделю» нет


def test_rounding_cent_does_not_reopen_week_closed_by_advance(world):
    w2 = date(2026, 12, 14)
    hours(world, "ana", w2, "8.25", "12.86")               # 106,095 → 106,09
    advance(world, "ana", date(2026, 12, 15), "106.09")
    hours(world, "ana", date(2026, 12, 7), "7.25", "13.33")   # задним числом: у w2 стало 106,10
    data, by = weeks(world, "ana")
    assert (by[w2]["remaining"], by[w2]["status"]) == (D("0.01"), "advance")
    assert svc.person_week(data, w2)["week_pay"] == D(0)


def test_more_than_rounding_still_reopens_paid_week(world):
    hours(world, "ana", MON, 10)
    payout(world, "ana", "99.97", day=date(2026, 12, 22), for_week=MON)
    _, by = weeks(world, "ana")
    assert (by[MON]["remaining"], by[MON]["status"]) == (D("0.03"), "waiting")


def test_week_payment_on_old_negative_payout_debt(world):
    hours(world, "ana", MON, 10)
    payout(world, "ana", -25, paid=False, day=date(2026, 12, 20))   # долг без пары: 125
    payout(world, "ana", 125, day=date(2026, 12, 22), for_week=MON)
    data, by = weeks(world, "ana")
    assert (data["owed"], by[MON]["remaining"], by[MON]["status"]) == (D(0), D(0), "paid")


def test_overpay_with_old_negative_payout_never_offers_more_than_owed(world):
    hours(world, "ana", MON, 5)                                  # 50
    payout(world, "ana", -30, paid=False, day=date(2026, 12, 20))
    payout(world, "ana", 100, day=date(2026, 12, 22))
    data, _ = weeks(world, "ana")
    assert data["owed"] < 0
    assert svc.person_week(data, MON)["to_pay"] == D(0)


def test_sunday_and_monday_are_different_weeks(world):
    hours(world, "ana", date(2026, 12, 20), 5)   # вс
    hours(world, "ana", MON, 4)                  # пн
    _, by = weeks(world, "ana")
    assert by[date(2026, 12, 14)]["gross"] == D(50)
    assert by[MON]["gross"] == D(40)
    assert by[MON]["end"] == date(2026, 12, 27)


def test_year_end_week_is_one_week(world):
    hours(world, "ana", date(2026, 12, 28), 1)
    hours(world, "ana", date(2027, 1, 3), 2)   # вс той же недели, уже 2027
    hours(world, "ana", date(2027, 1, 4), 4)   # следующий понедельник
    _, by = weeks(world, "ana", today=date(2027, 1, 5))
    assert by[date(2026, 12, 28)]["gross"] == D(30)
    assert by[date(2026, 12, 28)]["end"] == date(2027, 1, 3)
    assert by[date(2027, 1, 4)]["gross"] == D(40)


def test_advance_inside_week_reduces_that_week(world):
    hours(world, "ana", MON, 10)
    advance(world, "ana", date(2026, 12, 22), 30)
    _, by = weeks(world, "ana")
    w = by[MON]
    assert (w["gross"], w["advances"], w["net"], w["remaining"], w["status"]) == (
        D(100), D(30), D(70), D(70), "waiting")


def test_advance_over_earnings_cuts_old_debt_then_next_weeks(world):
    hours(world, "ana", date(2026, 12, 8), 10)     # неделя 7.12: 100
    hours(world, "ana", date(2026, 12, 15), 10)    # неделя 14.12: 100
    advance(world, "ana", date(2026, 12, 22), 130)  # неделя 21.12: -130
    data, by = weeks(world, "ana")
    assert by[date(2026, 12, 7)]["remaining"] == D(0)
    assert by[date(2026, 12, 7)]["status"] == "advance"
    assert by[date(2026, 12, 14)]["remaining"] == D(70)
    assert by[MON]["remaining"] == D(0)
    assert data["owed"] == D(70)


def test_late_advance_excess_lowers_amount_to_pay_for_earlier_week(world):
    hours(world, "ana", date(2026, 12, 15), 10)    # 100 в прошлой неделе
    advance(world, "ana", date(2026, 12, 22), 40)  # 40 лишних в этой
    data, _ = weeks(world, "ana")
    prev = svc.person_week(data, date(2026, 12, 14))
    assert prev["to_pay"] == D(60)   # не 100: излишек аванса уже вычтен


def test_future_and_before_floor_records_are_not_weeks(world):
    hours(world, "ana", date(2026, 12, 25), 8)   # будущее
    hours(world, "ana", MON, 1)
    _, by = weeks(world, "ana")
    assert date(2026, 12, 21) in by and len(by) == 1
    assert by[MON]["gross"] == D(10)
    # записи раньше начала самого первого расчёта в счёт не входят
    db = SessionLocal()
    db.add(Payout(user_id=world["bob"], period_start=date(2026, 12, 14),
                  period_end=date(2026, 12, 20), gross=D(0), advances_total=D(0),
                  net=D(0), status=PayoutStatus.accrued))
    db.commit()
    db.close()
    hours(world, "ana", date(2026, 12, 1), 9)
    _, by = weeks(world, "ana")
    assert date(2026, 11, 30) not in by


def test_partial_payment_closes_oldest_week_first(world):
    hours(world, "ana", date(2026, 12, 15), 10)   # 100
    hours(world, "ana", MON, 10)                  # 100
    payout(world, "ana", 120, day=date(2026, 12, 22))
    _, by = weeks(world, "ana")
    old, cur = by[date(2026, 12, 14)], by[MON]
    assert (old["remaining"], old["status"], old["paid_on"]) == (D(0), "paid", date(2026, 12, 22))
    assert (cur["remaining"], cur["status"]) == (D(80), "waiting")


def test_accrued_close_is_settled_not_paid(world):
    hours(world, "ana", date(2026, 12, 15), 10)
    payout(world, "ana", 100, paid=False, day=date(2026, 12, 20))
    _, by = weeks(world, "ana")
    assert by[date(2026, 12, 14)]["status"] == "settled"
    assert by[date(2026, 12, 14)]["paid_on"] is None


def test_late_hours_in_paid_week_come_back_as_debt(world):
    hours(world, "ana", date(2026, 12, 15), 10)
    payout(world, "ana", 100, day=date(2026, 12, 20))
    hours(world, "ana", date(2026, 12, 16), 3)    # дописали задним числом
    data, by = weeks(world, "ana")
    assert by[date(2026, 12, 14)]["remaining"] == D(30)
    assert by[date(2026, 12, 14)]["status"] == "waiting"
    assert svc.person_week(data, MON)["debt_before"] == D(30)


def test_old_negative_payout_keeps_totals_equal_to_ledger(world):
    hours(world, "ana", date(2026, 12, 1), 5)
    advance(world, "ana", date(2026, 12, 2), 80)             # -30 в неделе
    payout(world, "ana", -30, paid=False, day=date(2026, 12, 6))  # старое закрытие с минусом
    hours(world, "ana", MON, 10)
    data, by = weeks(world, "ana")
    assert data["owed"] == D(100)
    assert by[MON]["remaining"] == D(100)


def test_negative_payout_without_matching_week_becomes_debt(world):
    hours(world, "ana", MON, 10)
    payout(world, "ana", -25, paid=False, day=date(2026, 12, 20))
    data, by = weeks(world, "ana")
    assert data["owed"] == D(125)
    assert by[MON]["remaining"] == D(125)


def test_overpaid_shows_ahead(world):
    hours(world, "ana", MON, 5)
    advance(world, "ana", MON, 80)
    data, by = weeks(world, "ana")
    assert data["owed"] == D(-30) and data["ahead"] == D(30)
    assert by[MON]["remaining"] == D(0)


def test_week_start_sunday_regroups_but_total_is_same(world):
    hours(world, "ana", date(2026, 12, 20), 5)   # вс
    hours(world, "ana", date(2026, 12, 21), 4)   # пн
    mon, by_mon = weeks(world, "ana", ws=0)
    sun, by_sun = weeks(world, "ana", ws=6)
    assert len(by_mon) == 2
    assert by_sun[date(2026, 12, 20)]["gross"] == D(90)   # вс+пн в одной неделе
    assert mon["owed"] == sun["owed"] == D(90)


# ---------- API ----------

def api_today():
    return today_local()


def test_weeks_api_shows_current_week_and_debt(client, world):
    today = api_today()
    cur = svc.week_start_of(today)
    hours(world, "ana", cur - timedelta(days=3), 10)
    hours(world, "ana", cur, 4)
    r = client.get("/api/payroll/weeks", headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["week_start"] == cur.isoformat() and body["is_current"]
    ana = next(x for x in body["rows"] if x["user_id"] == world["ana"])
    assert D(ana["gross"]) == 40 and D(ana["debt_before"]) == 100
    assert D(ana["to_pay"]) == 140 and D(ana["owed_now"]) == 140
    # неделю назад: только её сумма, долг — до неё
    prev = cur - timedelta(days=7)
    r = client.get(f"/api/payroll/weeks?week={prev}", headers=init_for(world["boss"]))
    ana = next(x for x in r.json()["rows"] if x["user_id"] == world["ana"])
    assert D(ana["gross"]) == 100 and D(ana["to_pay"]) == 100 and D(ana["owed_now"]) == 140
    # дальше текущей недели листать нельзя
    r = client.get(f"/api/payroll/weeks?week={cur + timedelta(days=30)}",
                   headers=init_for(world["boss"]))
    assert r.json()["week_start"] == cur.isoformat()


def test_pay_through_week_and_all_at_once(client, world):
    cur = svc.week_start_of(api_today())
    hours(world, "ana", cur - timedelta(days=3), 10)
    hours(world, "ana", cur, 4)
    hours(world, "bob", cur, 2)
    boss = init_for(world["boss"])
    prev = cur - timedelta(days=7)
    rows = {x["user_id"]: x for x in
            client.get(f"/api/payroll/weeks?week={prev}", headers=boss).json()["rows"]}
    ana = rows[world["ana"]]
    pay = lambda body: client.post("/api/payroll/pay", json=body, headers=boss)
    body = {"amounts": {str(world["ana"]): str(ana["to_pay"])},
            "expected": {str(world["ana"]): str(ana["owed_now"])}}
    assert pay(body).status_code == 200
    # двойное нажатие: суммы на экране уже старые
    assert pay(body).status_code == 409
    rows = {x["user_id"]: x for x in
            client.get("/api/payroll/weeks", headers=boss).json()["rows"]}
    assert D(rows[world["ana"]]["to_pay"]) == 40       # осталась только эта неделя
    past = client.get(f"/api/payroll/weeks?week={prev}", headers=boss).json()["rows"]
    assert next(x for x in past if x["user_id"] == world["ana"])["status"] == "paid"
    # «Отметить всем» за текущую неделю: каждому вся его сумма
    todo = [x for x in rows.values() if D(x["to_pay"]) > 0]
    body = {"amounts": {str(x["user_id"]): x["to_pay"] for x in todo},
            "expected": {str(x["user_id"]): x["owed_now"] for x in todo}}
    assert pay(body).status_code == 200
    after = client.get("/api/payroll/weeks", headers=boss).json()
    assert all(D(x["to_pay"]) == 0 for x in after["rows"])


def test_pay_for_past_week_after_paying_another_person_current(client, world):
    cur = svc.week_start_of(api_today())
    hours(world, "ana", cur, 4)
    hours(world, "bob", cur - timedelta(days=3), 5)
    boss = init_for(world["boss"])
    a = str(world["ana"])
    assert client.post("/api/payroll/pay", json={
        "amounts": {a: "40"}, "expected": {a: "40"}}, headers=boss).status_code == 200
    prev = cur - timedelta(days=7)
    rows = client.get(f"/api/payroll/weeks?week={prev}", headers=boss).json()["rows"]
    bob = next(x for x in rows if x["user_id"] == world["bob"])
    b = str(world["bob"])
    assert client.post("/api/payroll/pay", json={
        "amounts": {b: bob["to_pay"]}, "expected": {b: bob["owed_now"]}},
        headers=boss).status_code == 200


def test_me_money_has_week_and_calendar_and_no_one_elses(client, world):
    cur = svc.week_start_of(api_today())
    hours(world, "ana", cur - timedelta(days=3), 10)
    hours(world, "ana", cur, 4)
    hours(world, "bob", cur, 7)
    payout(world, "ana", 100, day=cur - timedelta(days=1))
    r = client.get("/api/me/money", headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)})
    assert r.status_code == 200, r.text
    wk = r.json()["week"]
    assert wk["week_start"] == cur.isoformat() and D(wk["gross"]) == 40
    assert D(wk["to_pay"]) == 40 and D(wk["debt_before"]) == 0
    assert [(c["week_start"], c["state"], D(c["sum"])) for c in wk["calendar"]] == [
        ((cur - timedelta(days=7)).isoformat(), "paid", 100), (cur.isoformat(), "due", 40)]


def test_week_start_setting_manager_only_and_audited(client, world):
    boss, ana = init_for(world["boss"]), {"X-Telegram-Init-Data": make_init_data(TG_ANA)}
    assert client.put("/api/payroll/week-start", json={"week_start": 6},
                      headers=ana).status_code == 403
    assert client.put("/api/payroll/week-start", json={"week_start": 7},
                      headers=boss).status_code == 422
    assert client.put("/api/payroll/week-start", json={"week_start": 6},
                      headers=boss).status_code == 200
    body = client.get("/api/payroll/weeks", headers=boss).json()
    assert body["start_day"] == 6 and date.fromisoformat(body["week_start"]).weekday() == 6
    db = SessionLocal()
    assert db.query(AuditLog).filter(AuditLog.entity == "settings").count() == 1
    db.close()
    client.put("/api/payroll/week-start", json={"week_start": 0}, headers=boss)


def test_random_histories_always_match_the_ledger(world):
    """R11 на случайных историях: часы, авансы, выплаты, старые минусовые расчёты."""
    import random
    rng = random.Random(29)
    for round_no in range(25):
        db = SessionLocal()
        for model in (Payout, Advance, WorkEntry):
            db.query(model).delete()
        db.commit()
        db.close()
        who = "ana"
        for i in range(rng.randint(1, 12)):
            day = date(2026, 11, 20) + timedelta(days=rng.randint(0, 33))
            if rng.random() < 0.7:
                db = SessionLocal()
                taken = db.query(WorkEntry).filter(WorkEntry.work_date == day).count()
                db.close()
                if not taken:
                    hours(world, who, day, rng.choice([1, 2.5, "7.25", 8]),
                          rng.choice([10, "13.33", "11.17"]))
            else:
                advance(world, who, day, rng.randint(5, 150))
        for _ in range(rng.randint(0, 3)):
            kind = rng.random()
            net = rng.choice([-30, 40, 120, 300])
            for_week = (svc.week_start_of(date(2026, 11, 20) + timedelta(days=rng.randint(0, 33)))
                        if net > 0 and rng.random() < 0.5 else None)
            payout(world, who, net, paid=kind < 0.5,
                   day=date(2026, 12, rng.randint(1, 22)), for_week=for_week)
        for ws in (0, 3, 6):
            weeks(world, who, ws=ws)


# ---------- Выплата за выбранную неделю (доска #32) ----------

W1, W2, W3 = date(2026, 12, 7), date(2026, 12, 14), MON  # старая, средняя, текущая


def three_weeks(w):
    hours(w, "ana", W1 + timedelta(days=1), 10)   # 100
    hours(w, "ana", W2 + timedelta(days=1), 12)   # 120
    hours(w, "ana", W3, 4)                        # 40


def remaining(by):
    return [by[k]["remaining"] for k in (W1, W2, W3)]


def test_paying_middle_week_leaves_older_and_newer_unpaid(world):
    three_weeks(world)
    payout(world, "ana", 120, day=date(2026, 12, 22), for_week=W2)
    data, by = weeks(world, "ana")   # weeks() сверяет с «должны сейчас»
    assert remaining(by) == [D(100), D(0), D(40)]
    assert (by[W2]["status"], by[W2]["paid_on"]) == ("paid", date(2026, 12, 22))
    assert by[W1]["status"] == by[W3]["status"] == "waiting"
    assert data["owed"] == D(140)


def test_part_of_a_week_stays_that_weeks_debt(world):
    three_weeks(world)
    payout(world, "ana", 50, day=date(2026, 12, 22), for_week=W2)
    _, by = weeks(world, "ana")
    assert remaining(by) == [D(100), D(70), D(40)]
    assert by[W2]["status"] == "waiting"
    # потом «всё подряд» на 100: старая неделя, выбранная средняя остаётся как была
    payout(world, "ana", 100, day=date(2026, 12, 23))
    _, by = weeks(world, "ana")
    assert remaining(by) == [D(0), D(70), D(40)]


def test_week_payment_keeps_its_week_when_older_hours_appear(world):
    hours(world, "ana", W2, 10)
    payout(world, "ana", 100, day=date(2026, 12, 22), for_week=W2)
    hours(world, "ana", W1, 3)   # дописали задним числом в более старую неделю
    _, by = weeks(world, "ana")
    assert (by[W2]["remaining"], by[W2]["status"]) == (D(0), "paid")
    assert by[W1]["remaining"] == D(30)


def test_week_payment_excess_goes_to_oldest_debt(world):
    three_weeks(world)
    payout(world, "ana", 120, day=date(2026, 12, 22), for_week=W2)
    advance(world, "ana", W2 + timedelta(days=2), 20)   # аванс в оплаченной неделе задним числом
    _, by = weeks(world, "ana")
    assert remaining(by) == [D(80), D(0), D(40)]


def test_advance_does_not_move_when_one_week_is_paid(world):
    three_weeks(world)
    advance(world, "ana", W3, 90)   # в этой неделе −50: уменьшает самую старую
    _, by = weeks(world, "ana")
    assert remaining(by) == [D(50), D(120), D(0)]
    payout(world, "ana", 50, day=date(2026, 12, 22), for_week=W1)
    _, by = weeks(world, "ana")
    assert remaining(by) == [D(0), D(120), D(0)]
    assert by[W1]["status"] == "paid"


def test_week_payment_survives_week_start_change(world):
    three_weeks(world)
    hours(world, "ana", W2 + timedelta(days=6), 2)   # вс 20.12: уйдёт в другую новую неделю
    payout(world, "ana", 140, day=date(2026, 12, 22), for_week=W2)
    data, by = weeks(world, "ana", ws=6)   # с воскресенья: старая неделя лежит на двух новых
    assert by[date(2026, 12, 13)]["remaining"] == D(0)
    assert by[date(2026, 12, 20)]["remaining"] == D(40)   # остался только пн 21.12
    assert by[date(2026, 12, 6)]["remaining"] == D(100)
    assert data["owed"] == D(140)


# ---------- Календарь недель (доска #60) ----------

def test_calendar_sum_is_what_is_still_to_give_for_that_week(client, world):
    """Неделя, где одному отдали, а другому нет: в календаре только то, что ещё отдать.
    Когда отдано всё, — всё заработанное за неделю, вместе с авансом (доска #72)."""
    cur = svc.week_start_of(api_today())
    prev = cur - timedelta(days=7)
    hours(world, "ana", prev, 10)
    advance(world, "ana", prev, 30)
    hours(world, "bob", prev, 5)
    boss = init_for(world["boss"])

    def entry():
        body = client.get(f"/api/payroll/weeks?week={prev}", headers=boss).json()
        return next(c for c in body["calendar"] if c["week_start"] == prev.isoformat()), body

    c, body = entry()
    assert (c["state"], D(c["sum"])) == ("due", 120) and D(body["totals"]["week_pay"]) == 120
    assert pay_api(client, boss, {str(world["ana"]): "70"}, {str(world["ana"]): "70"},
                   prev).status_code == 200
    c, body = entry()
    assert (c["state"], D(c["sum"])) == ("due", 50)
    ana = next(x for x in body["rows"] if x["user_id"] == world["ana"])
    assert (ana["state"], D(ana["amount"]), D(ana["by_advance"])) == ("paid", 100, 30)
    assert pay_api(client, boss, {str(world["bob"]): "50"}, {str(world["bob"]): "50"},
                   prev).status_code == 200
    c, _ = entry()
    assert (c["state"], D(c["sum"])) == ("paid", 150)


def test_person_summary_takes_a_week(client, world):
    cur = svc.week_start_of(api_today())
    prev = cur - timedelta(days=7)
    hours(world, "ana", prev, 10)
    hours(world, "ana", cur, 4)
    r = client.get(f"/api/users/{world['ana']}/summary?week={prev}",
                   headers=init_for(world["boss"]))
    wk = r.json()["week"]
    assert (wk["week_start"], wk["state"], D(wk["amount"])) == (prev.isoformat(), "due", 100)
    assert D(wk["owed_now"]) == 140 and len(wk["calendar"]) == 2


# ---------- Неотданные недели человека, у каждой своя кнопка (доска #66) ----------

def test_person_summary_lists_every_unpaid_week(client, world):
    """В карточке человека видны все неотданные недели, а не только выбранная: по ним
    приложение рисует кнопки. Заплатили одну — остальные на месте."""
    cur = svc.week_start_of(api_today())
    old, prev = cur - timedelta(days=14), cur - timedelta(days=7)
    hours(world, "ana", old, 10)
    hours(world, "ana", prev, 5)
    hours(world, "ana", cur, 4)
    boss = init_for(world["boss"])

    def week(shown):
        r = client.get(f"/api/users/{world['ana']}/summary?week={shown}", headers=boss)
        return r.json()["week"]

    def due(wk):
        return [(d["week_start"], D(d["pay"])) for d in wk["due"]]

    # Список не зависит от того, какая неделя выбрана в календаре.
    for shown in (old, cur):
        assert due(week(shown)) == [(old.isoformat(), 100), (prev.isoformat(), 50),
                                    (cur.isoformat(), 40)]
    a = str(world["ana"])
    assert pay_api(client, boss, {a: "50"}, {a: week(cur)["owed_now"]},
                   prev).status_code == 200
    wk = week(cur)
    assert due(wk) == [(old.isoformat(), 100), (cur.isoformat(), 40)]
    assert D(wk["owed_now"]) == 140

    # «Отменить» выплату — неделя снова в списке, со своей кнопкой.
    db = SessionLocal()
    paid = db.query(Payout).one().id
    db.close()
    assert client.post(f"/api/payroll/payouts/{paid}/cancel", json={},
                       headers=boss).status_code == 200
    assert due(week(cur)) == [(old.isoformat(), 100), (prev.isoformat(), 50),
                              (cur.isoformat(), 40)]


# ---------- Смена первого дня недели (доска #60) ----------

SUN = 6


def switch_week_start(w, value, on=None):
    """Как «Неделя начинается с»: настройка и журнал. on — каким днём её сменили."""
    db = SessionLocal()
    svc.set_week_start(db, value, w["boss"]["id"])
    row = db.query(AuditLog).filter(AuditLog.entity == "settings").order_by(AuditLog.id.desc()).first()
    day = on or TODAY
    row.created_at = datetime(day.year, day.month, day.day, 12)
    db.commit()
    db.close()


@pytest.fixture()
def monday_again(world):
    yield world
    db = SessionLocal()
    db.query(Setting).delete()
    db.query(AuditLog).delete()
    db.commit()
    db.close()


@pytest.mark.parametrize("for_week", [W2, None], ids=["выплата за неделю", "выплата без недели"])
@pytest.mark.parametrize("late_hours", [False, True], ids=["только аванс в вс", "и часы после"])
def test_paid_week_stays_paid_after_switch_to_sunday(monday_again, for_week, late_hours):
    """Аванс в воскресенье 20.12 уходит в новую неделю с 20.12: оплаченная неделя 14–20.12
    не должна из-за этого открыться снова на сумму аванса."""
    world = monday_again
    hours(world, "ana", W1 + timedelta(days=1), 10)          # 100, не выплачено
    hours(world, "ana", W2, 10)                              # пн 14.12: 100
    advance(world, "ana", W2 + timedelta(days=6), 30)        # вс 20.12
    # «Без недели» — это «Выплатить всё» по тому, что было на тот день: 170.
    if for_week is None:
        payout(world, "ana", 170, day=date(2026, 12, 20))
    else:
        payout(world, "ana", 70, day=date(2026, 12, 20), for_week=for_week)
    if late_hours:
        hours(world, "ana", MON, 10)                         # ещё не выплачено
    before, _ = weeks(world, "ana")
    switch_week_start(world, SUN)
    after, by = weeks(world, "ana", ws=SUN)                  # weeks() сверяет с долгом
    assert after["owed"] == before["owed"]
    paid = by[date(2026, 12, 13)]
    assert (paid["gross"], paid["advances"], paid["remaining"]) == (D(100), D(30), D(0))
    assert paid["status"] == "paid"
    if late_hours:
        assert by[date(2026, 12, 20)]["remaining"] == D(100)


def test_week_payment_covers_its_own_days_first_after_switch(monday_again):
    """Воскресенье 13.12 из прошлой (неоплаченной) недели попало в новую неделю 13.12:
    выплата за 14–20.12 сначала гасит свои дни, а не его."""
    world = monday_again
    hours(world, "ana", W1 + timedelta(days=6), 5)           # вс 13.12: 50, не выплачено
    hours(world, "ana", W2, 8)                               # пн 14.12: 80
    hours(world, "ana", W2 + timedelta(days=6), 2)           # вс 20.12: 20
    payout(world, "ana", 100, day=date(2026, 12, 22), for_week=W2)
    switch_week_start(world, SUN)
    data, by = weeks(world, "ana", ws=SUN)
    assert by[date(2026, 12, 20)]["remaining"] == D(0)
    assert by[date(2026, 12, 13)]["remaining"] == D(50)
    assert data["owed"] == D(50)


def test_week_paid_in_two_payments_stays_paid_after_switch(monday_again):
    world = monday_again
    hours(world, "ana", W1 + timedelta(days=6), 5)           # вс 13.12: 50, не выплачено
    hours(world, "ana", W2, 8)                               # пн 14.12: 80
    hours(world, "ana", W2 + timedelta(days=6), 2)           # вс 20.12: 20
    payout(world, "ana", 80, day=date(2026, 12, 19), for_week=W2)
    payout(world, "ana", 20, day=date(2026, 12, 22), for_week=W2)
    switch_week_start(world, SUN)
    _, by = weeks(world, "ana", ws=SUN)
    assert by[date(2026, 12, 20)]["remaining"] == D(0)
    assert by[date(2026, 12, 13)]["remaining"] == D(50)


def test_week_paid_under_sunday_stays_paid_after_switching_back(monday_again):
    """Аванс в вс 27.12 выдан ещё при неделях с понедельника: выплаченную потом «воскресную»
    неделю возврат на понедельник открыть не должен."""
    world = monday_again
    today = date(2026, 12, 31)
    for i in range(5):
        hours(world, "ana", W2 + timedelta(days=i), 8)       # 14–18.12: 400, не выплачено
    advance(world, "ana", date(2026, 12, 27), 50)
    for i in range(6):
        hours(world, "ana", MON + timedelta(days=i), 8)      # 21–26.12: 480
    switch_week_start(world, SUN, on=date(2026, 12, 28))
    for i in range(7, 11):
        hours(world, "ana", MON + timedelta(days=i), 8)      # 28–31.12: 320
    data, _ = weeks(world, "ana", today=today, ws=SUN)
    due = svc.person_week(data, date(2026, 12, 27))["week_pay"]
    assert due == D(320)
    payout(world, "ana", due, day=today, for_week=date(2026, 12, 27))
    switch_week_start(world, 0, on=today)
    _, by = weeks(world, "ana", today=today)
    assert by[date(2026, 12, 28)]["remaining"] == D(0)


def test_advance_over_earnings_keeps_closed_weeks_closed_after_switch(monday_again):
    world = monday_again
    hours(world, "ana", date(2026, 12, 8), 3)                # 30
    hours(world, "ana", W2, 10)                              # 100
    advance(world, "ana", W2 + timedelta(days=6), 130)       # вс 20.12: закрывает обе недели
    hours(world, "ana", MON + timedelta(days=2), 1)          # 10
    before, old = weeks(world, "ana")
    assert [w["remaining"] for w in old.values()] == [D(0), D(0), D(10)]
    switch_week_start(world, SUN)
    after, by = weeks(world, "ana", ws=SUN)
    assert after["owed"] == before["owed"]
    assert by[date(2026, 12, 6)]["remaining"] == D(0)
    assert by[date(2026, 12, 13)]["remaining"] == D(0)


def test_advance_entered_after_the_switch_is_of_the_new_week_even_if_dated_before(monday_again):
    """Записали 29.12 задним числом на вс 27.12: вс уже в новой неделе, вычитаем из неё."""
    world = monday_again
    for i in range(6):
        hours(world, "ana", MON + timedelta(days=i), 8)      # 21–26.12: 480
    switch_week_start(world, SUN, on=date(2026, 12, 28))
    advance(world, "ana", date(2026, 12, 27), 50)
    db = SessionLocal()
    row = db.query(Advance).one()
    db.add(AuditLog(actor_id=world["boss"]["id"], entity="advances", entity_id=row.id,
                    field="created", created_at=datetime(2026, 12, 29, 12)))
    db.commit()
    db.close()
    _, by = weeks(world, "ana", today=date(2026, 12, 29), ws=SUN)
    assert by[date(2026, 12, 20)]["advances"] == D(0)
    assert by[date(2026, 12, 27)]["advances"] == D(50)


@pytest.mark.parametrize("money", ["аванс", "выплата"])
def test_hours_added_after_the_switch_do_not_take_money_from_paid_week(monday_again, money):
    """Деньги за воскресенье 27.12 отданы; забытые часы вторника 22.12, записанные уже после
    смены, не должны перетянуть их на себя."""
    world = monday_again
    hours(world, "ana", date(2026, 12, 27), 10)
    if money == "аванс":
        advance(world, "ana", date(2026, 12, 27), 100)
    else:
        payout(world, "ana", 100, day=date(2026, 12, 27), for_week=MON)
    switch_week_start(world, SUN, on=date(2026, 12, 28))
    hours(world, "ana", date(2026, 12, 22), 10, entered=date(2026, 12, 29))
    _, by = weeks(world, "ana", today=date(2026, 12, 29), ws=SUN)
    assert by[date(2026, 12, 27)]["remaining"] == D(0)
    assert by[date(2026, 12, 20)]["remaining"] == D(100)


def edit_hours(w, day, h, on):
    """Правка часов, как её делает приложение: та же запись и строка в журнале."""
    db = SessionLocal()
    entry = db.query(WorkEntry).filter(WorkEntry.work_date == day).one()
    db.add(AuditLog(actor_id=w["boss"]["id"], entity="work_entries", entity_id=entry.id,
                    field="hours", old_value=str(entry.hours), new_value=str(h),
                    created_at=datetime.combine(on, datetime.min.time()) + timedelta(hours=18)))
    entry.hours = D(h)
    db.commit()
    db.close()


@pytest.mark.parametrize("money", ["аванс", "выплата"])
@pytest.mark.parametrize("change", ["забытый день до смены", "исправили после смены"])
def test_hours_changed_after_the_money_do_not_reopen_paid_week(monday_again, money, change):
    """Отдали за пн 14, ср 16 и вс 20.12. Потом вторник дописали (до смены) или исправили
    (после неё): должен открыться он, а не воскресенье в новой неделе с 20.12."""
    world = monday_again
    days = [W2, W2 + timedelta(days=2), W2 + timedelta(days=6)]
    tue = W2 + timedelta(days=1)
    for day in days:
        hours(world, "ana", day, 8)
    if change == "исправили после смены":
        hours(world, "ana", tue, 4)
    data, _ = weeks(world, "ana")
    due = data["owed"]
    if money == "аванс":
        advance(world, "ana", W2 + timedelta(days=6), due)
    else:
        payout(world, "ana", due, day=MON, for_week=W2)
    if change == "забытый день до смены":
        hours(world, "ana", tue, 4, entered=date(2026, 12, 22))
    switch_week_start(world, SUN)
    if change == "исправили после смены":
        edit_hours(world, tue, 8, on=date(2026, 12, 24))
    _, by = weeks(world, "ana", today=date(2026, 12, 24), ws=SUN)
    assert by[date(2026, 12, 20)]["remaining"] == D(0)
    assert by[date(2026, 12, 13)]["remaining"] == D(40)


@pytest.mark.parametrize("late", ["пятницу записали после аванса", "всю неделю в вс"])
def test_saturday_advance_stays_off_the_following_sunday(monday_again, late):
    """Аванс в сб 19.12 за пн–сб, часы вписали позже: после смены на воскресенье он не должен
    уехать на вс 20.12, а пятница — открыться долгом."""
    world = monday_again
    for i in range(7):                                       # пн 14 — вс 20.12
        day = W2 + timedelta(days=i)
        entered = day
        if late == "всю неделю в вс":
            entered = W2 + timedelta(days=6)
        elif i == 4:
            entered = W2 + timedelta(days=5)                 # пт — в сб, после аванса
        hours(world, "ana", day, 8, entered=entered)
    advance(world, "ana", W2 + timedelta(days=5), 480)
    switch_week_start(world, SUN)
    _, by = weeks(world, "ana", ws=SUN)
    assert by[date(2026, 12, 13)]["remaining"] == D(0)
    assert by[date(2026, 12, 20)]["remaining"] == D(80)


def test_advance_of_the_new_week_reduces_it_not_the_paid_sunday(monday_again):
    world = monday_again
    hours(world, "ana", W2 + timedelta(days=1), 10)          # старый долг 100
    hours(world, "ana", date(2026, 12, 27), 10)              # вс, выплачен с неделей 21–27
    payout(world, "ana", 100, day=date(2026, 12, 27), for_week=MON)
    switch_week_start(world, SUN, on=date(2026, 12, 28))
    hours(world, "ana", date(2026, 12, 28), 10)
    advance(world, "ana", date(2026, 12, 28), 40)
    _, by = weeks(world, "ana", today=date(2026, 12, 28), ws=SUN)
    assert by[date(2026, 12, 27)]["remaining"] == D(60)
    assert by[date(2026, 12, 13)]["remaining"] == D(100)


def test_rounding_cent_does_not_go_to_a_day_with_zero_hours(world):
    hours(world, "ana", date(2026, 12, 7), "0.25", "12.86")
    hours(world, "ana", date(2026, 12, 8), 1, "13.33")
    hours(world, "ana", W2 + timedelta(days=2), 0)
    _, by = weeks(world, "ana")
    assert (by[W2]["gross"], by[W2]["remaining"]) == (D(0), D(0))


def test_advance_after_the_switch_belongs_to_the_new_week(monday_again):
    world = monday_again
    switch_week_start(world, SUN, on=date(2026, 12, 14))
    hours(world, "ana", W2, 10)                              # пн 14.12
    advance(world, "ana", date(2026, 12, 20), 30)            # вс 20.12, уже новая неделя
    _, by = weeks(world, "ana", ws=SUN)
    assert by[date(2026, 12, 20)]["advances"] == D(30)
    assert by[date(2026, 12, 13)]["advances"] == D(0)


def test_switching_there_and_back_leaves_the_weeks_as_they_were(monday_again):
    world = monday_again
    hours(world, "ana", W2, 10)                              # пн 14.12
    hours(world, "ana", MON, 10)                             # пн 21.12
    advance(world, "ana", W2 + timedelta(days=6), 30)        # вс 20.12
    payout(world, "ana", 70, day=date(2026, 12, 22), for_week=W2)
    before, old = weeks(world, "ana")
    switch_week_start(world, SUN)
    switch_week_start(world, 0)
    after, new = weeks(world, "ana")
    assert (after, new) == (before, old)


def assert_paid_stay_paid(world, paid_days: set, new: dict):
    """Неделя, все часы которой пришлись на выплаченные дни, не открывается снова."""
    db = SessionLocal()
    records = [r[0] for r in db.query(WorkEntry.work_date).all()]
    db.close()
    for start, week in new.items():
        own = [d for d in records if start <= d <= week["end"]]
        if own and all(d in paid_days for d in own):
            assert week["remaining"] <= svc.ROUNDING_DUST, (start, week)


def days_paid(by: dict) -> set:
    return {start + timedelta(days=i) for start, w in by.items()
            if w["remaining"] <= svc.ROUNDING_DUST for i in range(7)}


def pay_week(world, start, rng, ws=0, today=TODAY):
    """Выплатить неделю: целиком или двумя частями."""
    data, _ = weeks(world, "ana", today=today, ws=ws)
    due = svc.person_week(data, start)["week_pay"]
    if due <= 0:
        return
    first = (due / 2).quantize(D("0.01")) if rng.random() < 0.4 else due
    for part in (first, due - first):
        if part > 0:
            payout(world, "ana", part, day=today, for_week=start)


def test_switching_week_start_never_changes_debt_or_given(monday_again):
    """Доска #60: на случайных историях смена первого дня и возврат не меняют ни долг, ни
    «что отдали», а выплаченное не открывается снова."""
    import random
    world = monday_again
    rng = random.Random(60)
    checked = 0
    for _ in range(150):
        db = SessionLocal()
        for model in (Payout, Advance, WorkEntry, Setting, AuditLog):
            db.query(model).delete()
        db.commit()
        db.close()
        worked: set[date] = set()
        for i in rng.sample(range(34), rng.randint(2, 14)):
            day = date(2026, 11, 20) + timedelta(days=i)
            if rng.random() < 0.75:
                hours(world, "ana", day, rng.choice([1, "2.5", "7.25", 8]),
                      rng.choice([10, "13.33", "11.17"]))
            else:
                advance(world, "ana", day, rng.randint(5, 90))
            worked.add(svc.week_start_of(day))
        # Все недели, кроме самой старой, выплачены по одной.
        for start in sorted(worked - {min(worked)}):
            pay_week(world, start, rng)
        before, old = weeks(world, "ana")
        db = SessionLocal()
        given = svc.given_history(db, world["ana"])
        db.close()
        ws = rng.randint(1, 6)
        switch_week_start(world, ws)
        after, new = weeks(world, "ana", ws=ws)
        assert after["owed"] == before["owed"]
        db = SessionLocal()
        assert svc.given_history(db, world["ana"]) == given
        db.close()
        assert_paid_stay_paid(world, days_paid(old), new)
        switch_week_start(world, 0)
        assert weeks(world, "ana") == (before, old)

        # Часы, дописанные задним числом после выплат (ещё до смены или уже после) и
        # исправленные, выплаченное не открывают.
        when = rng.choice(["до смены", "после смены"])
        if when == "после смены":
            switch_week_start(world, ws)
        db = SessionLocal()
        taken = {r[0] for r in db.query(WorkEntry.work_date)}
        db.close()
        free = [date(2026, 11, 20) + timedelta(days=i) for i in range(34)]
        for day in rng.sample([d for d in free if d not in taken], 3):
            hours(world, "ana", day, 8, entered=date(2026, 12, 24))
        if when == "до смены":
            switch_week_start(world, ws, on=date(2026, 12, 25))
        _, late = weeks(world, "ana", ws=ws)
        db = SessionLocal()
        added = {r[0] for r in db.query(WorkEntry.work_date)} - taken
        db.close()
        # Излишек аванса и без смены уходит в самый старый долг, в том числе в дописанный.
        spare = any(w["net"] < 0 for w in old.values())
        checked += not spare
        for start, week in new.items():
            if not spare and week["remaining"] <= svc.ROUNDING_DUST and not any(
                    start <= d <= week["end"] for d in added):
                assert late[start]["remaining"] <= svc.ROUNDING_DUST, (ws, start, old, late)
        db = SessionLocal()
        db.query(WorkEntry).filter(WorkEntry.work_date.in_(added)).delete()
        db.commit()
        db.close()
        switch_week_start(world, 0)

        # Ещё раз: теперь неделю платят уже при новом первом дне и возвращают понедельник.
        switch_week_start(world, ws)
        unpaid = [s for s, w in new.items() if w["remaining"] > svc.ROUNDING_DUST]
        if unpaid:
            pay_week(world, rng.choice(unpaid), rng, ws=ws)
        last, paid = weeks(world, "ana", ws=ws)
        switch_week_start(world, 0)
        back, final = weeks(world, "ana")
        assert back["owed"] == last["owed"]
        assert_paid_stay_paid(world, days_paid(paid), final)
    assert checked >= 40


def pay_api(client, boss, amounts, expected, week=None):
    body = {"amounts": amounts, "expected": expected}
    if week:
        body["week"] = week.isoformat()
    return client.post("/api/payroll/pay", json=body, headers=boss)


def test_pay_one_week_api(client, world):
    cur = svc.week_start_of(api_today())
    old, mid = cur - timedelta(days=14), cur - timedelta(days=7)
    hours(world, "ana", old, 10)
    hours(world, "ana", mid, 12)
    hours(world, "ana", cur, 4)
    hours(world, "bob", mid, 1)
    hours(world, "bob", cur, 2)
    boss, a, b = init_for(world["boss"]), str(world["ana"]), str(world["bob"])

    def ana_row():
        rows = client.get("/api/payroll/weeks", headers=boss).json()["rows"]
        return next(x for x in rows if x["user_id"] == world["ana"])

    row = ana_row()
    assert [(d["week_start"], D(d["pay"])) for d in row["due"]] == [
        (old.isoformat(), 100), (mid.isoformat(), 120), (cur.isoformat(), 40)]
    assert D(row["week_pay"]) == 40 and D(row["to_pay"]) == 260

    # не больше остатка этой недели, хотя всего должны 260
    assert pay_api(client, boss, {a: "121"}, {a: "260"}, mid).status_code == 400
    # не первый день недели (сменили начало недели, экран старый) и будущая неделя
    assert pay_api(client, boss, {a: "1"}, {a: "260"}, mid + timedelta(days=1)).status_code == 409
    assert pay_api(client, boss, {a: "1"}, {a: "260"},
                   cur + timedelta(days=7)).status_code == 400

    r = pay_api(client, boss, {a: "120"}, {a: "260"}, mid)
    assert r.status_code == 200, r.text
    assert r.json()[0]["for_week"] == mid.isoformat()
    # двойное нажатие
    assert pay_api(client, boss, {a: "120"}, {a: "260"}, mid).status_code == 409
    row = ana_row()
    assert [(d["week_start"], D(d["pay"])) for d in row["due"]] == [
        (old.isoformat(), 100), (cur.isoformat(), 40)]
    assert D(row["owed_now"]) == 140
    # эту неделю уже оплатили: второй раз за неё платить нечего
    assert pay_api(client, boss, {a: "1"}, {a: "140"}, mid).status_code == 400

    db = SessionLocal()
    reasons = [x.reason for x in db.query(AuditLog).filter(AuditLog.entity == "payouts")]
    db.close()
    assert reasons == [f"week {mid.isoformat()}"]

    # «Отметить всем» за выбранную неделю: долг других недель остаётся
    assert pay_api(client, boss, {a: "40", b: "20"}, {a: "140", b: "30"}, cur).status_code == 200
    body = client.get("/api/payroll/weeks", headers=boss).json()
    assert D(body["totals"]["week_pay"]) == 0 and D(body["totals"]["to_pay"]) == 110

    # работник видит статус у каждой недели
    me = client.get("/api/me/money",
                    headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)}).json()["week"]
    assert me["status"] == "paid" and D(me["debt_before"]) == 100
    assert [(c["week_start"], c["state"]) for c in me["calendar"]] == [
        (old.isoformat(), "due"), (mid.isoformat(), "paid"), (cur.isoformat(), "paid")]

    # «Выплатить всё» без недели — по-прежнему весь долг
    assert pay_api(client, boss, {a: "100"}, {a: "100"}).status_code == 200
    assert ana_row()["due"] == []


# ---------- Отметка «всем выплачено» (доска #62) ----------

def _week(client, world, day=None):
    q = f"?week={day}" if day else ""
    r = client.get(f"/api/payroll/weeks{q}", headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    return r.json()


def _place(world, who, day):
    db = SessionLocal()
    db.get(Task, world["task"]).status = TaskStatus.active  # расставляют на идущую работу
    db.add(DayAssignment(work_date=day, user_id=world[who], task_id=world["task"],
                         created_by=world["boss"]["id"]))
    db.commit()
    db.close()


def test_week_says_hours_missing_only_for_its_own_days(client, world):
    today = api_today()
    cur = svc.week_start_of(today)
    prev = cur - timedelta(days=7)
    hours(world, "ana", today, 4)
    _place(world, "ana", today)
    assert not _week(client, world)["hours_missing"]
    _place(world, "bob", prev + timedelta(days=6))  # последний день прошлой недели
    assert not _week(client, world)["hours_missing"]
    assert _week(client, world, prev)["hours_missing"]
    _place(world, "bob", today)
    assert _week(client, world)["hours_missing"]


def test_week_says_hours_without_rate_but_not_for_managers(client, world):
    today = api_today()
    hours(world, "ana", today, 4)
    db = SessionLocal()
    db.add(WorkEntry(user_id=world["boss"]["id"], task_id=world["task"], work_date=today,
                     hours=D(3), rate_snapshot=D(0), entered_by=world["boss"]["id"]))
    db.commit()
    db.close()
    assert not _week(client, world)["zero_rate"]
    hours(world, "bob", today, 2, rate=0)
    assert _week(client, world)["zero_rate"]
    assert not _week(client, world, today - timedelta(days=7))["zero_rate"]


def test_week_says_hours_of_a_person_with_no_rate_at_all(client, world):
    today = api_today()
    db = SessionLocal()
    db.get(User, world["bob"]).hourly_rate = D(0)  # ставки не было никогда
    db.commit()
    db.close()
    hours(world, "bob", today, 8, rate=0)
    assert _week(client, world)["zero_rate"]


# ---------- Дни, из которых сложилась неделя (доска #77) ----------

# Неделя на стыке месяцев, целиком в прошлом: пн 30.11 — вс 6.12.2026.
SPLIT = date(2026, 11, 30)


def _job(w, title, field=None):
    """Ещё одна работа (с полем); возвращает world с этой работой вместо прежней."""
    db = SessionLocal()
    client_id = db.query(Client.id).limit(1).scalar()
    task = Task(title=title, client_id=client_id, created_by=w["boss"]["id"])
    if field:
        task.locations.append(Location(client_id=client_id, name=field))
    db.add(task)
    db.commit()
    other = dict(w, task=task.id)
    db.close()
    return other


def _ana_week(w, day):
    db = SessionLocal()
    try:
        return svc.worker_weeks(db, w["ana"], day)
    finally:
        db.close()


def test_week_days_add_up_to_the_cent(world):
    """7,25 ч × 13,33 €: по отдельности дни дали бы 289,92, а неделя — 289,93."""
    for i in (0, 1, 2):
        hours(world, "ana", SPLIT + timedelta(days=i), "7.25", "13.33")
    wk = _ana_week(world, SPLIT)
    assert [d["date"] for d in wk["days"]] == [SPLIT + timedelta(days=i) for i in (0, 1, 2)]
    assert [d["sum"] for d in wk["days"]] == [D("96.64"), D("96.64"), D("96.65")]
    assert sum(d["sum"] for d in wk["days"]) == wk["gross"] == D("289.93")
    assert sum(d["hours"] for d in wk["days"]) == wk["hours"] == D("21.75")
    assert wk["amount"] == D("289.93")


def test_week_days_jobs_rates_month_boundary_and_leftover(world):
    watering = _job(world, "Riego", "Campo 3")
    hours(world, "ana", SPLIT, 8)                          # пн 30.11
    hours(world, "ana", SPLIT + timedelta(days=2), 4, 9)   # ср 2.12, две работы
    hours(watering, "ana", SPLIT + timedelta(days=2), "3.25", 9)
    hours(world, "ana", SPLIT + timedelta(days=5), 6, 0)   # сб: без ставки
    hours(world, "ana", SPLIT + timedelta(days=4), 0)      # «не был» — дня нет
    hours(world, "bob", SPLIT, 5)                          # чужое не попадает
    advance(world, "ana", SPLIT + timedelta(days=1), 50)
    payout(world, "ana", 40, day=SPLIT + timedelta(days=6), for_week=SPLIT)
    wk = _ana_week(world, SPLIT + timedelta(days=6))
    assert [(d["date"].isoformat(), d["hours"], d["sum"]) for d in wk["days"]] == [
        ("2026-11-30", D(8), D(80)), ("2026-12-02", D("7.25"), D("65.25")),
        ("2026-12-05", D(6), D(0))]
    assert wk["days"][1]["parts"] == [
        {"title": "Poda", "place": None, "hours": D(4), "rate": D(9)},
        {"title": "Riego", "place": "Campo 3", "hours": D("3.25"), "rate": D(9)}]
    assert [p["rate"] for p in wk["days"][2]["parts"]] == [D(0)]
    assert sum(d["sum"] for d in wk["days"]) == wk["gross"] == D("145.25")
    # строки на экране: заработано − аванс − уже отдали = крупная сумма
    assert wk["gross"] - wk["advances"] - 40 == wk["amount"] == D("55.25")


def test_week_days_of_a_week_starting_on_sunday(world):
    db = SessionLocal()
    svc.set_week_start(db, 6, world["boss"]["id"])
    db.close()
    sunday = SPLIT - timedelta(days=1)
    hours(world, "ana", sunday, 2)
    hours(world, "ana", sunday + timedelta(days=6), 3)   # суббота той же недели
    hours(world, "ana", sunday + timedelta(days=7), 4)   # уже следующая
    wk = _ana_week(world, SPLIT)
    assert wk["week_start"] == sunday
    assert [(d["date"], d["hours"]) for d in wk["days"]] == [
        (sunday, D(2)), (sunday + timedelta(days=6), D(3))]
    assert sum(d["sum"] for d in wk["days"]) == wk["gross"] == D(50)


def test_week_days_in_api_each_person_gets_their_own(client, world):
    cur = svc.week_start_of(api_today())
    last = cur - timedelta(days=7)
    hours(world, "ana", last, 8)
    hours(_job(world, "Secreto"), "bob", last, 5)
    mine = client.get(f"/api/me/money?week={last}",
                      headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)}).json()["week"]
    assert [(d["date"], D(d["hours"]), D(d["sum"])) for d in mine["days"]] == [
        (last.isoformat(), 8, 80)]
    assert [p["title"] for d in mine["days"] for p in d["parts"]] == ["Poda"]
    boss = init_for(world["boss"])
    rows = {x["user_id"]: x for x in
            client.get(f"/api/payroll/weeks?week={last}", headers=boss).json()["rows"]}
    assert [D(d["sum"]) for d in rows[world["ana"]]["days"]] == [80]
    assert [p["title"] for d in rows[world["bob"]]["days"] for p in d["parts"]] == ["Secreto"]
    assert rows[world["boss"]["id"]]["days"] == []
    card = client.get(f"/api/users/{world['ana']}/summary?week={last}", headers=boss).json()
    assert [(d["date"], D(d["sum"])) for d in card["week"]["days"]] == [(last.isoformat(), 80)]
    # в пустой неделе дней нет
    empty = client.get(f"/api/payroll/weeks?week={last - timedelta(days=7)}",
                       headers=boss).json()["rows"]
    assert all(x["days"] == [] for x in empty)


def test_week_advance_line_takes_only_what_came_out_of_its_days(monday_again):
    """Первый день недели сменили после аванса: его остаток показан у новой недели, но из
    её дней не вычтен — строки «аванс» и «отдали» не должны выдумывать долг."""
    w = monday_again
    old_day, new_day = date(2026, 11, 20), date(2026, 11, 29)   # пт и вс
    hours(w, "ana", old_day, 8)
    hours(w, "ana", new_day, 8)
    advance(w, "ana", date(2026, 11, 30), 50)
    db = SessionLocal()
    svc.set_week_start(db, 6, w["boss"]["id"])
    data = svc.weekly_by_user(db, date(2026, 12, 2), 6, [w["ana"]])[w["ana"]]
    db.close()
    for start in (date(2026, 11, 15), new_day):
        wk = svc.person_week(data, start)
        given = wk["gross"] - wk["advance_netted"] - wk["amount"]
        assert wk["state"] == "due" and given >= 0, (start, wk)
    wk = svc.person_week(data, new_day)
    assert (wk["gross"], wk["advance_netted"], wk["amount"]) == (80, 0, 80)
    assert wk["advances"] == 50   # остаток по-прежнему числится за этой неделей

