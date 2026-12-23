"""Доска #48 (аудит #41, находки 7, 17, 18, 19, 31, 34, 37, 41 «заявка», 45).

Часы пишет только руководитель; работник видит только своё; руководитель не может
остаться без доступа; уволенного можно вернуть по номеру телефона; после отказа
можно попроситься снова; защитные заголовки; чужой запрос к боту — всегда 403.
"""
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal
from itertools import count

import pytest
from fastapi import Depends
from sqlalchemy import update

from app.bot import router as bot_router
from app.bot.telegram import WEBHOOK_SECRET
from app.db import SessionLocal, engine
from app.deps import require_actor, require_manager_dep
from app.errors import AppError
from app.main import app
from app.models import (
    AccessRequest,
    AccessRequestStatus,
    AuditLog,
    Client,
    Task,
    TaskAssignment,
    TaskGroup,
    TaskStatus,
    User,
    WorkEntry,
)
from app.routers import users as users_router
from app.tz import today_local
from tests.conftest import make_init_data, send_notices

H = {"X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET}
TODAY = today_local()

_tg = count(480_000)


@pytest.fixture(scope="module")
def boss(fresh_db):
    return _person("Jefa 48", is_manager=True)


@pytest.fixture(autouse=True)
def only_one_manager(boss):
    """Каждый тест начинается с одним активным руководителем."""
    db = SessionLocal()
    for u in db.query(User).filter(User.is_manager.is_(True), User.id != boss["id"]):
        u.is_active = False
    me = db.get(User, boss["id"])
    me.is_active = me.is_manager = True
    me.tg_id = boss["tg"]
    db.commit()
    db.close()


def _person(name, *, is_manager=False, active=True, tg=True, phone=None, rate="10",
            lang="ru") -> dict:
    db = SessionLocal()
    u = User(name=name, is_manager=is_manager, is_active=active, phone=phone,
             tg_id=next(_tg) if tg else None, hourly_rate=Decimal(rate), lang=lang)
    db.add(u)
    db.commit()
    out = {"id": u.id, "tg": u.tg_id, "name": name}
    db.close()
    return out


def _job(boss, title, people, *, reporter=None) -> tuple[int, int | None]:
    """(task_id, group_id). reporter — старший группы из всех people."""
    db = SessionLocal()
    client_row = Client(name=f"Cliente {title}")
    db.add(client_row)
    db.flush()
    task = Task(title=title, client_id=client_row.id, status=TaskStatus.active,
                created_by=boss["id"])
    db.add(task)
    db.flush()
    group = None
    if reporter is not None:
        group = TaskGroup(task_id=task.id, reporter_id=reporter["id"])
        db.add(group)
        db.flush()
    for p in people:
        db.add(TaskAssignment(task_id=task.id, user_id=p["id"],
                              group_id=group.id if group else None))
    db.commit()
    out = task.id, group.id if group else None
    db.close()
    return out


def _auth(person) -> dict:
    return {"X-Telegram-Init-Data": make_init_data(person["tg"])}


def _entries(**kw) -> list[WorkEntry]:
    db = SessionLocal()
    rows = db.query(WorkEntry).filter_by(**kw).all()
    db.close()
    return rows


def _user(user_id) -> User:
    db = SessionLocal()
    u = db.get(User, user_id)
    db.close()
    return u


def _say(client, tg, text):
    r = client.post("/bot/webhook", headers=H, json={"message": {
        "chat": {"id": tg}, "from": {"id": tg, "language_code": "ru"}, "text": text}})
    assert r.status_code == 200, r.text


def _share(client, tg, phone, first_name="Nuevo"):
    r = client.post("/bot/webhook", headers=H, json={"message": {
        "chat": {"id": tg}, "from": {"id": tg, "language_code": "ru"},
        "contact": {"user_id": tg, "phone_number": phone, "first_name": first_name}}})
    assert r.status_code == 200, r.text


def _press(client, tg, data):
    r = client.post("/bot/webhook", headers=H, json={"callback_query": {
        "id": "c48", "from": {"id": tg}, "message": {"chat": {"id": tg}}, "data": data}})
    assert r.status_code == 200, r.text


def _to(fake, tg):
    return [m for m in fake.sent if m[0] == tg]


# ---------- 7, 34: часы пишет только руководитель ----------

def test_worker_cannot_write_own_hours_by_request(client, boss):
    ana = _person("Ana 7")
    job, _ = _job(boss, "Poda 7", [ana])
    for day in (TODAY, TODAY - timedelta(days=40), TODAY + timedelta(days=1)):
        r = client.post("/work-entries", headers=_auth(ana),
                        json={"task_id": job, "work_date": day.isoformat(), "hours": "24"})
        assert r.status_code == 403, r.text
        assert "руководитель" in r.json()["detail"]
    assert _entries(user_id=ana["id"]) == []


def test_group_senior_cannot_write_hours_by_request(client, boss):
    senior, bea = _person("Senior 34"), _person("Bea 34")
    job, group = _job(boss, "Fresa 34", [senior, bea], reporter=senior)
    day = TODAY.isoformat()
    for who in (bea, senior):
        r = client.post("/work-entries", headers=_auth(senior), json={
            "task_id": job, "user_id": who["id"], "work_date": day, "hours": "11"})
        assert r.status_code == 403, r.text
    r = client.post("/work-entries/group", headers=_auth(senior),
                    json={"group_id": group, "work_date": day, "hours": "11"})
    assert r.status_code == 403, r.text
    assert _entries(task_id=job) == []


def test_manager_still_writes_hours(client, boss):
    ana = _person("Ana manager")
    job, group = _job(boss, "Ajo manager", [ana], reporter=ana)
    r = client.post("/work-entries/group", headers=_auth(boss),
                    json={"group_id": group, "work_date": TODAY.isoformat(), "hours": "6"})
    assert r.status_code == 201, r.text
    assert [e.hours for e in _entries(task_id=job)] == [Decimal(6)]


@pytest.mark.parametrize("text", ["12", "7,5", "8 /t{job}", "8 /g{group}", "привет", "/start"])
def test_bot_refuses_worker_hours(client, fake_telegram, boss, text):
    ana = _person("Ana bot")
    job, group = _job(boss, "Uva bot", [ana], reporter=ana)
    fake_telegram.sent.clear()
    _say(client, ana["tg"], text.format(job=job, group=group))
    assert _entries(task_id=job) == []
    [(_, reply, _)] = _to(fake_telegram, ana["tg"])
    assert "напишите" not in reply.lower() and "отправьте" not in reply.lower()
    if text != "/start":
        assert "руководитель" in reply.lower()


def test_old_bot_button_does_not_write_for_worker(client, fake_telegram, boss):
    ana = _person("Ana button")
    job, _ = _job(boss, "Olivo button", [ana])
    fake_telegram.sent.clear()
    fake_telegram.answered.clear()
    _press(client, ana["tg"], f"h:{job}:8")
    assert _entries(task_id=job) == []
    assert "руководитель" in fake_telegram.answered[-1][1].lower()


def test_bot_manager_can_still_send_a_number(client, fake_telegram, boss):
    job, _ = _job(boss, "Riego jefa", [boss])
    fake_telegram.sent.clear()
    _say(client, boss["tg"], "8")
    assert "✅" in _to(fake_telegram, boss["tg"])[-1][1]
    assert [e.hours for e in _entries(task_id=job)] == [Decimal(8)]
    db = SessionLocal()
    db.query(TaskAssignment).filter_by(task_id=job).delete()
    db.commit()
    db.close()


def test_no_message_asks_a_worker_to_write_hours(client, fake_telegram, boss):
    senior, bea = _person("Senior msg", tg=True), _person("Bea msg")
    job, _ = _job(boss, "Melon msg", [senior, bea], reporter=senior)
    client.patch(f"/api/tasks/{job}", headers=_auth(boss), json={"status": "draft"})
    fake_telegram.sent.clear()
    r = client.patch(f"/api/tasks/{job}", headers=_auth(boss), json={"status": "active"})
    assert r.status_code == 200, r.text
    tg = next(_tg)
    _share(client, tg, "+34600480001")
    db = SessionLocal()
    req = db.query(AccessRequest).filter_by(tg_id=tg).one().id
    db.close()
    _press(client, boss["tg"], f"acc:approve:{req}")
    send_notices()
    texts = [m[1].lower() for m in fake_telegram.sent if m[0] != boss["tg"]]
    assert len(texts) >= 3
    for text in texts:
        assert "за всех участников" not in text
        assert "напишите" not in text and "например: 8" not in text


# ---------- 17: работник получает только свои работы ----------

def test_worker_task_list_has_only_own_jobs_without_others(client, boss):
    ana, bea = _person("Ana 17"), _person("Bea 17")
    mine, _ = _job(boss, "Mine 17", [ana, bea], reporter=bea)
    other, _ = _job(boss, "Other 17", [bea])
    r = client.post("/work-entries/group", headers=_auth(boss), json={
        "group_id": _group_of(mine), "work_date": TODAY.isoformat(), "hours": "8"})
    assert r.status_code == 201, r.text

    for url in ("/api/tasks", "/api/tasks?status=active"):
        r = client.get(url, headers=_auth(ana))
        assert r.status_code == 200, r.text
        [task] = r.json()
        assert task["id"] == mine
        assert [w["user_id"] for w in task["workers"]] == [ana["id"]]
        assert Decimal(task["hours_today"]) == 8
        assert "Bea 17" not in r.text

    r = client.get(f"/api/tasks/{mine}", headers=_auth(ana))
    assert r.status_code == 200, r.text
    assert [a["user"]["id"] for a in r.json()["assignments"]] == [ana["id"]]
    assert r.json()["groups"] == [] and "Bea 17" not in r.text
    assert client.get(f"/api/tasks/{other}", headers=_auth(ana)).status_code == 404
    # руководитель видит всех, как раньше
    full = client.get(f"/api/tasks/{mine}", headers=_auth(boss)).json()
    assert len(full["assignments"]) == 2 and len(full["groups"]) == 1
    listed = {t["id"]: t for t in client.get("/api/tasks", headers=_auth(boss)).json()}
    assert Decimal(listed[mine]["hours_today"]) == 16 and len(listed[mine]["workers"]) == 2


def _group_of(task_id):
    db = SessionLocal()
    gid = db.query(TaskGroup).filter_by(task_id=task_id).one().id
    db.close()
    return gid


# ---------- 18, 37: руководитель не остаётся без доступа ----------

@pytest.mark.parametrize("body", [{"is_active": False}, {"is_manager": False}])
def test_manager_cannot_switch_himself_off(client, boss, body):
    _person("Segunda 18", is_manager=True)
    r = client.patch(f"/api/users/{boss['id']}", headers=_auth(boss), json=body)
    assert r.status_code == 400, r.text
    me = _user(boss["id"])
    assert me.is_active and me.is_manager


def test_manager_can_still_edit_himself_and_others(client, boss):
    other = _person("Otra 18", is_manager=True)
    r = client.patch(f"/api/users/{boss['id']}", headers=_auth(boss),
                     json={"name": "Jefa 48", "is_active": True, "is_manager": True})
    assert r.status_code == 200, r.text
    r = client.patch(f"/api/users/{other['id']}", headers=_auth(boss),
                     json={"is_manager": False})
    assert r.status_code == 200, r.text
    assert not _user(other["id"]).is_manager


OFF = {
    "delete": lambda c, a, b: c.delete(f"/api/users/{b['id']}", headers=_auth(a)),
    "patch": lambda c, a, b: c.patch(f"/api/users/{b['id']}", headers=_auth(a),
                                     json={"is_active": False}),
    "demote": lambda c, a, b: c.patch(f"/api/users/{b['id']}", headers=_auth(a),
                                      json={"is_manager": False}),
    "telegram": lambda c, a, b: c.delete(f"/api/users/{b['id']}/telegram", headers=_auth(a)),
}


@pytest.fixture
def both_signed_in():
    """Оба запроса прошли проверку входа раньше, чем любой из них что-то записал."""
    barrier = threading.Barrier(2)

    def gated(actor: User = Depends(require_actor)) -> User:
        assert actor.is_manager
        barrier.wait(timeout=10)
        return actor

    app.dependency_overrides[require_manager_dep] = gated
    yield
    app.dependency_overrides.pop(require_manager_dep, None)


@pytest.mark.parametrize("how", list(OFF))
def test_two_managers_switching_each_other_off_at_once(client, boss, both_signed_in, how):
    other = _person("Segunda 37", is_manager=True)
    with ThreadPoolExecutor(2) as pool:
        jobs = [pool.submit(OFF[how], client, boss, other),
                pool.submit(OFF[how], client, other, boss)]
        codes = sorted(j.result().status_code for j in jobs)
    assert codes == [200, 403], codes
    db = SessionLocal()
    able = db.query(User).filter(User.is_manager.is_(True), User.is_active.is_(True),
                                 User.tg_id.is_not(None)).count()
    db.close()
    assert able == 1


def test_switched_off_manager_cannot_finish_a_started_request(client, boss):
    """Вход уже проверен, но до записи человека отключили: его нажатие не выполняется."""
    other = _person("Tardia 37", is_manager=True)
    db = SessionLocal()
    stale = db.get(User, other["id"])
    assert client.delete(f"/api/users/{other['id']}", headers=_auth(boss)).status_code == 200
    with pytest.raises(AppError) as e:
        users_router.deactivate_user(boss["id"], db=db, actor=stale)
    assert e.value.status_code == 403
    db.close()
    assert _user(boss["id"]).is_active


# ---------- 31: уволенный, которого добавляют снова ----------

def _leave_with_history(client, boss, name, phone, *, tg=True) -> tuple[dict, int]:
    person = _person(name, phone=phone, tg=tg)
    job, _ = _job(boss, f"Job {name}", [person])
    r = client.post("/work-entries", headers=_auth(boss), json={
        "task_id": job, "user_id": person["id"],
        "work_date": TODAY.isoformat(), "hours": "8"})
    assert r.status_code == 201, r.text
    assert client.delete(f"/api/users/{person['id']}", headers=_auth(boss)).status_code == 200
    return person, job


def _add(client, boss, name, phone, **extra):
    return client.post("/api/users", headers=_auth(boss), json={
        "name": name, "phone": phone, "hourly_rate": "11", **extra})


@pytest.mark.parametrize("old, new", [
    ("+34 611 480 001", "611480001"),
    ("611 480 002", "+34611480002"),
    ("+380 (67) 480-00-03", "067 480 00 03"),
])
def test_adding_a_left_persons_phone_offers_the_old_card(client, boss, old, new):
    person, _job_id = _leave_with_history(client, boss, f"Ivan {old}", old)
    r = _add(client, boss, "Иван снова", new)
    assert r.status_code == 409, r.text
    body = r.json()
    assert body["code"] == "phone_of_left" and person["name"] in body["detail"]
    assert body["person"]["id"] == person["id"]
    assert Decimal(body["person"]["hourly_rate"]) == 10

    # вернули старую карточку: вход тот же, часы и деньги на месте
    r = client.patch(f"/api/users/{person['id']}", headers=_auth(boss),
                     json={"is_active": True})
    assert r.status_code == 200, r.text
    me = client.get("/api/users/me", headers=_auth(person))
    assert me.status_code == 200, me.text
    assert me.json()["id"] == person["id"]
    assert Decimal(me.json()["total_earned"]) == 80
    assert Decimal(client.get("/api/me/money", headers=_auth(person)).json()["to_pay"]) == 80


def test_other_phone_or_active_person_is_not_offered(client, boss):
    _leave_with_history(client, boss, "Pedro 31", "+34 611 480 010")
    assert _add(client, boss, "Другой", "+34 611 480 011").status_code == 200
    # те же последние девять цифр, но другая страна
    assert _add(client, boss, "Из Украины", "+380 611 480 010").status_code == 200
    assert _add(client, boss, "Без номера", None).status_code == 200
    assert _add(client, boss, "Действующий", "+34 611 480 011").status_code == 200


def test_adding_as_new_anyway_frees_the_old_telegram(client, fake_telegram, boss):
    person, job = _leave_with_history(client, boss, "Luis 31", "+34 611 480 020")
    r = _add(client, boss, "Luis новый", "+34 611 480 020", add_anyway=True)
    assert r.status_code == 200, r.text
    new_id = r.json()["id"]
    assert new_id != person["id"] and _user(person["id"]).tg_id is None
    _share(client, person["tg"], "+34611480020")
    assert _user(new_id).tg_id == person["tg"]
    assert [e.user_id for e in _entries(task_id=job)] == [person["id"]]
    db = SessionLocal()
    assert db.query(AuditLog).filter_by(
        entity="users", entity_id=person["id"], field="tg_id").count() == 1
    db.close()


def test_bot_approval_offers_the_old_card(client, fake_telegram, boss):
    """Уволенный без Telegram на карточке делится номером — это та же ошибка."""
    person, _job_id = _leave_with_history(client, boss, "Marta 31", "+34 611 480 030", tg=False)
    tg = next(_tg)
    fake_telegram.sent.clear()
    _share(client, tg, "34611480030", "Марта")
    [(_, text, markup)] = _to(fake_telegram, boss["tg"])
    assert "Marta 31" in text
    buttons = [b for row in markup["inline_keyboard"] for b in row]
    restore = next(b for b in buttons if b["callback_data"].startswith("acc:restore:"))
    assert "Marta 31" in restore["text"]
    assert len(buttons) == 3

    _press(client, boss["tg"], restore["callback_data"])
    back = _user(person["id"])
    assert back.is_active and back.tg_id == tg
    db = SessionLocal()
    assert db.query(User).filter(User.tg_id == tg).count() == 1
    assert db.query(AccessRequest).filter_by(tg_id=tg).one().status.value == "approved"
    db.close()
    assert [e.hours for e in _entries(user_id=person["id"])] == [Decimal(8)]
    me = client.get("/api/users/me", headers={"X-Telegram-Init-Data": make_init_data(tg)})
    assert me.status_code == 200 and me.json()["id"] == person["id"]
    # второе нажатие ничего не меняет
    fake_telegram.answered.clear()
    _press(client, boss["tg"], restore["callback_data"])
    assert "обработана" in fake_telegram.answered[-1][1]


def test_bot_restore_button_is_checked(client, fake_telegram, boss):
    """Кнопка восстановления не возвращает человека с чужим номером и не слушает работника."""
    person, _ = _leave_with_history(client, boss, "Olga 31", "+34 611 480 040", tg=False)
    tg = next(_tg)
    _share(client, tg, "34611480099")
    db = SessionLocal()
    req = db.query(AccessRequest).filter_by(tg_id=tg).one().id
    db.close()
    _press(client, boss["tg"], f"acc:restore:{req}:{person['id']}")
    assert not _user(person["id"]).is_active
    worker = _person("Curioso 31")
    _press(client, worker["tg"], f"acc:restore:{req}:{person['id']}")
    assert not _user(person["id"]).is_active


# ---------- 41: после отказа можно попроситься снова ----------

def test_rejected_person_can_ask_again(client, fake_telegram, boss):
    tg = next(_tg)
    _share(client, tg, "+34611480050")
    db = SessionLocal()
    req = db.query(AccessRequest).filter_by(tg_id=tg).one().id
    db.close()
    _press(client, boss["tg"], f"acc:reject:{req}")
    fake_telegram.sent.clear()
    _share(client, tg, "+34611480050")
    assert "Заявка отправлена" in _to(fake_telegram, tg)[-1][1]
    [(_, _, markup)] = _to(fake_telegram, boss["tg"])
    assert markup["inline_keyboard"][0][0]["callback_data"] == f"acc:approve:{req}"
    fake_telegram.sent.clear()
    _share(client, tg, "+34611480050")
    assert "на рассмотрении" in _to(fake_telegram, tg)[-1][1]
    assert _to(fake_telegram, boss["tg"]) == []
    _press(client, boss["tg"], f"acc:approve:{req}")
    db = SessionLocal()
    assert db.query(User).filter(User.tg_id == tg).one().is_active
    db.close()


# ---------- 45: чужой запрос к боту ----------

@pytest.mark.parametrize("secret", ["wrong", "é-secret", "\xff\xfe", ""])
@pytest.mark.parametrize("body", [b"{}", b"not json", b"[1]", b"\xff"])
def test_wrong_webhook_secret_is_always_403(client, secret, body):
    r = client.post("/bot/webhook", content=body, headers={
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": secret.encode("latin-1")})
    assert r.status_code == 403, r.text


def test_bad_body_with_right_secret_is_not_a_server_error(client):
    for body in (b"not json", b"[1]"):
        r = client.post("/bot/webhook", content=body,
                        headers={**H, "Content-Type": "application/json"})
        assert r.status_code == 422, r.text


def test_non_ascii_init_data_signature_is_401(client, boss):
    r = client.get("/api/users/me", headers={
        "X-Telegram-Init-Data": "auth_date=1&hash=%C3%A9&user=%7B%7D"})
    assert r.status_code == 401, r.text


# ---------- 19: защитные заголовки ----------

@pytest.mark.parametrize("path", ["/", "/app", "/app/static/app.js", "/health",
                                  "/app/static/sms.html", "/api/users/me"])
def test_security_headers(client, path):
    r = client.get(path)
    csp = dict(part.strip().split(" ", 1) for part in
               r.headers["content-security-policy"].split(";"))
    assert csp["default-src"] == "'self'"
    assert csp["script-src"] == "'self' https://telegram.org"
    # Telegram Web открывает приложение в рамке: полный запрет встраивания его сломает
    assert "https://web.telegram.org" in csp["frame-ancestors"].split()
    assert "x-frame-options" not in r.headers
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["referrer-policy"] == "same-origin"
    assert r.headers["strict-transport-security"].startswith("max-age=")


def test_offers_say_when_the_old_card_is_a_managers(client, fake_telegram, boss):
    """Вернуть карточку бывшего руководителя — вернуть и его права: об этом говорим."""
    gone = _person("Antes Jefe 31", is_manager=True, tg=False, phone="+34 611 480 060")
    worker, _job_id = _leave_with_history(client, boss, "Obrero 31", "+34 611 480 061", tg=False)
    assert client.delete(f"/api/users/{gone['id']}", headers=_auth(boss)).status_code == 200

    body = _add(client, boss, "Снова", "+34 611 480 060").json()
    assert body["person"]["is_manager"] is True
    for person, phone, warned in ((gone, "34611480060", True), (worker, "34611480061", False)):
        fake_telegram.sent.clear()
        _share(client, next(_tg), phone)
        [(_, text, _)] = _to(fake_telegram, boss["tg"])
        assert person["name"] in text and ("права руководителя" in text) is warned, text


@pytest.mark.parametrize("first, second", [
    ("restore", "reject"), ("restore", "approve"), ("reject", "restore"),
    ("approve", "reject"),
])
def test_two_managers_answer_one_request_at_once(client, fake_telegram, boss,
                                                 monkeypatch, first, second):
    """Решает только первое нажатие, даже если оба прочитали заявку «ожидает»."""
    other = _person("Segunda 41", is_manager=True)
    n = next(_tg)
    phone = f"34611{n}"
    person, _job_id = _leave_with_history(client, boss, f"Dos {n}", "+" + phone, tg=False)
    tg = next(_tg)
    _share(client, tg, phone)
    db = SessionLocal()
    req = db.query(AccessRequest).filter_by(tg_id=tg).one().id
    db.close()
    # оба нажатия уже прочитали заявку, когда первое начинает писать
    barrier = threading.Barrier(2)
    look_up = bot_router._user_by_tg

    def both_read(db_, tg_id):
        found = look_up(db_, tg_id)
        if tg_id == tg:
            barrier.wait(timeout=10)
        return found

    monkeypatch.setattr(bot_router, "_user_by_tg", both_read)
    data = {"restore": f"acc:restore:{req}:{person['id']}",
            "approve": f"acc:approve:{req}", "reject": f"acc:reject:{req}"}
    fake_telegram.sent.clear()
    with ThreadPoolExecutor(2) as pool:
        for job in [pool.submit(_press, client, boss["tg"], data[first]),
                    pool.submit(_press, client, other["tg"], data[second])]:
            job.result()

    db = SessionLocal()
    status = db.query(AccessRequest).filter_by(id=req).one().status.value
    linked = db.query(User).filter(User.tg_id == tg).count()
    restored = db.get(User, person["id"]).is_active
    db.close()
    assert (status, linked) in (("approved", 1), ("rejected", 0))
    assert not (restored and status == "rejected")
    told = [m for m in _to(fake_telegram, tg)]
    assert len(told) == 1, told


@pytest.mark.parametrize("case", ["already_signed_in", "other_was_first", "cannot_restore"])
def test_database_is_free_while_telegram_answers_an_undecided_press(
        client, fake_telegram, boss, monkeypatch, case):
    """UPDATE, не изменивший строк, тоже держит запись SQLite: до сети транзакция закрыта."""
    tg = next(_tg)
    _share(client, tg, f"34622{tg}")
    db = SessionLocal()
    req = db.query(AccessRequest).filter_by(tg_id=tg).one().id
    db.close()
    look_up = bot_router._user_by_tg

    def decided_meanwhile(db_, tg_id):
        if tg_id != tg:
            return look_up(db_, tg_id)
        other = SessionLocal()
        other.execute(update(AccessRequest).where(AccessRequest.id == req)
                      .values(status=AccessRequestStatus.rejected))
        other.commit()
        other.close()
        return object() if case == "already_signed_in" else None

    if case != "cannot_restore":
        monkeypatch.setattr(bot_router, "_user_by_tg", decided_meanwhile)
    free = []

    def answer(cbq, text):
        probe = sqlite3.connect(engine.url.database, timeout=0)
        try:
            probe.execute("BEGIN IMMEDIATE")
            free.append(True)
        except sqlite3.OperationalError:
            free.append(False)
        finally:
            probe.close()

    monkeypatch.setattr(bot_router, "_answer_callback", answer)
    # вернуть карточку работающего человека нельзя
    data = f"acc:restore:{req}:{boss['id']}" if case == "cannot_restore" else f"acc:approve:{req}"
    _press(client, boss["tg"], data)

    assert free == [True]
