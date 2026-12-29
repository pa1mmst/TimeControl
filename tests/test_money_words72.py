"""Доска #72: за неделю отдавать нечего — это «выплачено», был аванс или нет.

Деньги считаются как раньше; проверяется, что называет каждое сочетание аванса и выплат.
"""
from datetime import datetime, timedelta

import pytest

from app.db import SessionLocal
from app.models import Advance, AuditLog, DayAssignment, Payout, Task, TaskStatus, WorkEntry
from app.services import payroll as svc
from tests import test_weekly_pay
from tests.conftest import init_for, make_init_data
from tests.test_weekly_pay import (
    MON,
    TG_ANA,
    TODAY,
    D,
    advance,
    api_today,
    hours,
    payout,
    weeks,
)

world = test_weekly_pay.world  # фикстура
PREV = MON - timedelta(days=7)


def advance_later(w, day, amount):
    """Аванс, записанный после выплаты: порядок записи берётся из журнала."""
    db = SessionLocal()
    row = Advance(user_id=w["ana"], date=day, amount=D(amount), created_by=w["boss"]["id"])
    db.add(row)
    db.flush()
    db.add(AuditLog(actor_id=w["boss"]["id"], entity="advances", entity_id=row.id,
                    field="created", created_at=datetime.combine(max(day, TODAY), datetime.min.time())
                    + timedelta(hours=18)))
    db.commit()
    db.close()


def shown(w, start=MON):
    data, _ = weeks(w, "ana")
    return svc.person_week(data, start)


def words(p):
    return p["state"], p["amount"], p["by_advance"], p["over"]


def test_advance_less_than_earned_is_still_to_give(world):
    hours(world, "ana", MON, 10)
    advance(world, "ana", MON, 20)
    p = shown(world)
    assert words(p)[:2] == ("due", D(80))
    assert not p["all_paid"]


def test_advance_and_the_rest_paid_is_paid_in_full(world):
    hours(world, "ana", MON, 10)
    advance(world, "ana", MON, 20)
    payout(world, "ana", 80)
    p = shown(world)
    assert words(p) == ("paid", D(100), D(20), D(0))
    assert p["all_paid"]


def test_paid_without_any_advance_has_no_advance_line(world):
    hours(world, "ana", MON, 10)
    payout(world, "ana", 100)
    p = shown(world)
    assert words(p) == ("paid", D(100), D(0), D(0))
    assert p["all_paid"]


def test_advance_equal_to_earned_is_paid(world):
    hours(world, "ana", MON, 10)
    advance(world, "ana", MON, 100)
    p = shown(world)
    assert words(p) == ("paid", D(100), D(100), D(0))
    assert p["all_paid"]


def test_advance_over_earned_is_paid_and_names_the_excess(world):
    hours(world, "ana", MON, "6.4")
    advance(world, "ana", MON, 450)
    p = shown(world)
    assert words(p) == ("paid", D(64), D(64), D(386))
    assert (p["all_paid"], p["ahead"]) == (True, D(386))


def test_owner_case_other_weeks_paid_after_a_big_advance(world):
    """Доска #72: аванс 450 € при заработке 64 €, остальные недели выплачены."""
    hours(world, "ana", PREV, 50)          # 500
    hours(world, "ana", MON, "6.4")        # 64
    advance(world, "ana", MON, 450)
    payout(world, "ana", 114)
    data, _ = weeks(world, "ana")
    assert data["owed"] == D(0)
    assert words(svc.person_week(data, MON)) == ("paid", D(64), D(64), D(386))
    # Остаток аванса пошёл в прошлую неделю: там он тоже назван.
    assert words(svc.person_week(data, PREV)) == ("paid", D(500), D(386), D(0))
    assert svc.person_week(data, MON)["all_paid"]
    assert [(c["state"], c["sum"]) for c in svc.calendar_of([data])] == [
        ("paid", D(500)), ("paid", D(64))]


def test_week_covered_only_by_an_earlier_advance_is_paid(world):
    advance(world, "ana", PREV, 150)
    hours(world, "ana", MON, 10)
    data, _ = weeks(world, "ana")
    assert words(svc.person_week(data, MON)) == ("paid", D(100), D(100), D(0))
    # Неделя без часов: выдали один аванс.
    assert words(svc.person_week(data, PREV)) == ("paid", D(150), D(0), D(150))


def test_advance_after_the_payment_keeps_the_week_paid(world):
    hours(world, "ana", MON, 10)
    payout(world, "ana", 100, for_week=MON)
    advance_later(world, MON, 30)
    p = shown(world)
    # Неделю уже отдали деньгами: поздний аванс её не оплачивал, он весь вперёд.
    assert words(p) == ("paid", D(100), D(0), D(0))
    assert (p["all_paid"], p["ahead"]) == (True, D(30))


def test_big_advance_after_the_week_was_paid_does_not_claim_the_week(world):
    hours(world, "ana", MON, 10)
    payout(world, "ana", 100, for_week=MON)
    advance_later(world, MON, 150)
    p = shown(world)
    assert words(p) == ("paid", D(100), D(0), D(50))
    assert p["ahead"] == D(150)


def test_advance_after_part_of_the_week_was_paid_covers_only_the_rest(world):
    hours(world, "ana", MON, 10)
    payout(world, "ana", 50, for_week=MON)
    advance_later(world, MON, 80)
    assert words(shown(world)) == ("paid", D(100), D(50), D(0))


THU = 3  # первый день недели — четверг


def test_week_start_change_does_not_turn_paid_money_into_advance(world):
    """Выплата за неделю пн–вс, потом неделя с четверга: деньги остаются у своих дней."""
    friday = MON + timedelta(days=4)
    hours(world, "ana", friday, 10)
    payout(world, "ana", 100, day=friday, for_week=MON)
    advance_later(world, friday, 30)
    _, by = weeks(world, "ana", today=MON + timedelta(days=6), ws=THU)
    assert by[MON + timedelta(days=3)]["by_advance"] == D(0)


def test_week_start_change_keeps_the_advance_line_on_its_days(world):
    """Вторник закрыт авансом, пятница — деньгами: после смены это разные недели."""
    tuesday, friday = MON + timedelta(days=1), MON + timedelta(days=4)
    hours(world, "ana", tuesday, 10)
    hours(world, "ana", friday, 10)
    advance(world, "ana", tuesday, 100)
    payout(world, "ana", 100, day=friday, for_week=MON)
    _, by = weeks(world, "ana", today=MON + timedelta(days=6), ws=THU)
    assert by[MON - timedelta(days=4)]["by_advance"] == D(100)
    assert by[MON + timedelta(days=3)]["by_advance"] == D(0)


def test_old_close_that_could_not_be_marked_reads_as_paid(world):
    """Расчёты до доски #27 «Деньги» не числят неотданными — и неделя не «не отмечена»."""
    hours(world, "ana", PREV - timedelta(days=35), 10)
    payout(world, "ana", 100, paid=False, day=PREV - timedelta(days=28))
    hours(world, "ana", MON, 10)
    payout(world, "ana", 100, day=MON + timedelta(days=1))
    data, by = weeks(world, "ana")
    old = svc.week_start_of(PREV - timedelta(days=35))
    assert by[old]["status"] == "paid"
    assert svc.person_week(data, MON)["all_paid"]


def test_part_paid_with_advance_is_still_to_give(world):
    hours(world, "ana", MON, 10)
    advance(world, "ana", MON, 20)
    payout(world, "ana", 50)
    p = shown(world)
    assert words(p)[:2] == ("due", D(30))
    assert not p["all_paid"]


def test_paid_week_with_an_older_week_still_due_is_not_all_paid(world):
    hours(world, "ana", PREV, 10)
    hours(world, "ana", MON, 10)
    advance(world, "ana", MON, 100)
    p = shown(world)
    assert p["state"] == "paid" and not p["all_paid"]


def test_closed_but_not_given_is_not_all_paid(world):
    """Расчёт закрыт без «Выплачено»: деньги ещё не отданы, что бы ни говорил счёт."""
    hours(world, "ana", MON, 10)
    payout(world, "ana", 100, paid=False)
    p = shown(world)
    assert p["state"] == "settled" and not p["all_paid"]


def test_nothing_recorded_is_not_marked_all_paid(world):
    db = SessionLocal()
    try:
        data = svc.weekly_by_user(db, MON, 0, [world["ana"]])
    finally:
        db.close()
    assert not data
    assert not svc.person_week(svc._empty_weekly(MON), MON)["all_paid"]


def test_api_says_all_paid_to_manager_and_worker_and_cancel_takes_it_back(client, world):
    cur = svc.week_start_of(api_today())
    hours(world, "ana", cur - timedelta(days=7), 10)
    hours(world, "ana", cur, 4)
    boss = init_for(world["boss"])
    me = {"X-Telegram-Init-Data": make_init_data(TG_ANA)}
    ana = str(world["ana"])

    def views():
        body = client.get("/api/payroll/weeks", headers=boss).json()
        row = next(x for x in body["rows"] if x["user_id"] == world["ana"])
        row["calendar"] = body["calendar"]
        mine = client.get("/api/me/money", headers=me).json()["week"]
        card = client.get(f"/api/users/{ana}/summary", headers=boss).json()["week"]
        return row, mine, card

    r = client.post("/api/payroll/advances", headers=boss, json={
        "user_id": world["ana"], "amount": "150", "date": cur.isoformat(),
        "created_by": world["boss"]["id"]})
    assert r.status_code in (200, 201), r.text
    for view in views():
        assert (view["state"], view["all_paid"]) == ("paid", True)
        assert D(view["over"]) == D(view["advances"]) - D(view["by_advance"])
        assert {c["state"] for c in view["calendar"]} == {"paid"}
    client.post(f"/api/payroll/advances/{r.json()['id']}/cancel", headers=boss)
    for view in views():
        assert (view["state"], view["all_paid"]) == ("due", False)


def test_api_names_hours_not_recorded_beside_all_paid(client, world):
    cur = svc.week_start_of(api_today())
    hours(world, "ana", cur - timedelta(days=7), 10)
    payout(world, "ana", 100, day=api_today())
    boss = init_for(world["boss"])
    me = {"X-Telegram-Init-Data": make_init_data(TG_ANA)}

    def flags():
        row = next(x for x in client.get("/api/payroll/weeks", headers=boss).json()["rows"]
                   if x["user_id"] == world["ana"])
        mine = client.get("/api/me/money", headers=me).json()["week"]
        return [(v["all_paid"], v["unrecorded"]) for v in (row, mine)]

    assert flags() == [(True, False)] * 2
    db = SessionLocal()
    db.get(Task, world["task"]).status = TaskStatus.active
    db.add(DayAssignment(work_date=cur - timedelta(days=1), user_id=world["ana"],
                         task_id=world["task"], created_by=world["boss"]["id"]))
    db.commit()
    db.close()
    assert flags() == [(True, True)] * 2


def test_api_hours_without_rate_are_not_all_paid(client, world):
    cur = svc.week_start_of(api_today())
    hours(world, "ana", cur, 4)
    hours(world, "ana", cur - timedelta(days=1), 3, 0)
    payout(world, "ana", 40, day=api_today())
    boss = init_for(world["boss"])
    row = next(x for x in client.get("/api/payroll/weeks", headers=boss).json()["rows"]
               if x["user_id"] == world["ana"])
    mine = client.get("/api/me/money",
                      headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)}).json()["week"]
    assert (row["all_paid"], mine["all_paid"]) == (False, False)


def three_paid_weeks(client, w, paid="300"):
    """Три прошлые недели по 100 €, отданы без выбора недели («Выплатить всё» или часть)."""
    cur = svc.week_start_of(api_today())
    starts = [cur - timedelta(days=7 * n) for n in (3, 2, 1)]
    for day in starts:
        hours(w, "ana", day, 10)
    r = client.post("/api/payroll/pay", headers=init_for(w["boss"]), json={
        "amounts": {str(w["ana"]): paid}, "expected": {str(w["ana"]): "300.00"}})
    assert r.status_code == 200, r.text
    return cur, starts


def give(client, w, amount, day):
    r = client.post("/api/payroll/advances", headers=init_for(w["boss"]), json={
        "user_id": w["ana"], "amount": amount, "date": day.isoformat(),
        "created_by": w["boss"]["id"]})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def api_week(client, w, start):
    body = client.get(f"/api/payroll/weeks?week={start.isoformat()}",
                      headers=init_for(w["boss"])).json()
    row = next(x for x in body["rows"] if x["user_id"] == w["ana"])
    mine = client.get(f"/api/me/money?week={start.isoformat()}",
                      headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)}).json()["week"]
    assert (row["state"], row["by_advance"]) == (mine["state"], mine["by_advance"])
    return row


def by_advance(client, w, starts):
    return [D(api_week(client, w, s)["by_advance"]) for s in starts]


@pytest.mark.parametrize("amount", ["50", "250"])
def test_advance_after_pay_all_does_not_relabel_cash_weeks(client, world, amount):
    cur, starts = three_paid_weeks(client, world)
    give(client, world, amount, api_today())
    assert by_advance(client, world, starts) == [0, 0, 0]
    assert D(api_week(client, world, cur)["over"]) == D(amount)


def test_late_advance_dated_in_a_paid_week_does_not_claim_it(client, world):
    _, starts = three_paid_weeks(client, world)
    give(client, world, "250", starts[1])
    assert by_advance(client, world, starts) == [0, 0, 0]


def test_hours_after_the_late_advance_are_the_ones_it_covers(client, world):
    cur, starts = three_paid_weeks(client, world)
    give(client, world, "250", api_today())
    hours(world, "ana", cur, 10, entered=api_today() + timedelta(days=1))
    assert by_advance(client, world, [*starts, cur]) == [0, 0, 0, 100]
    p = api_week(client, world, cur)
    assert (p["state"], D(p["over"])) == ("paid", D(150))


def test_part_payment_without_a_week_keeps_its_days_from_the_advance(client, world):
    """150 € из 300 — первая неделя и половина второй; аванс 100 € берёт остальное."""
    _, starts = three_paid_weeks(client, world, paid="150")
    give(client, world, "100", api_today())
    assert by_advance(client, world, starts)[:2] == [0, 50]
    last = api_week(client, world, starts[2])
    assert (last["state"], D(last["amount"])) == ("due", D(50))


def test_cancelled_late_advance_leaves_no_advance_words(client, world):
    cur, starts = three_paid_weeks(client, world)
    aid = give(client, world, "250", api_today())
    r = client.post(f"/api/payroll/advances/{aid}/cancel", headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    assert by_advance(client, world, [*starts, cur]) == [0, 0, 0, 0]
    assert api_week(client, world, starts[0])["all_paid"]


def test_advance_before_pay_all_still_counts(client, world):
    cur = svc.week_start_of(api_today())
    starts = [cur - timedelta(days=14), cur - timedelta(days=7)]
    for day in starts:
        hours(world, "ana", day, 10)
    give(client, world, "150", api_today())
    r = client.post("/api/payroll/pay", headers=init_for(world["boss"]), json={
        "amounts": {str(world["ana"]): "50"}, "expected": {str(world["ana"]): "50.00"}})
    assert r.status_code == 200, r.text
    assert by_advance(client, world, starts) == [100, 50]


def test_hours_added_to_a_paid_day_get_the_advance_not_a_later_cash_week(client, world):
    """После «Выплатить всё» дописали 1 ч в старый день: аванс берёт его, а не новые недели."""
    _, starts = three_paid_weeks(client, world)
    give(client, world, "250", api_today())
    db = SessionLocal()  # вторая запись того же дня — по другой работе
    first = db.get(Task, world["task"])
    other = Task(title="Riego", client_id=first.client_id, created_by=world["boss"]["id"])
    db.add(other)
    db.commit()
    second = {**world, "task": other.id}
    db.close()
    hours(second, "ana", starts[0], 1, entered=api_today() + timedelta(days=1))
    assert by_advance(client, world, starts) == [10, 0, 0]


def test_hours_corrected_on_a_paid_day_get_the_advance_not_a_later_cash_week(client, world):
    _, starts = three_paid_weeks(client, world)
    give(client, world, "250", api_today())
    db = SessionLocal()
    entry = db.query(WorkEntry).filter(WorkEntry.work_date == starts[0]).one()
    entry.hours = D(11)
    db.add(AuditLog(actor_id=world["boss"]["id"], entity="work_entries", entity_id=entry.id,
                    field="hours", old_value="10.00", new_value="11.00",
                    created_at=datetime.combine(api_today() + timedelta(days=1),
                                                datetime.min.time())))
    db.commit()
    db.close()
    assert by_advance(client, world, starts) == [10, 0, 0]


def test_hours_corrected_down_keep_the_earlier_advance_line(client, world):
    """Аванс 40 €, за неделю отдали 60 €, потом часы 10 → 5: из 50 € авансом всё те же 40 €."""
    cur = svc.week_start_of(api_today())
    start = cur - timedelta(days=7)
    hours(world, "ana", start, 10)
    give(client, world, "40", start)
    r = client.post("/api/payroll/pay", headers=init_for(world["boss"]), json={
        "amounts": {str(world["ana"]): "60"}, "expected": {str(world["ana"]): "60.00"},
        "week": start.isoformat()})
    assert r.status_code == 200, r.text
    db = SessionLocal()
    entry = db.query(WorkEntry).one()
    entry.hours = D(5)
    db.add(AuditLog(actor_id=world["boss"]["id"], entity="work_entries", entity_id=entry.id,
                    field="hours", old_value="10.00", new_value="5.00",
                    created_at=datetime.combine(api_today() + timedelta(days=1),
                                                datetime.min.time())))
    db.commit()
    db.close()
    p = api_week(client, world, start)
    assert (p["state"], D(p["amount"]), D(p["by_advance"])) == ("paid", D(50), D(40))


def correct_hours(w, day, new):
    """Поправили часы дня — так, как это пишет PATCH: запись и строка в журнале."""
    db = SessionLocal()
    entry = db.query(WorkEntry).filter(WorkEntry.work_date == day).one()
    old, entry.hours = entry.hours, D(new)
    db.add(AuditLog(actor_id=w["boss"]["id"], entity="work_entries", entity_id=entry.id,
                    field="hours", old_value=str(old), new_value=str(D(new)),
                    created_at=datetime.combine(api_today() + timedelta(days=1),
                                                datetime.min.time())))
    db.commit()
    db.close()


def test_correcting_one_week_down_does_not_relabel_another_paid_in_cash(client, world):
    cur = svc.week_start_of(api_today())
    first, second = cur - timedelta(days=14), cur - timedelta(days=7)
    hours(world, "ana", first, 10)
    hours(world, "ana", second, 10)
    give(client, world, "50", second)
    r = client.post("/api/payroll/pay", headers=init_for(world["boss"]), json={
        "amounts": {str(world["ana"]): "150"}, "expected": {str(world["ana"]): "150.00"}})
    assert r.status_code == 200, r.text
    correct_hours(world, second, 2)
    assert by_advance(client, world, [first, second]) == [0, 20]


def test_cash_left_over_after_a_correction_covers_new_hours_before_a_later_advance(client, world):
    cur = svc.week_start_of(api_today())
    start = cur - timedelta(days=7)
    hours(world, "ana", start, 10)
    payout(world, "ana", 100, day=start + timedelta(days=1))
    correct_hours(world, start, 5)
    hours(world, "ana", cur, 5, entered=api_today() + timedelta(days=2))
    db = SessionLocal()  # аванс записан ещё позже
    row = Advance(user_id=world["ana"], date=api_today(), amount=D(50),
                  created_by=world["boss"]["id"])
    db.add(row)
    db.flush()
    db.add(AuditLog(actor_id=world["boss"]["id"], entity="advances", entity_id=row.id,
                    field="created", created_at=datetime.combine(
                        api_today() + timedelta(days=3), datetime.min.time())))
    db.commit()
    db.close()
    assert by_advance(client, world, [start, cur]) == [0, 0]


def logged(entity, field, row_id, w, at):
    db = SessionLocal()
    db.add(AuditLog(actor_id=w["boss"]["id"], entity=entity, entity_id=row_id, field=field,
                    created_at=at))
    db.commit()
    db.close()


def test_two_advances_of_one_week_do_not_hold_the_same_hours_twice(world):
    """Аванс 200 € и ещё 50 €, часы среды записаны после обоих; потом две «Выплатить всё»."""
    first, second = MON - timedelta(days=14), MON - timedelta(days=7)

    def at(day, hour):
        return datetime.combine(day, datetime.min.time()) + timedelta(hours=hour)

    def give_at(day, amount):
        db = SessionLocal()
        row = Advance(user_id=world["ana"], date=day, amount=D(amount),
                      created_by=world["boss"]["id"])
        db.add(row)
        db.commit()
        row_id = row.id
        db.close()
        logged("advances", "created", row_id, world, at(day, 12))

    def pay_at(day, amount):
        payout(world, "ana", amount, day=day)
        db = SessionLocal()
        row_id = max(p.id for p in db.query(Payout))
        db.close()
        logged("payouts", "payment", row_id, world, at(day, 12))

    hours(world, "ana", first, 10)
    give_at(first, 200)
    give_at(first + timedelta(days=1), 50)
    hours(world, "ana", first + timedelta(days=2), 10)
    hours(world, "ana", second, 10)
    pay_at(second + timedelta(days=1), 50)
    assert weeks(world, "ana", today=second + timedelta(days=1))[1][second]["by_advance"] == D(50)
    hours(world, "ana", MON, 10)
    pay_at(MON + timedelta(days=1), 100)
    _, by = weeks(world, "ana")
    assert [by[s]["by_advance"] for s in (first, second, MON)] == [D(200), D(50), D(0)]
