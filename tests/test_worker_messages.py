"""Сообщения работнику в Telegram (доска #49, аудит #41, находки 11, 41, 42)."""
import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

import app.bot.notifications as notif
from app.bot.i18n import fmt_date, fmt_money, fmt_number
from app.db import SessionLocal
from app.models import Client, Location, Payout, Task, TaskStatus, User, WorkerNotice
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
        (f"🚜 {fmt_date('es', TODAY)}: Recogida\n📍 Поле 3\n"
         '<a href="https://maps.example/?a=1&amp;b=2">Abrir el mapa</a>')]
    send_notices()
    assert len(_to(tg, ana)) == 1 and _waiting(ana) == 0


def test_several_edits_are_one_message_with_the_last_state(client, boss, tg):
    ana = _person("Ana edits")
    first, second = _job(boss, "Первая"), _job(boss, "Вторая")
    _assign(client, boss, first, ana)
    _assign(client, boss, second, ana)
    _assign(client, boss, first, mode="set")  # с первой сняли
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
    _call(client, boss, "POST", "/api/day/unassign",
          json={"task_id": job, "user_id": ana["id"]})
    send_notices()
    assert _to(tg, ana) == [] and _waiting(ana) == 0


def test_removed_after_being_told(client, boss, tg):
    ana = _person("Ana off")
    job = _job(boss, "Олива")
    _assign(client, boss, job, ana)
    send_notices()
    _call(client, boss, "POST", "/api/day/unassign",
          json={"task_id": job, "user_id": ana["id"]})
    send_notices()
    assert _to(tg, ana)[-1] == f"{fmt_date('ru', TODAY)}: на работу «Олива» ехать не нужно."


def test_all_fields_of_the_day_come_in_one_message(client, boss, tg):
    """Доска #57: второе поле в тот же день — в сообщении оба; сняли с одного — называем поле."""
    ana = _person("Ana fields")
    first, second = _job(boss, "Мандарины"), _job(boss, "Мандарины")
    _assign(client, boss, first, ana)
    send_notices()
    _assign(client, boss, second, ana)
    send_notices()
    assert _to(tg, ana)[-1].count("🚜") == 2 and _to(tg, ana)[-1].count("📍 Поле 3") == 2
    _call(client, boss, "POST", "/api/day/unassign", json={"task_id": first, "user_id": ana["id"]})
    send_notices()
    assert _to(tg, ana)[-1] == (
        f"{fmt_date('ru', TODAY)}: на работу «Мандарины, Поле 3» ехать не нужно.")
    # часы на первом уже есть — зовём только на новое
    _hours(client, boss, second, ana, "4")
    third = _job(boss, "Обрезка")
    _assign(client, boss, third, ana)
    send_notices()
    assert _to(tg, ana)[-1].count("🚜") == 1 and "Обрезка" in _to(tg, ana)[-1]


def test_moved_to_another_field(client, boss, tg):
    """Новое поле вместо прежнего: без «сюда ехать не нужно» его поняли бы как второе."""
    ana = _person("Ana moved")
    morning, noon = _job(boss, "Утреннее"), _job(boss, "Дневное")
    _assign(client, boss, morning, ana)
    send_notices()
    _assign(client, boss, noon, ana)
    _assign(client, boss, morning, mode="set")
    send_notices()
    text = _to(tg, ana)[-1]
    assert "🚜" in text and "Дневное" in text
    assert "на работу «Утреннее» ехать не нужно" in text


def test_finished_field_is_not_announced_again(client, boss, tg):
    ana = _person("Ana finished")
    done, new = _job(boss, "Законченное"), _job(boss, "Новое")
    _assign(client, boss, done, ana)
    send_notices()
    _call(client, boss, "PATCH", f"/api/tasks/{done}", json={"status": "done"})
    _assign(client, boss, new, ana)
    send_notices()
    assert "Новое" in _to(tg, ana)[-1] and "Законченное" not in _to(tg, ana)[-1]


def test_notice_queued_before_several_fields(client, boss, tg):
    """Строка очереди, поставленная до доски #57 (одна работа без списка), понятна и после."""
    ana = _person("Ana old notice")
    job = _job(boss, "Старая очередь")
    _assign(client, boss, job, ana)
    with SessionLocal() as db:
        row = db.query(WorkerNotice).filter_by(user_id=ana["id"]).one()
        row.was = json.dumps(notif._job(db, db.get(Task, job)), ensure_ascii=False)
        db.commit()
    send_notices()
    assert _to(tg, ana) == []  # об этой работе он уже знал


def test_edits_do_not_postpone_the_message_forever(client, boss, tg):
    ana = _person("Ana long")
    _assign(client, boss, _job(boss), ana)
    with SessionLocal() as db:
        row = db.query(WorkerNotice).filter_by(user_id=ana["id"]).one()
        row.first_at = _now() - notif.LONGEST
        db.commit()
    _hours(client, boss, _job(boss, "Другая"), ana, "3")  # новая правка
    notif.flush_due(_now() + notif.GRACE)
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
    assert _to(tg, ana) == [f"🆕 Нова робота з {fmt_date('uk', start)}: Сбор"]
    # в тот же день поставили на эту работу — «новая работа» не повторяет «куда ехать»
    body["date_start"] = TODAY.isoformat()
    task = _call(client, boss, "POST", "/api/tasks", json=body)
    _assign(client, boss, task["id"], bea)
    tg.sent.clear()
    send_notices()
    [text] = _to(tg, bea)
    assert text.startswith("🚜") and "🆕" not in text
    assert _to(tg, ana)[0].startswith("🆕")


def test_point_and_note_changes_reach_people_going_today(client, boss, tg):
    """Доска #55: работнику — пометка и точка; адрес, культура и заказчик к нему не идут."""
    ana = _person("Ana addr")
    job = _job(boss, "Лимоны", client="Старый")
    _assign(client, boss, job, ana)
    send_notices()
    assert "Старый" not in _to(tg, ana)[-1] and "Calle 1" not in _to(tg, ana)[-1]
    with SessionLocal() as db:
        loc = db.get(Task, job).locations[0]
        lid, cid = loc.id, loc.client_id
    url = f"/api/clients/{cid}/locations/{lid}"
    _call(client, boss, "PATCH", url, json={"note": "Заезд со стороны <реки>"})
    send_notices()
    assert "Заезд со стороны &lt;реки&gt;" in _to(tg, ana)[-1]
    _call(client, boss, "PATCH", url, json={
        "lat": 39.162178, "lon": -0.387316, "place": "Pla de Corbera, Alzira", "crop": "citrus"})
    send_notices()
    last = _to(tg, ana)[-1]
    assert 'href="https://www.google.com/maps/search/?api=1&amp;query=39.162178,-0.387316"' in last
    assert "maps.example" not in last and "Corbera" not in last
    # то, чего работник не видит, нового сообщения не вызывает
    _call(client, boss, "PATCH", url, json={"address": "Calle 2", "crop": "olive"})
    _call(client, boss, "PATCH", f"/api/clients/{cid}", json={"name": "Новое имя"})
    send_notices()
    assert len(_to(tg, ana)) == 3 and _waiting(ana) == 0
    _call(client, boss, "DELETE", url)
    send_notices()
    assert len(_to(tg, ana)) == 4 and "📍" not in _to(tg, ana)[-1]


def test_title_fix_after_hours_does_not_call_to_work_again(client, boss, tg):
    ana = _person("Ana evening")
    job = _job(boss, "Апельсин")
    _assign(client, boss, job, ana)
    _hours(client, boss, job, ana, "8")
    send_notices()
    tg.sent.clear()
    _call(client, boss, "PATCH", f"/api/tasks/{job}", json={"title": "Апельсины"})
    send_notices()
    assert _to(tg, ana) == []


def test_job_closed_before_sending_is_not_announced(client, boss, tg):
    ana = _person("Ana closed")
    job = _job(boss)
    _assign(client, boss, job, ana)
    _call(client, boss, "PATCH", f"/api/tasks/{job}", json={"status": "done"})
    send_notices()
    assert _to(tg, ana) == []


def test_as_yesterday(client, boss, tg):
    ana = _person("Ana copy")
    job = _job(boss, "Вчерашняя")
    yesterday = (TODAY - timedelta(days=1)).isoformat()
    _call(client, boss, "POST", "/api/day/assign",
          json={"task_id": job, "user_ids": [ana["id"]], "work_date": yesterday})
    send_notices()
    assert _to(tg, ana) == []  # расстановка за вчера — не «куда ехать»
    _call(client, boss, "POST", "/api/day/copy", json={"task_id": job})
    send_notices()
    assert "Вчерашняя" in _to(tg, ana)[0]


def test_app_starts_the_sender(monkeypatch):
    from app import main

    started = []

    class Stop:
        def set(self):
            started.append("stopped")

    def start():
        started.append("started")
        return Stop()

    monkeypatch.setattr(main, "start_sender", start)
    monkeypatch.setattr(main, "setup_webhook", lambda: None)
    with TestClient(main.app):
        assert started == ["started"]
    assert started == ["started", "stopped"]


# ---------- часы ----------

def test_group_entry_and_number_sent_to_bot(client, boss, tg):
    ana, bea = _person("Ana group"), _person("Bea bot")
    job = _job(boss, "Группа")
    for p in (ana, bea):
        _assigned(client, boss, job, p)
    group = _call(client, boss, "POST", f"/api/tasks/{job}/groups",
                  json={"reporter_id": ana["id"], "member_ids": [bea["id"]]})
    _call(client, boss, "POST", "/work-entries/group",
          json={"group_id": group["id"], "work_date": TODAY.isoformat(), "hours": "5"})
    send_notices()
    assert _to(tg, ana) == _to(tg, bea) == [f"🕒 Записано за {fmt_date('ru', TODAY)}: 5 ч"]
    # руководитель пишет боту число — человек с его работы узнаёт
    with SessionLocal() as db:
        chief = User(name="Шеф бот", is_manager=True, tg_id=next(_tg))
        db.add(chief)
        db.commit()
        chief_tg = chief.tg_id
    solo = _person("Solo bot")
    _call(client, boss, "POST", "/work-entries",
          json={"task_id": job, "user_id": _assigned(client, boss, job, solo), "hours": "2",
                "work_date": (TODAY - timedelta(days=1)).isoformat()})
    send_notices()
    assert _to(tg, solo)[-1].endswith(": 2 ч") and chief_tg not in [c for c, _, _ in tg.sent]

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

def test_changed_advance_and_two_payouts_given_at_once(client, boss, tg):
    ana = _person("Ana two")
    body = {"user_id": ana["id"], "amount": "30", "date": TODAY.isoformat(), "created_by": boss["id"]}
    advance = _call(client, boss, "POST", "/api/payroll/advances", json=body)
    send_notices()
    _call(client, boss, "PATCH", f"/api/payroll/advances/{advance['id']}",
          json={"amount": "20", "actor_id": boss["id"]})
    send_notices()
    assert _to(tg, ana)[-1] == "✏️ Аванс: 20,00 € (было 30,00 €)"
    with SessionLocal() as db:  # расчёт и поправка одного дня, «Выплачено» — двумя запросами
        rows = [Payout(user_id=ana["id"], period_start=TODAY, period_end=TODAY, gross=n,
                       advances_total=0, net=n) for n in (100, -10)]
        db.add_all(rows)
        db.commit()
        ids = [r.id for r in rows]
    tg.sent.clear()
    for pid in ids:
        _call(client, boss, "PATCH", f"/api/payroll/payouts/{pid}",
              json={"status": "paid", "actor_id": boss["id"]})
    send_notices()
    assert _to(tg, ana) == ["💶 Вам выплатили 90,00 €"]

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
    closed = _call(client, boss, "POST", "/_test/close",
                   json={"period_end": TODAY.isoformat()})
    [payout] = [p for p in closed if p["user_id"] == ana["id"]]
    send_notices()
    assert _to(tg, ana) == []
    _call(client, boss, "PATCH", f"/api/payroll/payouts/{payout['id']}",
          json={"status": "paid", "actor_id": boss["id"]})
    send_notices()
    assert _to(tg, ana) == ["💶 Вам выплатили 80,00 €"]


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
    assert "Poda &amp; riego\n" in _to(tg, ana)[0] and "A &amp; B" not in _to(tg, ana)[0]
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
