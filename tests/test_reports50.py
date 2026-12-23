"""Отчёты, «кто что менял», «было» в истории (доска #50, аудит #41, находки 15, 16, 20, 38, 39, 43)."""
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import SessionLocal
from app.models import (
    AccessRequest,
    AccessRequestStatus,
    AuditLog,
    Client,
    DayAssignment,
    Location,
    Task,
    TaskAssignment,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.services import work_entries as entries_svc
from app.tz import today_local
from tests.conftest import init_for, seed_manager

TODAY = today_local()
YESTERDAY = TODAY - timedelta(days=1)


def _person(db, name, rate="10.00", **kw):
    u = User(name=name, hourly_rate=Decimal(rate), is_active=kw.pop("is_active", True), **kw)
    db.add(u)
    db.flush()
    u.tg_id = 100000 + u.id
    return u


def _job(db, title, client, fields=(), by=None, **kw):
    t = Task(title=title, client_id=client, status=kw.pop("status", TaskStatus.active),
             created_by=by, **kw)
    db.add(t)
    db.flush()
    for loc in fields:
        db.add(TaskLocation(task_id=t.id, location_id=loc))
    return t


def _hours(db, user, task, day, hours, by):
    if not db.query(TaskAssignment).filter_by(task_id=task, user_id=user).first():
        db.add(TaskAssignment(task_id=task, user_id=user))
    e = WorkEntry(user_id=user, task_id=task, work_date=day, hours=Decimal(hours),
                  rate_snapshot=Decimal("10.00"), entered_by=by)
    db.add(e)
    db.flush()
    return e


@pytest.fixture()
def world(client):
    """Два заказчика с одним именем, два человека с одним именем, работы с 1 и 2 полями."""
    from app.db import Base, engine
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    boss = seed_manager()
    db = SessionLocal()
    b = boss["id"]
    ana1, ana2 = _person(db, "Ana"), _person(db, "Ana")
    gone = _person(db, "Pedro", is_active=False)
    c1, c2 = Client(name="Finca"), Client(name="Finca")
    db.add_all([c1, c2])
    db.flush()
    north = Location(client_id=c1.id, name="Norte")
    south = Location(client_id=c1.id, name="Sur")
    other = Location(client_id=c2.id, name="Norte")
    db.add_all([north, south, other])
    db.flush()
    one = _job(db, "Poda", c1.id, [north.id], by=b)
    two = _job(db, "Riego", c1.id, [north.id, south.id], by=b)
    none = _job(db, "Varios", c2.id, [], by=b, status=TaskStatus.done)
    old = _job(db, "Vieja", c2.id, [other.id], by=b)
    _hours(db, ana1.id, one.id, TODAY, "8", b)
    _hours(db, ana2.id, two.id, TODAY, "6", b)
    _hours(db, gone.id, none.id, TODAY, "4", b)
    _hours(db, ana1.id, old.id, TODAY - timedelta(days=40), "5", b)
    db.commit()
    ids = {"boss": boss, "ana1": ana1.id, "ana2": ana2.id, "gone": gone.id,
           "c1": c1.id, "c2": c2.id, "north": north.id, "south": south.id, "other": other.id,
           "one": one.id, "two": two.id, "none": none.id, "old": old.id}
    db.close()
    return ids


def _get(client, w, url):
    r = client.get(url, headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text
    return r.json()


def _summary(client, w, start=TODAY, end=TODAY):
    return _get(client, w, f"/api/reports/summary?start={start}&end={end}")


def _fields(summary):
    return {tuple(f["ids"]): float(f["hours"]) for f in summary["fields"]}


# ---------- Отчёты ----------

def test_hours_go_to_the_only_field_and_several_fields_are_named(client, world):
    s = _summary(client, world)
    assert _fields(s) == {
        (world["north"],): 8.0,
        (world["north"], world["south"]): 6.0,
        (): 4.0,
    }
    both = next(f for f in s["fields"] if len(f["ids"]) == 2)
    assert both["name"] == "Norte, Sur"
    assert both["client_name"] == "Finca"


def test_same_names_are_not_merged_and_the_gone_person_has_a_name(client, world):
    s = _summary(client, world, TODAY - timedelta(days=60))
    people = {p["user_id"]: (p["name"], float(p["hours"])) for p in s["people"]}
    assert people == {world["ana1"]: ("Ana", 13.0), world["ana2"]: ("Ana", 6.0),
                      world["gone"]: ("Pedro", 4.0)}
    clients = {c["client_id"]: float(c["hours"]) for c in s["clients"]}
    assert clients == {world["c1"]: 14.0, world["c2"]: 9.0}


def test_jobs_are_counted_for_the_chosen_period(client, world):
    assert _summary(client, world)["jobs"] == {"total": 3, "active": 2, "done": 1}
    old = TODAY - timedelta(days=40)
    assert _summary(client, world, old, old)["jobs"] == {"total": 1, "active": 1, "done": 0}
    assert float(_summary(client, world)["hours"]) == 18.0
    assert float(_summary(client, world)["gross"]) == 180.0


def test_person_hours_by_day_show_field(client, world):
    r = _get(client, world, f"/api/reports/user/{world['ana2']}?start={TODAY}&end={TODAY}")
    [day] = r["days"]
    assert (day["task"], day["location"], float(day["hours"])) == ("Riego", "Norte, Sur", 6.0)


def test_week_of_reports_starts_like_money(client, world):
    boss = init_for(world["boss"])
    day = (TODAY.weekday() + 3) % 7  # не понедельник и не сегодня
    assert client.put("/api/payroll/week-start", headers=boss,
                      json={"week_start": day}).status_code == 200
    week = _get(client, world, "/api/payroll/week-start")
    weeks = _get(client, world, "/api/payroll/weeks")
    assert (week["week_start"], week["week_end"]) == (weeks["week_start"], weeks["week_end"])


# ---------- Поля старых работ ----------

def test_old_hours_stay_on_their_field_when_the_job_gets_another(client, world):
    boss = init_for(world["boss"])
    r = client.patch(f"/api/tasks/{world['one']}", headers=boss,
                     json={"location_ids": [world["south"]]})
    assert r.status_code == 200, r.text
    assert _fields(_summary(client, world))[(world["north"],)] == 8.0
    # новые часы идут уже в новое поле
    db = SessionLocal()
    _hours(db, world["ana2"], world["one"], TODAY, "2", world["boss"]["id"])
    db.commit()
    db.close()
    assert _fields(_summary(client, world))[(world["south"],)] == 2.0


def test_client_change_keeps_the_field_of_recorded_hours(client, world):
    boss = init_for(world["boss"])
    r = client.patch(f"/api/tasks/{world['one']}", headers=boss, json={"client_id": world["c2"]})
    assert r.status_code == 200, r.text
    assert _fields(_summary(client, world))[(world["north"],)] == 8.0


def test_hours_stay_with_the_client_of_their_field_when_the_job_moves(client, world):
    """Заказчики тёзки: различаем по id, а не по имени."""
    boss = init_for(world["boss"])
    client.patch(f"/api/clients/{world['c2']}", headers=boss, json={"name": "Otra"})
    client.patch(f"/api/tasks/{world['one']}", headers=boss, json={"client_id": world["c2"]})
    summary = _summary(client, world)
    row = next(f for f in summary["fields"] if f["ids"] == [world["north"]])
    assert row["client_name"] == "Finca"
    hours = {c["client_id"]: float(c["hours"]) for c in summary["clients"]}
    assert hours == {world["c1"]: 14.0, world["c2"]: 4.0}
    at_field = _get(client, world, f"/api/reports/location/{world['north']}")
    assert float(at_field["total_hours"]) == 8.0
    old_client = _get(client, world, f"/api/reports/client/{world['c1']}")
    assert float(old_client["total_hours"]) == 14.0
    new_client = _get(client, world, f"/api/reports/client/{world['c2']}")
    assert float(new_client["total_hours"]) == 9.0  # 4 ч на «Varios» и 5 ч на «Vieja»


def test_new_client_does_not_take_the_fields_of_the_old_one(client, world):
    r = client.patch(f"/api/tasks/{world['one']}", headers=init_for(world["boss"]),
                     json={"client_id": world["c2"], "location_ids": [world["north"]]})
    assert r.status_code == 400, r.text
    db = SessionLocal()
    assert db.get(Task, world["one"]).client_id == world["c1"]
    db.close()


def test_new_client_of_a_job_without_fields_is_one_line_in_the_journal(client, world):
    client.patch(f"/api/tasks/{world['none']}", headers=init_for(world["boss"]),
                 json={"client_id": world["c1"], "location_ids": []})
    db = SessionLocal()
    assert [r.field for r in db.query(AuditLog).filter_by(entity="tasks")] == ["client_id"]
    db.close()


def test_person_card_and_own_hours_name_the_field(client, world):
    db = SessionLocal()
    ana = db.get(User, world["ana2"])
    me = {"id": ana.id, "tg_id": ana.tg_id, "name": ana.name}
    db.close()
    r = client.get("/api/me/history", headers=init_for(me))
    assert [e["location"] for e in r.json()] == ["Norte, Sur"], r.text
    card = _get(client, world, f"/api/users/{world['ana2']}/summary")
    assert [e["location"] for e in card["last_entries"]] == ["Norte, Sur"]


@pytest.mark.parametrize("field", ["north", "south"])
def test_field_with_hours_is_not_removed(client, world, field):
    r = client.delete(f"/api/clients/{world['c1']}/locations/{world[field]}",
                      headers=init_for(world["boss"]))
    assert r.status_code == 400, r.text
    db = SessionLocal()
    assert db.query(TaskLocation).filter_by(location_id=world[field]).count()
    db.close()


def test_field_that_was_taken_off_a_job_with_hours_is_still_not_removed(client, world):
    boss = init_for(world["boss"])
    client.patch(f"/api/tasks/{world['two']}", headers=boss, json={"location_ids": []})
    r = client.delete(f"/api/clients/{world['c1']}/locations/{world['south']}", headers=boss)
    assert r.status_code == 400, r.text


def test_unused_field_is_removed(client, world):
    boss = init_for(world["boss"])
    r = client.post(f"/api/clients/{world['c1']}/locations", headers=boss, json={"name": "Este"})
    r = client.delete(f"/api/clients/{world['c1']}/locations/{r.json()['id']}", headers=boss)
    assert r.status_code == 200, r.text


# ---------- 0 часов из таблицы ----------

def test_recorded_hours_can_be_set_to_zero_and_the_person_leaves_the_job(client, world):
    boss = init_for(world["boss"])
    db = SessionLocal()
    entry = db.query(WorkEntry).filter_by(user_id=world["ana1"], task_id=world["one"]).one()
    db.add(DayAssignment(work_date=TODAY, user_id=world["ana1"], task_id=world["one"],
                         created_by=world["boss"]["id"]))
    db.commit()
    entry_id = entry.id
    db.close()
    r = client.patch(f"/work-entries/{entry_id}", headers=boss,
                     json={"hours": "0", "reason": "болел", "was": "8"})
    assert r.status_code == 200, r.text
    db = SessionLocal()
    assert db.get(WorkEntry, entry_id).hours == 0
    # иначе «Всем по N» вернул бы часы тому, кто не работал
    assert not db.query(DayAssignment).filter_by(user_id=world["ana1"]).count()
    db.close()


# ---------- «Было» при одновременной правке ----------

def test_history_says_what_was_before_when_two_phones_edit_at_once(client, world, monkeypatch):
    boss = init_for(world["boss"])
    db = SessionLocal()
    entry_id = db.query(WorkEntry).filter_by(user_id=world["ana1"], task_id=world["one"]).one().id
    db.close()
    log = entries_svc.log_change

    def slow(*args, **kwargs):
        time.sleep(0.2)  # второй запрос успевает прочитать то же самое
        return log(*args, **kwargs)

    monkeypatch.setattr(entries_svc, "log_change", slow)
    with ThreadPoolExecutor(2) as pool:
        res = [f.result() for f in [
            pool.submit(client.patch, f"/work-entries/{entry_id}", headers=boss,
                        json={"hours": h}) for h in ("7", "6")]]
    assert [r.status_code for r in res] == [200, 200], [r.text for r in res]
    db = SessionLocal()
    rows = db.query(AuditLog).filter_by(entity="work_entries", entity_id=entry_id,
                                        field="hours").order_by(AuditLog.id).all()
    final = db.get(WorkEntry, entry_id).hours
    db.close()
    assert [Decimal(r.old_value) for r in rows] == [Decimal(8), Decimal(rows[0].new_value)]
    assert Decimal(rows[1].new_value) == final


# ---------- «Кто что менял» ----------

def _changes(client, w, query=""):
    return _get(client, w, f"/api/reports/changes{query}")


def test_job_create_edit_and_finish_are_in_the_journal(client, world):
    boss = init_for(world["boss"])
    r = client.post("/api/tasks", headers=boss, json={
        "title": "Cosecha", "client_id": world["c1"], "location_ids": [world["north"]],
        "status": "active", "created_by": 0})
    assert r.status_code == 200, r.text
    tid = r.json()["id"]
    client.patch(f"/api/tasks/{tid}", headers=boss, json={
        "title": "Vendimia", "location_ids": [world["south"]], "date_start": str(YESTERDAY)})
    client.patch(f"/api/tasks/{tid}", headers=boss, json={"status": "done"})
    db = SessionLocal()
    rows = {(r.field, r.old_value, r.new_value)
            for r in db.query(AuditLog).filter_by(entity="tasks", entity_id=tid)}
    db.close()
    assert rows == {
        ("created", None, "Cosecha"),
        ("title", "Cosecha", "Vendimia"),
        ("locations", "Norte", "Sur"),
        ("date_start", None, str(YESTERDAY)),
        ("status", "active", "done"),
    }


def test_saving_a_job_without_changes_writes_nothing(client, world):
    boss = init_for(world["boss"])
    r = client.patch(f"/api/tasks/{world['one']}", headers=boss, json={
        "title": "Poda", "description": None, "location_ids": [world["north"]]})
    assert r.status_code == 200, r.text
    db = SessionLocal()
    assert not db.query(AuditLog).filter_by(entity="tasks").count()
    db.close()


def test_approval_in_the_bot_is_in_the_journal(client, world, fake_telegram):
    db = SessionLocal()
    req = AccessRequest(tg_id=555001, name="Nuevo", phone="+34600111222",
                        status=AccessRequestStatus.pending)
    db.add(req)
    db.commit()
    req_id = req.id
    db.close()
    r = client.post("/bot/webhook", headers={"X-Telegram-Bot-Api-Secret-Token": "test"}, json={
        "update_id": 1, "callback_query": {
            "id": "1", "data": f"acc:approve:{req_id}",
            "from": {"id": 100000 + world["boss"]["id"]}}})
    assert r.status_code == 200, r.text
    db = SessionLocal()
    user = db.query(User).filter_by(tg_id=555001).one()
    [row] = db.query(AuditLog).filter_by(entity="users", entity_id=user.id, field="created")
    assert (row.actor_id, row.new_value) == (world["boss"]["id"], "Nuevo")
    db.close()


def test_who_changed_what_reads_in_plain_words(client, world):
    boss = init_for(world["boss"])
    db = SessionLocal()
    entry_id = db.query(WorkEntry).filter_by(user_id=world["ana1"], task_id=world["one"]).one().id
    db.close()
    client.patch(f"/work-entries/{entry_id}", headers=boss, json={"hours": "7.5", "reason": "ошибка"})
    client.patch(f"/api/users/{world['ana2']}", headers=boss, json={"hourly_rate": "12"})
    client.patch(f"/api/tasks/{world['one']}", headers=boss, json={"status": "done"})
    items = _changes(client, world)["items"]
    assert [i["who"] for i in items] == ["Босс"] * 3
    done, rate, hours = items  # новое сверху
    assert "Poda" in done["what"]
    assert "Ana" in rate["what"] and "10" in rate["detail"] and "12" in rate["detail"]
    assert "Ana" in hours["what"] and "7,5" in hours["detail"] and "ошибка" in hours["detail"]


def test_changes_come_in_pages(client, world):
    boss = init_for(world["boss"])
    for i in range(5):
        client.patch(f"/api/users/{world['ana2']}", headers=boss, json={"name": f"Ana {i}"})
    first = _changes(client, world, "?limit=2")
    second = _changes(client, world, f"?limit=2&before={first['next']}")
    last = _changes(client, world, f"?limit=2&before={second['next']}")
    assert (len(first["items"]), len(second["items"]), len(last["items"])) == (2, 2, 1)
    assert last["next"] is None


def test_close_all_address_is_gone(client, world):
    r = client.post("/api/payroll/close", headers=init_for(world["boss"]),
                    json={"period_end": str(TODAY)})
    assert r.status_code in (404, 405)


def test_workers_do_not_see_reports(client, world):
    for url in ("/api/reports/changes", f"/api/reports/summary?start={TODAY}&end={TODAY}",
                "/api/payroll/week-start"):
        r = client.get(url, headers=init_for({"id": world["ana1"]}))
        assert r.status_code == 403, url


# ---------- Скорость ----------

def test_answers_are_compressed_by_the_app(client, world):
    r = client.get("/app/static/app.js", headers={"Accept-Encoding": "gzip"})
    assert r.headers.get("content-encoding") == "gzip"


def test_language_change_reads_as_a_language_not_a_code(client, world):
    boss = init_for(world["boss"])
    client.patch(f"/api/users/{world['ana2']}", headers=boss, json={"lang": "uk"})
    db = SessionLocal()
    row = db.query(AuditLog).filter_by(entity="users", field="lang").one()
    assert (row.old_value, row.new_value) == ("ru", "uk")
    # строки, записанные до исправления, лежат с внутренним именем
    db.add(AuditLog(actor_id=world["boss"]["id"], entity="users", entity_id=world["ana2"],
                    field="lang", old_value="Lang.uk", new_value="Lang.es"))
    db.commit()
    db.close()
    details = [i["detail"] for i in _changes(client, world)["items"]]
    assert details == ["Українська → Español", "Русский → Українська"]
