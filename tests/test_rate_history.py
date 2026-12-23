"""Ставка по дням и часы по 0 € (доска #44, аудит #41, находки 1, 6, 29).

Ставка действует с даты: часы за любой день считаются по ставке того дня, когда бы их
ни внесли. Уже записанные часы смена ставки не трогает; часы по 0 € пересчитывает только
руководитель, отдельным действием, увидев цифры.
"""
import threading
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    AccessRequest,
    Advance,
    AuditLog,
    Client,
    DayAssignment,
    Payout,
    Task,
    TaskAssignment,
    User,
    UserRate,
    WorkEntry,
)
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager

TODAY = today_local()
TG_ANA = 244001


def D(x) -> Decimal:
    return Decimal(str(x))


def ago(days: int):
    return TODAY - timedelta(days=days)


@pytest.fixture()
def world(client, fresh_db):
    """Ана: ставка 10 €. Zoe: ставки нет."""
    db = SessionLocal()
    for model in (AuditLog, Payout, Advance, WorkEntry, DayAssignment, TaskAssignment,
                  UserRate, Task, Client, AccessRequest, User):
        db.query(model).delete()
    db.commit()
    db.close()
    boss = seed_manager()
    db = SessionLocal()
    ana = User(name="Ana", hourly_rate=D(10), is_active=True, tg_id=TG_ANA)
    zoe = User(name="Zoe", hourly_rate=D(0), is_active=True)
    cl = Client(name="Finca")
    db.add_all([ana, zoe, cl])
    db.commit()
    task = Task(title="Poda", client_id=cl.id, created_by=boss["id"], status="active")
    db.add(task)
    db.commit()
    w = {"boss": boss, "ana": ana.id, "zoe": zoe.id, "task": task.id}
    db.close()
    return w


def write(client, w, who, day, hours):
    """Руководитель записывает часы человеку за день."""
    r = client.post("/api/day/person-hours", headers=init_for(w["boss"]), json={
        "work_date": day.isoformat(), "task_id": w["task"], "user_id": w[who],
        "hours": str(hours)})
    assert r.status_code == 200, r.text


def patch(client, w, who, **body):
    return client.patch(f"/api/users/{w[who]}", headers=init_for(w["boss"]), json=body)


def set_rate(client, w, who, rate, since=None):
    body = {"hourly_rate": str(rate)}
    if since is not None:
        body["rate_from"] = since.isoformat()
    r = patch(client, w, who, **body)
    assert r.status_code == 200, r.text
    return r.json()


def rates_of(w, who) -> dict:
    """{дата записи часов: снимок ставки}."""
    db = SessionLocal()
    rows = db.query(WorkEntry).filter(WorkEntry.user_id == w[who]).all()
    out = {e.work_date: D(e.rate_snapshot) for e in rows}
    db.close()
    return out


def summary(client, w, who):
    r = client.get(f"/api/users/{w[who]}/summary", headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text
    return r.json()


def recalc(client, w, who, hours, amount):
    return client.post(f"/api/users/{w[who]}/recalc-zero-rate", headers=init_for(w["boss"]),
                       json={"hours": str(hours), "amount": str(amount)})


# ---------- находка 6: ставка дня ----------

def test_past_day_entered_after_raise_uses_that_days_rate(client, world):
    set_rate(client, world, "ana", 15)
    write(client, world, "ana", ago(3), 8)   # до повышения
    write(client, world, "ana", TODAY, 8)
    assert rates_of(world, "ana") == {ago(3): D(10), TODAY: D(15)}
    assert D(summary(client, world, "ana")["to_pay_period"]) == D(200)


def test_every_way_of_writing_hours_uses_the_days_rate(client, world):
    set_rate(client, world, "ana", 15, since=ago(2))
    r = client.post(f"/api/tasks/{world['task']}/assignments", headers=init_for(world["boss"]),
                    json={"user_id": world["ana"]})
    assert r.status_code == 200, r.text
    r = client.post("/work-entries", headers=init_for(world["boss"]), json={
        "task_id": world["task"], "user_id": world["ana"], "work_date": ago(5).isoformat(),
        "hours": "1"})
    assert r.status_code == 201, r.text
    write(client, world, "ana", ago(4), 2)
    r = client.post("/api/day/assign", headers=init_for(world["boss"]), json={
        "work_date": ago(1).isoformat(), "task_id": world["task"], "user_ids": [world["ana"]]})
    assert r.status_code == 200, r.text
    r = client.post("/api/day/hours", headers=init_for(world["boss"]), json={
        "work_date": ago(1).isoformat(), "task_id": world["task"], "hours": "3"})
    assert r.status_code == 200, r.text
    assert rates_of(world, "ana") == {ago(5): D(10), ago(4): D(10), ago(1): D(15)}


def test_backdated_rate_starts_on_the_chosen_day_and_keeps_recorded_hours(client, world):
    write(client, world, "ana", ago(6), 8)
    user = set_rate(client, world, "ana", 12, since=ago(4))
    assert D(user["hourly_rate"]) == D(12)
    write(client, world, "ana", ago(5), 1)
    write(client, world, "ana", ago(4), 1)
    assert rates_of(world, "ana") == {ago(6): D(10), ago(5): D(10), ago(4): D(12)}


def test_later_correction_replaces_the_rate_from_that_day(client, world):
    set_rate(client, world, "ana", 100)          # опечатка
    set_rate(client, world, "ana", 11)           # исправили в тот же день
    write(client, world, "ana", TODAY, 1)
    write(client, world, "ana", ago(1), 1)
    assert rates_of(world, "ana") == {TODAY: D(11), ago(1): D(10)}
    set_rate(client, world, "ana", 9, since=ago(10))  # «с тех пор 9»
    write(client, world, "ana", ago(2), 1)
    write(client, world, "ana", ago(11), 1)
    got = rates_of(world, "ana")
    assert (got[ago(2)], got[ago(11)]) == (D(9), D(10))


def test_saving_the_card_without_changing_the_rate_adds_no_history(client, world):
    set_rate(client, world, "ana", 10, since=TODAY)
    set_rate(client, world, "ana", "10.00", since=ago(3))
    db = SessionLocal()
    assert db.query(UserRate).count() == 0
    db.close()


@pytest.mark.parametrize("since, code", [
    (TODAY + timedelta(days=1), "err_rate_future"),
    (TODAY - timedelta(days=181), "err_date_too_old"),
])
def test_rate_date_is_limited(client, world, since, code):
    r = patch(client, world, "ana", hourly_rate="12", rate_from=since.isoformat())
    assert r.status_code == 409, r.text
    assert D(summary(client, world, "ana")["rate"]) == D(10)


def test_rate_change_is_audited_with_its_date(client, world):
    set_rate(client, world, "ana", 12, since=ago(2))
    db = SessionLocal()
    log = db.query(AuditLog).filter(AuditLog.field == "hourly_rate").one()
    assert (D(log.old_value), D(log.new_value)) == (D(10), D(12))
    assert ago(2).isoformat() in log.reason
    db.close()


# ---------- находки 1 и 29: нет ставки ----------

def test_rate_cannot_be_wiped_to_zero(client, world):
    r = patch(client, world, "ana", hourly_rate="0")
    assert r.status_code == 400, r.text
    assert D(summary(client, world, "ana")["rate"]) == D(10)
    # у кого ставки нет, «0» ничего не меняет и не мешает поправить имя
    r = patch(client, world, "zoe", hourly_rate="0", name="Zoe M")
    assert r.status_code == 200, r.text


def test_missing_rate_is_shown(client, world):
    write(client, world, "zoe", ago(1), 8)
    s = summary(client, world, "zoe")
    assert s["rate_missing"] is True
    assert (D(s["zero_hours"]), s["zero_amount"]) == (D(8), None)
    assert summary(client, world, "ana")["rate_missing"] is False
    day = client.get("/api/day", headers=init_for(world["boss"])).json()
    flags = {c["user_id"]: c["no_rate"] for c in day["crew"]}
    assert flags[world["zoe"]] is True and flags[world["ana"]] is False


def test_first_rate_covers_earlier_days_and_zero_hours_wait_for_the_button(client, world):
    write(client, world, "zoe", ago(3), 8)
    set_rate(client, world, "zoe", 12)
    # уже записанное не меняется само
    assert rates_of(world, "zoe") == {ago(3): D(0)}
    write(client, world, "zoe", ago(2), "7.5")
    assert rates_of(world, "zoe")[ago(2)] == D(12)
    s = summary(client, world, "zoe")
    assert (D(s["zero_hours"]), D(s["zero_amount"])) == (D(8), D(96))
    assert D(s["to_pay_period"]) == D(90)
    money = client.get("/api/payroll/weeks", headers=init_for(world["boss"])).json()
    row = next(r for r in money["rows"] if r["user_id"] == world["zoe"])
    assert D(row["zero_hours"]) == D(8) and row["open"]

    r = recalc(client, world, "zoe", 8, 96)
    assert r.status_code == 200, r.text
    assert rates_of(world, "zoe")[ago(3)] == D(12)
    s = summary(client, world, "zoe")
    assert (D(s["zero_hours"]), D(s["to_pay_period"])) == (D(0), D(186))
    db = SessionLocal()
    log = db.query(AuditLog).filter(AuditLog.field == "rate_snapshot").one()
    assert (D(log.old_value), D(log.new_value)) == (D(0), D(12))
    db.close()
    # второе нажатие ничего не меняет
    assert recalc(client, world, "zoe", 8, 96).status_code == 409


def test_recalc_uses_each_days_rate(client, world):
    write(client, world, "zoe", ago(5), 2)
    write(client, world, "zoe", ago(1), 2)
    set_rate(client, world, "zoe", 10)
    set_rate(client, world, "zoe", 20, since=ago(2))
    s = summary(client, world, "zoe")
    assert (D(s["zero_hours"]), D(s["zero_amount"])) == (D(4), D(60))
    assert recalc(client, world, "zoe", 4, 60).status_code == 200
    assert rates_of(world, "zoe") == {ago(5): D(10), ago(1): D(20)}


def test_recalc_refuses_stale_numbers(client, world):
    write(client, world, "zoe", ago(3), 8)
    set_rate(client, world, "zoe", 12)
    before = rates_of(world, "zoe")
    assert recalc(client, world, "zoe", 8, 80).status_code == 409
    assert recalc(client, world, "zoe", 7, 96).status_code == 409
    assert rates_of(world, "zoe") == before


def test_recalc_without_a_rate_is_refused(client, world):
    write(client, world, "zoe", ago(3), 8)
    assert recalc(client, world, "zoe", 8, 0).status_code == 409


def test_recalc_is_for_the_manager_only(client, world):
    r = client.post(f"/api/users/{world['ana']}/recalc-zero-rate",
                    headers={"X-Telegram-Init-Data": make_init_data(TG_ANA)},
                    json={"hours": "1", "amount": "1"})
    assert r.status_code == 403, r.text


def test_recalculated_hours_add_to_debt_after_a_payout(client, world):
    """Часы по 0 € в уже рассчитанном периоде после пересчёта становятся долгом."""
    write(client, world, "zoe", ago(3), 8)
    r = client.post("/api/payroll/close", headers=init_for(world["boss"]),
                    json={"period_end": TODAY.isoformat()})
    assert r.status_code == 200, r.text
    set_rate(client, world, "zoe", 12)
    s = summary(client, world, "zoe")
    assert (D(s["zero_hours"]), D(s["zero_amount"])) == (D(8), D(96))
    assert recalc(client, world, "zoe", 8, 96).status_code == 200
    assert D(summary(client, world, "zoe")["to_pay_period"]) == D(96)


def test_bot_approval_asks_the_manager_for_a_rate(client, world, fake_telegram, monkeypatch):
    import app.bot.router as router_mod
    monkeypatch.setattr(router_mod, "mini_app_url", lambda: "https://example.org/app")
    db = SessionLocal()
    req = AccessRequest(tg_id=244999, name="Иван", phone="+34600000000")
    db.add(req)
    db.commit()
    req_id = req.id
    db.close()
    fake_telegram.sent.clear()
    r = client.post("/bot/webhook", headers={"X-Telegram-Bot-Api-Secret-Token": "test"}, json={
        "callback_query": {"id": "1", "data": f"acc:approve:{req_id}",
                           "from": {"id": 100000 + world["boss"]["id"]}}})
    assert r.status_code == 200
    db = SessionLocal()
    ivan = db.query(User).filter(User.tg_id == 244999).one()
    ivan_id = ivan.id
    db.close()
    to_boss = [s for s in fake_telegram.sent if s[0] == 100000 + world["boss"]["id"]]
    assert len(to_boss) == 1
    _, text, markup = to_boss[0]
    assert "Иван" in text and "ставк" in text.lower()
    assert markup["inline_keyboard"][0][0]["web_app"]["url"] == (
        f"https://example.org/app?rate={ivan_id}")


# ---------- ревью: опечатка, перенос даты, копейка, два телефона ----------

def test_mistyped_first_rate_fixed_the_same_day_covers_past_days(client, world):
    set_rate(client, world, "zoe", 120)   # опечатка
    set_rate(client, world, "zoe", 12)    # сразу исправили
    write(client, world, "zoe", ago(1), 8)
    assert rates_of(world, "zoe") == {ago(1): D(12)}


def test_mistyped_rate_of_a_person_added_today_covers_past_days(client, world):
    r = client.post("/api/users", headers=init_for(world["boss"]),
                    json={"name": "New", "hourly_rate": "120"})
    assert r.status_code == 200, r.text
    world["new"] = r.json()["id"]
    set_rate(client, world, "new", 12)
    write(client, world, "new", ago(1), 8)
    assert rates_of(world, "new") == {ago(1): D(12)}


def test_start_date_of_a_rate_can_be_moved_later(client, world):
    set_rate(client, world, "ana", 15, since=ago(10))   # не тот день
    set_rate(client, world, "ana", 15, since=ago(2))
    write(client, world, "ana", ago(5), 1)
    write(client, world, "ana", ago(2), 1)
    assert rates_of(world, "ana") == {ago(5): D(10), ago(2): D(15)}
    set_rate(client, world, "ana", 15, since=TODAY)
    write(client, world, "ana", ago(1), 1)
    assert rates_of(world, "ana")[ago(1)] == D(10)


@pytest.mark.parametrize("hours, rate", [("0.5", "10.05"), ("0.5", "9.95"), ("2.5", "11.11")])
def test_shown_sum_is_exactly_what_the_debt_grows_by(client, world, hours, rate):
    write(client, world, "zoe", ago(1), hours)
    set_rate(client, world, "zoe", rate)
    s = summary(client, world, "zoe")
    before = D(s["to_pay_period"])
    assert recalc(client, world, "zoe", s["zero_hours"], s["zero_amount"]).status_code == 200
    assert D(summary(client, world, "zoe")["to_pay_period"]) - before == D(s["zero_amount"])


def test_two_phones_changing_the_rate_at_once(client, world):
    barrier = threading.Barrier(2)
    codes = []

    def change(rate):
        barrier.wait()
        codes.append(patch(client, world, "ana", hourly_rate=rate).status_code)

    threads = [threading.Thread(target=change, args=(r,)) for r in ("11", "12")]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    assert codes == [200, 200]
    db = SessionLocal()
    assert db.query(UserRate).count() == 2  # прежняя и одна сегодняшняя
    db.close()


def test_mistyped_backdated_rate_fixed_the_same_day_keeps_its_date(client, world):
    set_rate(client, world, "ana", 150, since=ago(10))  # хотел 15
    assert summary(client, world, "ana")["rate_today_from"] == ago(10).isoformat()
    set_rate(client, world, "ana", 15)                  # дату не назвал
    write(client, world, "ana", ago(5), 8)
    write(client, world, "ana", ago(11), 8)
    assert rates_of(world, "ana") == {ago(5): D(15), ago(11): D(10)}


def test_named_date_is_obeyed_on_the_day_another_rate_was_entered(client, world):
    """Ревью: «12 с такого-то», следом «15 с сегодня» — 15 не уходит в прошлые дни."""
    set_rate(client, world, "ana", 12, since=ago(20))
    set_rate(client, world, "ana", 15, since=TODAY)
    for day in (ago(25), ago(5), TODAY):
        write(client, world, "ana", day, 1)
    assert rates_of(world, "ana") == {ago(25): D(10), ago(5): D(12), TODAY: D(15)}


def test_raise_from_today_right_after_the_first_rate(client, world):
    assert summary(client, world, "zoe")["rate_today_from"] is None
    set_rate(client, world, "zoe", 10)
    assert summary(client, world, "zoe")["rate_today_from"] == "all"
    set_rate(client, world, "zoe", 12, since=TODAY)
    write(client, world, "zoe", ago(5), 1)
    write(client, world, "zoe", TODAY, 1)
    assert rates_of(world, "zoe") == {ago(5): D(10), TODAY: D(12)}
