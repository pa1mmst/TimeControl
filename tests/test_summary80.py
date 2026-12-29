"""Вечерний итог дня в Telegram (доска #80): кто где работал, у кого нет часов, что проверить."""
from datetime import datetime, time, timedelta
from decimal import Decimal

import pytest

import app.bot.notifications as notif
from app.bot.i18n import fmt_date
from app.db import SessionLocal
from app.models import (
    Client,
    DayAssignment,
    Location,
    Setting,
    Task,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import TZ
from tests.conftest import seed_manager
from tests.test_ended import TODAY, _entry, _person, _place, _task

EVENING = datetime.combine(TODAY, time(20, 0), tzinfo=TZ)


@pytest.fixture(scope="module")
def world(fresh_db, fake_telegram):
    boss = seed_manager()
    with SessionLocal() as db:
        db.get(User, boss["id"]).tg_id = 100000 + boss["id"]
        cl = Client(name="Antonio")
        db.add(cl)
        db.commit()
        return {"tg": fake_telegram, "boss": boss, "client": cl.id}


@pytest.fixture()
def sent(world, monkeypatch):
    """Чистый день: только то, что назначит и запишет сам тест."""
    with SessionLocal() as db:
        for model in (DayAssignment, WorkEntry, Setting):
            db.query(model).delete()
        db.commit()
    out = []

    def deliver(chat_id, text, reply_markup=None):
        assert reply_markup["inline_keyboard"][0][0]["web_app"]["url"] == "https://x.example/app"
        out.append(text)
        return True

    monkeypatch.setattr(notif, "deliver", deliver)
    monkeypatch.setattr(notif, "mini_app_url", lambda: "https://x.example/app")
    monkeypatch.setattr(notif, "_reminded", set())
    return out


def _send(sent):
    notif.remind_managers(EVENING)
    (text,) = sent
    return text


def _field(job, name):
    with SessionLocal() as db:
        loc = Location(client_id=db.get(Task, job).client_id, name=name)
        db.add(loc)
        db.flush()
        db.add(TaskLocation(task_id=job, location_id=loc.id))
        db.commit()


def _job(w, title, who, hours=None, **kw):
    """Работа на сегодня; hours — сколько записано каждому, None — никому."""
    job = _task(w, title, people=who, **kw)
    for uid in who:
        _place(w, job, uid)
        if hours is not None:
            _entry(w, job, uid, 0, hours)
    return job


def test_ordinary_day(world, sent):
    ana, bea, cid = _person("Ana"), _person("Bea"), _person("Cid")
    _field(_job(world, "Обрезка", [ana, bea], "8"), "La <Vega>")
    _job(world, "Полив", [bea, cid], "3.5")
    assert _send(sent) == (
        f"📋 <b>Итог дня, {fmt_date('ru', TODAY)}</b>\n\n"
        "• Обрезка, La &lt;Vega&gt;: 2 чел., 16 ч\n"
        "• Полив: 2 чел., 7 ч\n"
        "<b>Всего: 3 чел., 23 ч</b>\n\n"
        "✅ Часы записаны всем")


def test_missing_hours_long_day_and_no_rate(world, sent):
    juan, max_, min_, olha = (_person(n) for n in ("Juan", "Max", "Min", "olha <x>"))
    boss2 = _person("Boss2", is_manager=True, tg=None)
    with SessionLocal() as db:
        db.get(User, boss2).tg_id = None
        db.commit()
    one = _job(world, "Poda", [juan], "7")
    _job(world, "Riego", [juan], "6")          # 13 ч за две работы
    _job(world, "Abono", [max_], "12")         # ровно 12 — не много
    _job(world, "Cosecha", [olha, min_])       # часов нет ни у кого
    _place(world, one, olha)                   # и на второй работе: имя один раз
    free = _job(world, "Sin tarifa", [boss2], "2")
    _place(world, free, min_)
    _entry(world, free, min_, 0, "1")
    with SessionLocal() as db:
        for e in db.query(WorkEntry).filter(WorkEntry.user_id.in_([boss2, min_])):
            e.rate_snapshot = Decimal(0)
        db.commit()
    text = _send(sent)
    assert "• Cosecha: 2 чел., часы не записаны\n" in text
    assert "• Poda: 2 чел., 7 ч\n" in text
    assert "<b>Всего: 5 чел., 28 ч</b>" in text
    assert text.endswith(
        "🕒 <b>Нет часов: 2 чел.</b>\nMin, olha &lt;x&gt;\n\n"
        "❗ <b>Проверьте</b>\n• Juan: 13 ч за день\n• Без ставки: Min")


def test_did_not_work_and_cancelled_job_are_not_counted(world, sent):
    ana, bea = _person("Ana0"), _person("Bea0")
    job = _job(world, "Poda", [ana], "8")
    _place(world, job, bea)
    with SessionLocal() as db:  # bea ответил(а) «не работал(а)» после назначения
        db.add(WorkEntry(task_id=job, user_id=bea, work_date=TODAY, hours=Decimal(0),
                         rate_snapshot=Decimal(10), entered_by=world["boss"]["id"],
                         created_at=datetime.combine(TODAY + timedelta(days=2), time(0))))
        db.commit()
    _job(world, "Gone", [bea], status=TaskStatus.cancelled)
    text = _send(sent)
    assert "• Poda: 1 чел., 8 ч\n<b>Всего: 1 чел., 8 ч</b>" in text
    assert "Gone" not in text and "✅" in text


def test_hours_without_placement_are_shown(world, sent):
    uid = _person("Solo")
    job = _task(world, "Solo job", people=[uid])
    _entry(world, job, uid, 0, "5")
    assert "• Solo job: 1 чел., 5 ч" in _send(sent)


def test_thirty_people_fold(world, sent):
    who = [_person(f"P{i:02}") for i in range(30)]
    for n in range(10):
        _job(world, f"Job {n}", who[n * 3:n * 3 + 3], "13" if n < 4 else None)
    text = _send(sent)
    assert "• Job 7: 3 чел." in text and "Job 8" not in text and "• и ещё работ: 2" in text
    assert "<b>Всего: 30 чел., 156 ч</b>" in text
    assert "Нет часов: 18 чел.</b>\nP12, P13, P14, P15, P16, P17, P18 и ещё 11\n" in text
    assert text.count("ч за день") == 7 and text.endswith("• и ещё 5")


def test_fits_one_message_with_the_longest_names(world, sent):
    who = [_person(f"{i:02}" + "ю" * 118, is_manager=False) for i in range(20)]
    for n in range(10):
        job = _job(world, f"{n}" + "ж" * 199, who[:10], "2")
        _field(job, "щ" * 160)
    _job(world, "no hours", who[10:])
    with SessionLocal() as db:
        db.query(WorkEntry).update({"rate_snapshot": Decimal(0)})
        db.commit()
    text = _send(sent)
    assert len(text) <= notif.TEXT_LIMIT and "Без ставки" in text and "…" in text


def test_sent_once_and_a_day_without_work_is_silent(world, sent, monkeypatch):
    notif.remind_managers(EVENING)
    assert sent == []
    with SessionLocal() as db:
        db.query(Setting).delete()
        db.commit()
    _job(world, "Once", [_person("Once")], "8")
    notif.remind_managers(EVENING - timedelta(minutes=1))
    assert sent == []  # ещё рано
    notif.remind_managers(EVENING)
    monkeypatch.setattr(notif, "_reminded", set())  # перезапуск сервера
    notif.remind_managers(EVENING + timedelta(minutes=5))
    assert len(sent) == 1
