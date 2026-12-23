"""Сообщения работнику в Telegram (доска #49, аудит #41, находки 11, 41, 42)."""
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest

import app.bot.notifications as notif
from app.bot.i18n import fmt_date, fmt_money, fmt_number
from app.db import SessionLocal
from app.models import Client, Location, Task, TaskStatus, User, WorkerNotice
from app.tz import today_local
from tests.conftest import init_for, make_init_data, seed_manager, send_notices

TODAY = today_local()
NBSP = "\u00a0"  # разделитель тысяч, как в приложении
_tg = iter(range(610_000, 620_000))


@pytest.fixture(scope="module")
def boss(fresh_db, fake_telegram):
    return seed_manager()


@pytest.fixture()
def tg(boss, fake_telegram):
    send_notices()  # хвосты прошлых проверок
    fake_telegram.sent.clear()
    return fake_telegram


def _person(name, lang="ru", **kw) -> dict:
    with SessionLocal() as db:
        user = User(name=name, lang=lang, hourly_rate=Decimal("10.00"), tg_id=next(_tg), **kw)
        db.add(user)
        db.commit()
        return {"id": user.id, "tg": user.tg_id}


def _job(boss, title="Poda", client="Pérez", **kw) -> int:
    with SessionLocal() as db:
        cl = Client(name=client)
        db.add(cl)
        db.flush()
        task = Task(title=title, client_id=cl.id, status=TaskStatus.active, created_by=boss["id"], **kw)
        task.locations.append(Location(client_id=cl.id, name="Поле 3", address="Calle 1",
                                       map_url="https://maps.example/?a=1&b=2"))
        db.add(task)
        db.commit()
        return task.id


def _call(client, boss, method, path, status=200, **kw):
    r = client.request(method, path, headers=init_for(boss), **kw)
    assert r.status_code in (status, 201), r.text
    return r.json()


def _assign(client, boss, job, *people, mode="add"):
    _call(client, boss, "POST", "/api/day/assign",
          json={"task_id": job, "user_ids": [p["id"] for p in people], "mode": mode})


def _hours(client, boss, job, person, hours):
    _call(client, boss, "POST", "/api/day/person-hours",
          json={"task_id": job, "user_id": person["id"], "hours": hours})


def _to(fake, person) -> list[str]:
    return [text for chat, text, _ in fake.sent if chat == person["tg"]]


def _waiting(person) -> int:
    with SessionLocal() as db:
        return db.query(WorkerNotice).filter_by(user_id=person["id"]).count()


def _now():
    return datetime.now(UTC).replace(tzinfo=None)


# ---------- куда ехать ----------

def test_where_to_go_after_quiet_time_in_own_language(client, boss, tg):
    ana = _person("Ana", lang="es")
    job = _job(boss, "Recogida")
    _assign(client, boss, job, ana)
    notif.flush_due(_now())  # правки ещё не затихли
    assert _to(tg, ana) == []
    send_notices()
    assert _to(tg, ana) == [
        (f"🚜 {fmt_date('es', TODAY)}: Recogida (Pérez)\n📍 Поле 3\nCalle 1\n"
        "https://maps.example/?a=1&amp;b=2")]
    send_notices()
    assert len(_to(tg, ana)) == 1 and _waiting(ana) == 0


def test_several_edits_are_one_message_with_the_last_state(client, boss, tg):
    ana = _person("Ana edits")
    first, second = _job(boss, "Первая"), _job(boss, "Вторая")
    _assign(client, boss, first, ana)
    _assign(client, boss, second, ana)
    _hours(client, boss, second, ana, "8")
    _hours(client, boss, second, ana, "7.5")
    send_notices()
    [text] = _to(tg, ana)
    assert "Вторая" in text and "Первая" not in text
    assert f"Записано за {fmt_date('ru', TODAY)}: 7,5 ч" in text and "было" not in text


def test_undone_change_sends_nothing(client, boss, tg):
    ana = _person("Ana undo")
    job = _job(boss)
    _assign(client, boss, job, ana)
    _call(client, boss, "POST", "/api/day/unassign", json={"user_id": ana["id"]})
    send_notices()
    assert _to(tg, ana) == [] and _waiting(ana) == 0


def test_removed_after_being_told(client, boss, tg):
    ana = _person("Ana off")
    job = _job(boss, "Олива")
    _assign(client, boss, job, ana)
    send_notices()
    _call(client, boss, "POST", "/api/day/unassign", json={"user_id": ana["id"]})
    send_notices()
    assert _to(tg, ana)[-1] == f"{fmt_date('ru', TODAY)}: на работу «Олива» ехать не нужно."


def test_edits_do_not_postpone_the_message_forever(client, boss, tg):
    ana = _person("Ana long")
    _assign(client, boss, _job(boss), ana)
    with SessionLocal() as db:
        row = db.query(WorkerNotice).filter_by(user_id=ana["id"]).one()
        row.first_at = _now() - notif.LONGEST
        db.commit()
    _hours(client, boss, _job(boss, "Другая"), ana, "3")  # новая правка
    notif.flush_due(_now())
    assert len(_to(tg, ana)) == 1


def test_field_change_resends_to_people_placed_today(client, boss, tg):
    ana, bea = _person("Ana field"), _person("Bea field")
    job = _job(boss, "Апельсины")
    _assign(client, boss, job, ana)
    send_notices()
    _call(client, boss, "PATCH", f"/api/tasks/{job}", json={"title": "Мандарины"})
    _call(client, boss, "PATCH", f"/api/tasks/{job}", json={"description": "взять перчатки"})
    send_notices()
    assert len(_to(tg, ana)) == 2 and "Мандарины" in _to(tg, ana)[-1]
    assert "description" not in _to(tg, ana)[-1] and _to(tg, bea) == []


def test_new_task_form_with_people(client, boss, tg):
    ana, bea = _person("Ana new", lang="uk"), _person("Bea new")
    with SessionLocal() as db:
        cl = Client(name="Новый")
        db.add(cl)
        db.commit()
        cid = cl.id
    start = TODAY + timedelta(days=2)
    body = {"title": "Сбор", "client_id": cid, "created_by": boss["id"], "status": "active",
            "date_start": start.isoformat(), "user_ids": [ana["id"], bea["id"]]}
    task = _call(client, boss, "POST", "/api/tasks", json=body)
    send_notices()
    assert _to(tg, ana) == [f"🆕 Нова робота з {fmt_date('uk', start)}: Сбор (Новый)"]
    # в тот же день поставили на эту работу — «новая работа» не повторяет «куда ехать»
    body["date_start"] = TODAY.isoformat()
    task = _call(client, boss, "POST", "/api/tasks", json=body)
    _assign(client, boss, task["id"], bea)
    tg.sent.clear()
    send_notices()
    [text] = _to(tg, bea)
    assert text.startswith("🚜") and "🆕" not in text
    assert _to(tg, ana)[0].startswith("🆕")


# ---------- часы ----------

def test_correction_says_what_was_and_why(client, boss, tg):
    ana = _person("Ana fix")
    job = _job(boss)
    entry = _call(client, boss, "POST", "/work-entries", json={
        "task_id": job, "user_id": _assigned(client, boss, job, ana), "hours": "8",
        "work_date": TODAY.isoformat()})
    send_notices()
    tg.sent.clear()
    _call(client, boss, "PATCH", f"/work-entries/{entry['id']}",
          json={"hours": "6", "reason": "ушла раньше & <домой>"})
    send_notices()
    assert _to(tg, ana) == [(f"🕒 Часы за {fmt_date('ru', TODAY)}: 6 ч (было 8 ч)\n"
                            "Причина: ушла раньше &amp; &lt;домой&gt;")]


def _assigned(client, boss, job, person) -> int:
    _call(client, boss, "POST", f"/api/tasks/{job}/assignments", json={"user_id": person["id"]})
    return person["id"]


def test_hours_for_everyone(client, boss, tg):
    ana, bea = _person("Ana all"), _person("Bea all", lang="es")
    job = _job(boss)
    _assign(client, boss, job, ana, bea)
    send_notices()
    tg.sent.clear()
    _call(client, boss, "POST", "/api/day/hours", json={"task_id": job, "hours": "8"})
    send_notices()
    assert _to(tg, ana) == [f"🕒 Записано за {fmt_date('ru', TODAY)}: 8 ч"]
    assert _to(tg, bea) == [f"🕒 Anotado el {fmt_date('es', TODAY)}: 8 h"]


def test_no_message_about_own_actions(client, boss, tg):
    job = _job(boss)
    me = {"id": boss["id"]}
    _assign(client, boss, job, me)
    _hours(client, boss, job, me, "8")
    assert _waiting(me) == 0


# ---------- деньги ----------

def _owe(client, boss, person, hours="8"):
    _hours(client, boss, _job(boss), person, hours)
    send_notices()


def _pay(client, boss, person, amount, expected):
    return _call(client, boss, "POST", "/api/payroll/pay",
                 json={"amounts": {person["id"]: amount}, "expected": {person["id"]: expected}})


def test_payment_and_its_cancel(client, boss, tg):
    ana = _person("Ana pay", lang="es")
    _owe(client, boss, ana)
    tg.sent.clear()
    [payout] = _pay(client, boss, ana, "30.50", "80")
    send_notices()
    assert _to(tg, ana) == ["💶 Le han pagado 30,50 €"]
    _call(client, boss, "POST", f"/api/payroll/payouts/{payout['id']}/cancel")
    send_notices()
    assert _to(tg, ana)[-1] == "❌ Pago de 30,50 € anulado"


def test_payment_cancelled_before_sending_is_silent(client, boss, tg):
    ana = _person("Ana undo pay")
    _owe(client, boss, ana)
    tg.sent.clear()
    [payout] = _pay(client, boss, ana, "80", "80")
    _call(client, boss, "POST", f"/api/payroll/payouts/{payout['id']}/cancel")
    send_notices()
    assert _to(tg, ana) == []


def test_closed_period_speaks_only_when_money_is_given(client, boss, tg):
    ana = _person("Ana close")
    _owe(client, boss, ana)
    tg.sent.clear()
    closed = _call(client, boss, "POST", "/api/payroll/close",
                   json={"period_end": TODAY.isoformat()})
    [payout] = [p for p in closed if p["user_id"] == ana["id"]]
    send_notices()
    assert _to(tg, ana) == []
    _call(client, boss, "PATCH", f"/api/payroll/payouts/{payout['id']}",
          json={"status": "paid", "actor_id": boss["id"]})
    send_notices()
    assert _to(tg, ana) == ["💶 Вам отдали 80,00 €"]


def test_advance_once_then_cancelled(client, boss, tg):
    ana = _person("Ana adv", lang="uk")
    body = {"user_id": ana["id"], "amount": "1234.5", "date": TODAY.isoformat(),
            "created_by": boss["id"], "request_id": "adv-49"}
    advance = _call(client, boss, "POST", "/api/payroll/advances", json=body)
    _call(client, boss, "POST", "/api/payroll/advances", json=body)  # повтор после обрыва
    send_notices()
    money = f"1{NBSP}234,50 €"
    assert _to(tg, ana) == [f"💶 Аванс {money} ({fmt_date('uk', TODAY)})"]
    _call(client, boss, "POST", f"/api/payroll/advances/{advance['id']}/cancel")
    send_notices()
    assert _to(tg, ana)[-1] == f"❌ Аванс {money} скасовано"


# ---------- кому не пишем и что не ломается ----------

def test_fired_worker_gets_nothing(client, boss, tg):
    ana = _person("Ana fired")
    _hours(client, boss, _job(boss), ana, "8")
    _call(client, boss, "DELETE", f"/api/users/{ana['id']}")
    send_notices()
    assert _to(tg, ana) == [] and _waiting(ana) == 0


def test_queue_or_telegram_failure_does_not_stop_hours_and_money(client, boss, tg, monkeypatch):
    ana = _person("Ana broken")
    job = _job(boss)

    def boom(*a, **kw):
        raise RuntimeError("нет связи")

    with monkeypatch.context() as m:
        m.setattr(notif, "_queue", boom)
        _hours(client, boss, job, ana, "8")
        _pay(client, boss, ana, "10", "80")
    assert _waiting(ana) == 0
    _hours(client, boss, job, ana, "7")
    with monkeypatch.context() as m:
        m.setattr(notif, "send_message", boom)
        send_notices()  # не поднимает
    day = _call(client, boss, "GET", "/api/day")
    row = next(p for j in day["today"]["jobs"] for p in j["people"] if p["user_id"] == ana["id"])
    assert Decimal(row["hours"]) == 7


def test_name_with_ampersand_is_escaped_once(client, boss, tg):
    ana = _person("Ana amp")
    _assign(client, boss, _job(boss, "Poda & riego", client="A & B"), ana)
    send_notices()
    assert "Poda &amp; riego (A &amp; B)" in _to(tg, ana)[0]
    assert "&amp;amp;" not in _to(tg, ana)[0]


def test_numbers_and_dates_look_like_in_the_app():
    day = datetime(2026, 12, 3).date()
    assert [fmt_date(lang, day) for lang in ("ru", "uk", "es")] == ["3 дек.", "3 груд.", "3 dic"]
    assert [fmt_number(Decimal(v)) for v in ("8.00", "7.50", "10", "0.00")] == ["8", "7,5", "10", "0"]
    assert fmt_money("ru", "1234.5") == f"1{NBSP}234,50 €"
    assert fmt_money("es", "1234.5") == "1234,50 €"
    assert fmt_money("es", "12345.5") == "12.345,50 €"


# ---------- ошибки на языке человека (находка 42) ----------

def _signed(lang_code, **extra):
    data = make_init_data(1)
    return {"X-Telegram-Init-Data": data.replace("%22ru%22", f"%22{lang_code}%22"), **extra}


@pytest.mark.parametrize("code, text", [("es", "No se pudo entrar"), ("uk", "Не вдалося увійти"),
                                        ("ru", "Не удалось войти")])
def test_bad_signature_speaks_the_telegram_language(client, boss, code, text):
    broken = _signed(code)["X-Telegram-Init-Data"][:-4] + "0000"
    for path in ("/api/users/me", "/api/day"):
        r = client.get(path, headers={"X-Telegram-Init-Data": broken})
        assert r.status_code == 401 and r.json()["detail"].startswith(text), r.text


def test_stranger_and_deactivated_in_their_language(client, boss):
    r = client.get("/api/users/me", headers={"X-Telegram-Init-Data": make_init_data(999_999)})
    assert r.json()["detail"]["code"] == "not_registered"
    gone = _person("Gone", lang="es", is_active=False)
    r = client.get("/api/users/me", headers={"X-Telegram-Init-Data": make_init_data(gone["tg"])})
    assert r.json()["detail"]["detail"].startswith("Acceso desactivado")
    r = client.get("/api/me/today", headers={"X-Telegram-Init-Data": make_init_data(gone["tg"])})
    assert r.json()["detail"].startswith("Acceso desactivado")


@pytest.mark.parametrize("body, key_text", [
    ({}, "Rellene el campo obligatorio"),
    ({"task_id": "x", "user_ids": []}, "Número no válido"),
    ({"task_id": 1, "user_ids": [], "work_date": "завтра"}, "Fecha incorrecta."),
    ({"task_id": 1, "user_ids": [], "mode": "zzz"}, "No se pudo"),
])
def test_field_checks_speak_the_user_language(client, boss, body, key_text):
    manager = _person("Jefa", lang="es", is_manager=True)
    r = client.post("/api/day/assign", json=body,
                    headers={"X-Telegram-Init-Data": make_init_data(manager["tg"])})
    assert r.status_code == 422 and r.json()["detail"].startswith(key_text), r.text
