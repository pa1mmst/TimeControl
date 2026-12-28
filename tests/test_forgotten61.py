"""Забытые часы (доска #61): видны, пока их не запишут; «часы записаны» — только у всех;
вечернее напоминание руководителю."""
from datetime import datetime, time, timedelta
from decimal import Decimal

import pytest

import app.bot.notifications as notif
from app.db import SessionLocal
from app.limits import MAX_BACKDATE_DAYS
from app.models import Client, Location, Setting, Task, TaskLocation, TaskStatus, User
from app.tz import TZ
from tests.conftest import seed_manager
from tests.test_ended import TODAY, _backdate, _entry, _hours, _person, _place, _req, _task, ago


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    with SessionLocal() as db:
        db.get(User, boss["id"]).tg_id = 100000 + boss["id"]
        cl = Client(name="Antonio")
        db.add(cl)
        db.commit()
        return {"tg": fake_telegram, "boss": boss, "client": cl.id}


def _day(client, w, days=0):
    return _req(client, w, "GET", f"/day?work_date={ago(days).isoformat()}")


def _late(client, w, task_id):
    """Дни, когда на работе нет часов: сколько дней назад -> чьих."""
    return {(TODAY - datetime.fromisoformat(d["date"]).date()).days:
            [p["user_id"] for p in j["people"]]
            for d in _day(client, w)["late"] for j in d["jobs"] if j["task_id"] == task_id}


def _quiet(client, w):
    return {j["task_id"] for j in _day(client, w)["quiet_jobs"]}


def _write(client, w, task_id, user_id, days, hours):
    return _req(client, w, "POST", "/day/person-hours", json={
        "work_date": ago(days).isoformat(), "task_id": task_id, "user_id": user_id, "hours": hours})


def _crew(w, title, *days, n=2, **kw):
    who = [_person(f"{title} {i}") for i in range(n)]
    job = _task(w, title, people=who, **kw)
    for d in days:
        for uid in who:
            _place(w, job, uid, d)
    return job, who


# ---------- А. Видны, пока не запишут ----------

def test_forgotten_day_stays_until_everyone_is_answered(client, world):
    job, (ana, bea) = _crew(world, "forgotten", 3)
    assert _late(client, world, job) == {3: [ana, bea]}
    _write(client, world, job, ana, 3, "8")
    assert _late(client, world, job) == {3: [bea]}
    assert _hours(job, ana, 3) == 8 and _hours(job, ana, 0) is None  # за тот день, не за сегодня
    _write(client, world, job, bea, 3, "0")  # не был(а)
    assert _late(client, world, job) == {}


def test_whole_crew_written_for_that_day(client, world):
    job, who = _crew(world, "by one button", 5)
    _req(client, world, "POST", "/day/hours", json={
        "work_date": ago(5).isoformat(), "task_id": job, "hours": "7.5"})
    assert _late(client, world, job) == {}
    assert [_hours(job, uid, 5) for uid in who] == [Decimal("7.5")] * 2


def test_zero_hours_is_an_answer_and_today_is_not_late(client, world):
    job, (ana, bea) = _crew(world, "zero", 2, 0)
    _entry(world, job, ana, 2, "0")
    assert _late(client, world, job) == {2: [bea]}


def test_placed_again_after_zero_needs_hours(client, world):
    job, (ana,) = _crew(world, "again", 2, n=1)
    _write(client, world, job, ana, 2, "8")
    _write(client, world, job, ana, 2, "0")  # «не был(а)» снимает расстановку
    assert _late(client, world, job) == {}
    _place(world, job, ana, 2)
    with SessionLocal() as db:  # поставили снова минутой позже
        rec = db.query(notif.DayAssignment).filter_by(task_id=job, user_id=ana).one()
        rec.created_at += timedelta(minutes=1)
        db.commit()
    assert _late(client, world, job) == {2: [ana]}
    _write(client, world, job, ana, 2, "0")
    assert _late(client, world, job) == {}


def test_every_field_of_the_day_counts(client, world):
    one, (ana,) = _crew(world, "field one", 4, n=1)
    two = _task(world, "field two", people=[ana])
    _place(world, two, ana, 4)
    _entry(world, one, ana, 4)
    assert _late(client, world, one) == {} and _late(client, world, two) == {4: [ana]}


def test_newest_first_and_as_far_as_hours_are_accepted(client, world):
    job, _ = _crew(world, "window", 1, 40, MAX_BACKDATE_DAYS, MAX_BACKDATE_DAYS + 1, n=1,
                   start=300, created=300)
    assert list(_late(client, world, job)) == [1, 40, MAX_BACKDATE_DAYS]


def test_only_what_can_still_be_written(client, world):
    """О днях, за которые сервер часы уже не примет, не напоминаем: ответить нечем."""
    done, (ana, _) = _crew(world, "finished", 2, 6)
    _req(client, world, "PATCH", f"/tasks/{done}", json={"status": "done"})
    _backdate("tasks", done, "status", "done", 4)
    assert list(_late(client, world, done)) == [6]
    cancelled, _ = _crew(world, "cancelled", 3, status=TaskStatus.cancelled)
    assert _late(client, world, cancelled) == {}
    job, (cid, dan) = _crew(world, "left", 2, 6)
    _req(client, world, "PATCH", f"/users/{cid}", json={"is_active": False})
    _backdate("users", cid, "is_active", "False", 4)
    assert _late(client, world, job) == {2: [dan], 6: [cid, dan]}
    # всё, что показано, действительно записывается
    _write(client, world, job, cid, 6, "8")
    _write(client, world, done, ana, 6, "0")
    assert _late(client, world, job)[6] == [dan]


def test_job_with_forgotten_hours_is_not_called_empty(client, world):
    job, (ana, bea) = _crew(world, "not empty", 5)
    assert job not in _quiet(client, world)
    _write(client, world, job, ana, 5, "8")
    assert job not in _quiet(client, world)
    _write(client, world, job, bea, 5, "8")
    assert job in _quiet(client, world)  # часы есть — теперь можно и спросить


# ---------- Б. «Часы уже записаны» — у всех ----------

def _asked(client, w, *jobs):
    res = _req(client, w, "POST", "/day/ask-finished", json={"jobs": [
        {"task_id": t, "work_date": ago(d).isoformat()} for t, d in jobs]})
    return {j["task_id"]: j["missing"] and (
        j["missing"]["date"], [p["user_id"] for p in j["missing"]["people"]]) for j in res["jobs"]}


def test_ask_names_who_has_no_hours(client, world):
    job, who = _crew(world, "one of six", 0, n=6)
    _entry(world, job, who[0], 0)
    assert _asked(client, world, (job, 0)) == {job: (TODAY.isoformat(), who[1:])}
    for uid in who[1:]:
        _write(client, world, job, uid, 0, "8")
    assert _asked(client, world, (job, 0)) == {job: None}


def test_ask_is_per_field_and_per_day(client, world):
    one, (ana, bea) = _crew(world, "ask one", 0, 1)
    two = _task(world, "ask two", people=[ana])
    _place(world, two, ana, 0)
    for days in (0, 1):
        _entry(world, one, ana, days)
    _entry(world, one, bea, 0)
    _entry(world, two, ana, 0)
    # на первом поле часов нет только за вчера; второе записано всем
    assert _asked(client, world, (one, 0), (one, 1), (two, 0)) == {
        one: (ago(1).isoformat(), [bea]), two: None}


def test_ask_tells_about_older_days_too(client, world):
    """Сегодня записано всем, а закрыть предлагаем работу, где забыт давний день."""
    job, who = _crew(world, "ask older", 0, 3, 7)
    for uid in who:
        _entry(world, job, uid, 0)
    assert _asked(client, world, (job, 0)) == {job: (ago(3).isoformat(), who)}


# ---------- Е. Вечернее напоминание ----------

EVENING = datetime.combine(TODAY, time(20, 0), tzinfo=TZ)


@pytest.fixture()
def evening(client, world, monkeypatch):
    """Только люди и работы этого теста; sent — что дошло, down — Telegram недоступен."""
    with SessionLocal() as db:
        for model in (notif.DayAssignment, Setting):
            db.query(model).delete()
        db.query(User).filter(User.id != world["boss"]["id"]).update({"is_manager": False})
        db.commit()
    state = {"sent": [], "down": False}

    def deliver(chat_id, text, reply_markup=None):
        if not state["down"]:
            state["sent"].append((chat_id, text, reply_markup))
        return not state["down"]

    monkeypatch.setattr(notif, "deliver", deliver)
    monkeypatch.setattr(notif, "mini_app_url", lambda: "https://x.example/app")
    restart(monkeypatch)
    return state


def restart(monkeypatch):
    """Новый процесс: в памяти ничего, всё, что помнит сервер, — в базе."""
    monkeypatch.setattr(notif, "_reminded", set())


def _remind(minutes=0):
    notif.remind_managers(EVENING + timedelta(minutes=minutes))


def _with_field(job, name):
    with SessionLocal() as db:
        loc = Location(client_id=db.get(Task, job).client_id, name=name)
        db.add(loc)
        db.flush()
        db.add(TaskLocation(task_id=job, location_id=loc.id))
        db.commit()


def test_reminder_says_where_and_how_many(client, world, evening):
    one, (ana, _, _) = _crew(world, "Poda", 0, n=3)
    _with_field(one, "Campo <3>")
    two = _task(world, "Riego", people=[ana])
    _place(world, two, ana, 0)
    _remind(-1)
    assert evening["sent"] == []  # ещё рано
    _remind()
    ((chat, text, keyboard),) = evening["sent"]
    assert chat == 100000 + world["boss"]["id"]
    assert text == ("🕒 Часы за сегодня записаны не всем. Нет часов: 3 чел.\n"
                    "• Campo &lt;3&gt; (Poda): 3 чел.\n• Riego: 1 чел.")
    assert keyboard["inline_keyboard"][0][0]["web_app"]["url"] == "https://x.example/app"


def test_reminder_once_a_day_also_after_restart(client, world, evening, monkeypatch):
    _crew(world, "Once", 0, -1)
    _remind()
    _remind(1)
    restart(monkeypatch)
    _remind(2)
    assert len(evening["sent"]) == 1
    notif.remind_managers(EVENING + timedelta(days=1))
    assert len(evening["sent"]) == 2


def test_reminder_is_not_lost(client, world, evening, monkeypatch):
    """Сервер в 20:00 не работал или Telegram не ответил: уйдёт, как только сможет."""
    _crew(world, "Late", 0)
    evening["down"] = True
    _remind()
    restart(monkeypatch)
    _remind(30)
    evening["down"] = False
    _remind(31)
    _remind(32)
    assert len(evening["sent"]) == 1


def test_reminder_sent_but_mark_failed_is_not_repeated(client, world, evening, monkeypatch):
    _crew(world, "Locked", 0)
    real = notif._mark_reminded

    def locked(*args):
        raise RuntimeError("database is locked")

    monkeypatch.setattr(notif, "_mark_reminded", locked)
    _remind()
    monkeypatch.setattr(notif, "_mark_reminded", real)
    _remind(1)
    restart(monkeypatch)
    _remind(2)
    assert len(evening["sent"]) == 1


def test_no_reminder_when_nothing_is_missing(client, world, evening):
    _remind()  # никого не назначали
    assert evening["sent"] == []
    with SessionLocal() as db:
        db.query(Setting).delete()
        db.commit()
    job, who = _crew(world, "Written", 0, 3)  # забытое три дня назад — не «сегодня»
    for uid in who:
        _entry(world, job, uid, 0)
    notif._reminded.clear()
    _remind(1)
    assert evening["sent"] == []
    # проверяем один раз за вечер: назначили позже — сразу не дёргаем
    _place(world, job, _person("Tarde"), 0)
    _remind(60)
    assert evening["sent"] == []


def test_reminder_goes_to_active_managers_in_their_language(client, world, evening):
    _crew(world, "Lang", 0, n=1)
    es = _person("Jefa", lang="es", is_manager=True)
    uk = _person("Шефиня", lang="uk", is_manager=True)
    _person("Звільнений", is_manager=True, is_active=False)
    with SessionLocal() as db:
        db.add(User(name="Без Telegram", is_manager=True))
        db.commit()
    _remind()
    sent = {chat - 100000: text for chat, text, _ in evening["sent"]}
    assert set(sent) == {world["boss"]["id"], es, uk}
    assert sent[es].startswith("🕒 Faltan horas de hoy") and "Lang: 1 pers." in sent[es]
    assert sent[uk].startswith("🕒 Години за сьогодні") and "Lang: 1 чол." in sent[uk]


def test_reminder_time_setting():
    assert [notif._evening(v) for v in (None, "", "20.30", "вечером", "8:00", "19:30")] == [
        time(20), time(20), time(20), time(20), time(8), time(19, 30)]


def test_reminder_fits_one_message(client, world, evening):
    ana = _person("Many")
    for i in range(40):
        job = _task(world, f"{i} " + "ж" * 190, people=[ana])
        _place(world, job, ana, 0)
    _remind()
    ((_, text, _),) = evening["sent"]
    assert len(text) <= notif.TEXT_LIMIT and text.endswith("…")


@pytest.mark.parametrize("answer,again", [
    (200, False), (403, False), (400, False), (429, True), (502, True),
    ("ConnectError", True), ("ReadTimeout", False)])
def test_deliver_repeats_only_what_surely_did_not_arrive(monkeypatch, answer, again):
    import httpx

    from app.bot import telegram

    def handler(request):
        if isinstance(answer, str):
            raise getattr(httpx, answer)("x")
        return httpx.Response(answer, json={})

    monkeypatch.setattr(telegram, "_client", httpx.Client(transport=httpx.MockTransport(handler)))
    assert telegram.deliver(1, "x") is not again


def test_stop_waits_for_the_message_being_sent(monkeypatch):
    """Перезапуск во время отправки: сначала отправить и отметить, потом остановиться."""
    import threading

    started, finished = threading.Event(), []

    def slow():
        started.set()
        threading.Event().wait(0.3)
        finished.append(True)

    monkeypatch.setattr(notif, "SEND_EVERY", 0.01)
    monkeypatch.setattr(notif, "flush_due", lambda: None)
    monkeypatch.setattr(notif, "remind_managers", slow)
    stop = notif.start_sender()
    assert started.wait(5)
    stop.set()
    assert finished
