"""Отчёт заказчику на испанском: дни, люди, часы — без денег (доска #79)."""
from datetime import date, timedelta
from decimal import Decimal

import pytest

from app.bot import telegram
from app.db import Base, SessionLocal, engine
from app.models import (
    AuditLog,
    Client,
    DayAssignment,
    EsName,
    Lang,
    Location,
    Task,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.services import client_report as spanish
from app.services import client_report_pdf
from app.tz import today_local
from tests.conftest import init_for, seed_manager

TODAY = today_local()
# прошлые дни одной недели, чтобы «часы не записаны» не зависели от дня запуска
DAY1 = TODAY - timedelta(days=3)
DAY2 = TODAY - timedelta(days=2)
DAY3 = TODAY - timedelta(days=1)


def _person(db, name, rate="12.50", lang=Lang.ru, **kw):
    u = User(name=name, hourly_rate=Decimal(rate), lang=lang, is_active=True, **kw)
    db.add(u)
    db.flush()
    u.tg_id = 100000 + u.id
    return u


def _job(db, title, client, fields, by):
    t = Task(title=title, client_id=client, status=TaskStatus.active, created_by=by)
    db.add(t)
    db.flush()
    for loc in fields:
        db.add(TaskLocation(task_id=t.id, location_id=loc))
    return t


def _hours(db, user, task, day, hours, by, **kw):
    db.add(WorkEntry(user_id=user, task_id=task, work_date=day, hours=Decimal(hours),
                     rate_snapshot=Decimal("12.50"), entered_by=by, **kw))
    db.flush()


@pytest.fixture()
def world(client):
    """Antonio: работы на кириллице, без поля, на двух полях; чужой заказчик; 0 ч."""
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    boss = seed_manager()
    b = boss["id"]
    db = SessionLocal()
    olena = _person(db, "Олена Щербак", lang=Lang.uk)
    ivan = _person(db, "Иван Ющенко")
    jose = _person(db, "José García", lang=Lang.es)
    antonio, pedro = Client(name="Антонио"), Client(name="Pedro")
    db.add_all([antonio, pedro])
    db.flush()
    f1 = Location(client_id=antonio.id, name="Mandarinas 3")
    f2 = Location(client_id=antonio.id, name="Поле у реки")
    f3 = Location(client_id=pedro.id, name="Sur")
    db.add_all([f1, f2, f3])
    db.flush()
    pick = _job(db, "Сбор мандаринов", antonio.id, [f1.id], b)
    both = _job(db, "Poda", antonio.id, [f1.id, f2.id], b)
    bare = _job(db, "Переноска ящиков", antonio.id, [], b)
    other = _job(db, "Riego", pedro.id, [f3.id], b)
    _hours(db, olena.id, pick.id, DAY1, "7.5", b)
    _hours(db, ivan.id, pick.id, DAY1, "7.5", b)
    # тот же день, вторая работа у одного и того же человека
    _hours(db, ivan.id, bare.id, DAY1, "1.25", b)
    _hours(db, jose.id, both.id, DAY2, "8", b)
    _hours(db, olena.id, other.id, DAY2, "6", b)      # чужой заказчик
    _hours(db, jose.id, pick.id, DAY3, "0", b)        # не был — не в счёт
    db.commit()
    ids = {"boss": boss, "olena": olena.id, "ivan": ivan.id, "jose": jose.id,
           "antonio": antonio.id, "pedro": pedro.id, "f1": f1.id, "f2": f2.id,
           "pick": pick.id, "both": both.id, "bare": bare.id, "other": other.id}
    db.close()
    return ids


def _get(client, world, start=DAY1, end=TODAY, who=None, client_id=None):
    return client.get(
        f"/api/reports/client-es/{client_id or world['antonio']}?start={start}&end={end}",
        headers=init_for(who or world["boss"]))


def _build(world, start=DAY1, end=TODAY, client_id=None):
    db = SessionLocal()
    try:
        return spanish.build(db, client_id or world["antonio"], start, end)
    finally:
        db.close()


def _save(client, world, source, es):
    r = client.put("/api/reports/es-names", json={"source": source, "es": es},
                   headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text


# ---------- расчёт и текст ----------

def test_total_matches_reports(client, world):
    summary = client.get(f"/api/reports/summary?start={DAY1}&end={TODAY}",
                         headers=init_for(world["boss"])).json()
    row = next(c for c in summary["clients"] if c["client_id"] == world["antonio"])
    body = _get(client, world).json()
    assert Decimal(str(body["total_hours"])) == Decimal(str(row["hours"])) == Decimal("24.25")
    assert "Total: 24,25 horas" in body["text"]


def test_days_count_a_person_once(client, world):
    report = _build(world)
    first = report["days"][0]
    assert first["people"] == 2 and first["hours"] == Decimal("16.25")
    assert [(j["people"], j["hours"]) for j in first["jobs"]] == [
        (2, Decimal("15.0")), (1, Decimal("1.25"))]
    assert [d["date"] for d in report["days"]] == [DAY1, DAY2]  # 0 ч — не день


def test_text_has_fields_latin_names_and_no_money(client, world):
    text = _get(client, world).json()["text"]
    for part in ("Informe de trabajo", "Recogida de mandarinas", "Sin parcela",
                 "Olena Shcherbak 7,5 h", "Ivan Yushchenko 1,25 h", "José García 8 h",
                 "• Poda (Mandarinas 3, Поле у реки)"):
        assert part in text, part
    # чужие поле, работа и часы не попадают; денег и ставок нет
    for part in ("Sur", "Riego", "€", "12,5", "12.5", "Pedro"):
        assert part not in text, part


def test_hours_stay_with_the_field_owner_after_client_change(client, world):
    """Работу передали другому заказчику: старые часы остаются в отчёте прежнего."""
    r = client.patch(f"/api/tasks/{world['pick']}", json={"client_id": world["pedro"]},
                     headers=init_for(world["boss"]))
    assert r.status_code == 200, r.text
    assert _build(world)["total"] == Decimal("24.25")


def test_no_hours_in_period(client, world):
    body = _get(client, world, start=date(2000, 1, 1), end=date(2000, 1, 31)).json()
    assert body["text"] == "" and Decimal(str(body["total_hours"])) == 0


def test_missing_hours_are_warned_and_not_in_text(client, world):
    db = SessionLocal()
    for user in (world["jose"], world["ivan"]):
        db.add(DayAssignment(work_date=DAY3, user_id=user, task_id=world["both"],
                             created_by=world["boss"]["id"]))
    db.commit()
    db.close()
    body = _get(client, world).json()
    assert body["missing"] == [{"date": DAY3.isoformat(), "people": 2}]
    assert [d["date"] for d in _build(world)["days"]] == [DAY1, DAY2]
    # чужому заказчику это не показывают
    assert _get(client, world, client_id=world["pedro"]).json()["missing"] == []


@pytest.mark.parametrize("start, end, words", [
    (date(2026, 12, 5), date(2026, 12, 5), "5 de diciembre de 2026"),
    (date(2026, 12, 1), date(2026, 12, 31), "Del 1 al 31 de diciembre de 2026"),
    (date(2026, 11, 30), date(2026, 12, 6), "Del 30 de noviembre al 6 de diciembre de 2026"),
    (date(2026, 12, 28), date(2027, 1, 3),
     "Del 28 de diciembre de 2026 al 3 de enero de 2027"),
])
def test_period_words(start, end, words):
    assert spanish.period_es(start, end) == words


@pytest.mark.parametrize("name, lang, latin", [
    ("Олена Щербак", Lang.uk, "Olena Shcherbak"),
    ("Юлія Яременко", Lang.uk, "Yuliia Yaremenko"),
    ("Мар'яна Гнатюк", Lang.uk, "Mariana Hnatiuk"),
    ("Сергей Подъёмов", Lang.ru, "Sergey Podyomov"),
    ("ЖАННА", Lang.ru, "ZHANNA"),
    ("José García", Lang.es, "José García"),
])
def test_latin_names(name, lang, latin):
    assert spanish.latin(name, lang) == latin


def test_access(client, world):
    worker = {"id": world["ivan"]}
    assert _get(client, world, who=worker).status_code == 403
    assert client.get(f"/api/reports/client-es/{world['antonio']}?start={DAY1}&end={TODAY}"
                      ).status_code == 401
    for method, url, body in (
            ("put", "/api/reports/es-names", {"source": "Пол", "es": "x"}),
            ("post", f"/api/reports/client-es/{world['antonio']}/pdf",
             {"start": str(DAY1), "end": str(TODAY), "seen": "x"})):
        r = client.request(method.upper(), url, json=body, headers=init_for(worker))
        assert r.status_code == 403, url


def test_bad_requests(client, world):
    assert _get(client, world, start=TODAY, end=DAY1).status_code == 422
    assert _get(client, world, client_id=999).status_code == 404


# ---------- испанские названия ----------

def test_suggestions_and_unknown_names(client, world):
    names = {n["source"]: n for n in _get(client, world).json()["names"]}
    assert names["Сбор мандаринов"] == {
        "source": "Сбор мандаринов", "es": "Recogida de mandarinas", "saved": False}
    assert names["Антонио"]["es"] == "" and names["Поле у реки"]["es"] == ""
    assert names["Переноска ящиков"]["es"] == ""
    assert "José García" not in names and "Poda" not in names  # латиницу не спрашиваем


def test_saved_names_are_used_again(client, world):
    _save(client, world, "Антонио", "Antonio")
    _save(client, world, "  поле   У реки ", "Campo del río")  # регистр и пробелы не важны
    _save(client, world, "Сбор мандаринов", "Cosecha de mandarinas")
    body = _get(client, world).json()
    assert "Cliente: Antonio" in body["text"] and "Campo del río" in body["text"]
    assert "• Cosecha de mandarinas" in body["text"]
    assert all(n["saved"] for n in body["names"] if n["source"] != "Переноска ящиков")


def test_remembered_suggestion_does_not_replace_a_typed_name(client, world):
    """Окно открыто на втором телефоне: его подсказка не затирает уже набранное."""
    _save(client, world, "Сбор мандаринов", "Cosecha")
    r = client.put("/api/reports/es-names", headers=init_for(world["boss"]),
                   json={"source": "Сбор мандаринов", "es": "Recogida de mandarinas",
                         "only_new": True})
    assert r.status_code == 200
    assert "• Cosecha" in _get(client, world).json()["text"]


def test_long_name_can_be_translated(client, world):
    long = "Сбор ящиков с дальнего участка " * 12
    db = SessionLocal()
    db.get(Task, world["pick"]).title = long
    db.commit()
    db.close()
    _save(client, world, long, "Recogida de cajas")
    assert "• Recogida de cajas" in _get(client, world).json()["text"]


def test_forgetting_a_name_brings_back_the_suggestion(client, world):
    _save(client, world, "Сбор мандаринов", "Cosecha")
    _save(client, world, "Сбор мандаринов", "")
    body = _get(client, world).json()
    assert "Recogida de mandarinas" in body["text"]
    db = SessionLocal()
    assert db.query(EsName).count() == 1  # строка остаётся: id не уходит другому названию
    db.close()


def test_name_changes_are_logged_once(client, world):
    _save(client, world, "Антонио", "Antonio")
    _save(client, world, "Антонио", "Antonio")
    db = SessionLocal()
    rows = db.query(AuditLog).filter(AuditLog.entity == "es_names").all()
    assert [(r.old_value, r.new_value) for r in rows] == [(None, "Antonio")]
    db.close()
    log = client.get("/api/reports/changes", headers=init_for(world["boss"])).json()
    assert "По-испански: Антонио" in str(log) and "Antonio" in str(log)


def test_name_does_not_change_recorded_data(client, world):
    _save(client, world, "Сбор мандаринов", "Cosecha")
    db = SessionLocal()
    assert db.get(Task, world["pick"]).title == "Сбор мандаринов"
    db.close()


# ---------- PDF ----------

def test_pdf_renders_cyrillic_and_long_names():
    pytest.importorskip("fpdf")
    name = "Очень длинное название поля без перевода " * 6
    workers = [(f"Nombre Apellido {i}", Decimal("7.5")) for i in range(60)]
    day = {"date": date(2026, 12, 1), "people": 60, "hours": Decimal(450),
           "jobs": [{"title": name, "place": name, "people": 60, "hours": Decimal(450),
                     "workers": workers},
                    {"title": "x" * 300, "place": "Sin parcela", "people": 1,
                     "hours": Decimal(1), "workers": [("Ñoño Áé", Decimal(1))]}]}
    report = {"client_es": name, "start": date(2026, 12, 1), "end": date(2026, 12, 31),
              "jobs": [name], "places": [name], "days": [day] * 8, "total": Decimal(3608)}
    data = client_report_pdf.render(report)
    assert data.startswith(b"%PDF") and len(data) > 5000


@pytest.fixture()
def sent(monkeypatch):
    calls, answer = [], {"ok": True}

    def fake(chat_id, filename, data, caption):
        calls.append((chat_id, filename, data, caption))
        return answer["ok"]

    monkeypatch.setattr(telegram, "send_document", fake)
    return calls, answer


def _pdf(client, world, seen, start=DAY1, end=TODAY):
    return client.post(f"/api/reports/client-es/{world['antonio']}/pdf",
                       json={"start": str(start), "end": str(end), "seen": seen},
                       headers=init_for(world["boss"]))


def test_pdf_goes_to_the_manager(client, world, sent):
    pytest.importorskip("fpdf")
    calls, _ = sent
    r = _pdf(client, world, _get(client, world).json()["seen"])
    assert r.status_code == 200, r.text
    (chat, filename, data, caption), = calls
    assert chat == 100000 + world["boss"]["id"]
    assert filename == f"Informe Антонио {DAY1} {TODAY}.pdf"
    assert data.startswith(b"%PDF") and "Антонио" in caption


def test_pdf_refused_when_hours_changed_since_shown(client, world, sent):
    seen = _get(client, world).json()["seen"]
    db = SessionLocal()
    entry = db.query(WorkEntry).filter(WorkEntry.task_id == world["both"]).one()
    entry.hours = Decimal(9)
    db.commit()
    db.close()
    r = _pdf(client, world, seen)
    assert r.status_code == 409 and not sent[0]


def test_pdf_empty_period(client, world, sent):
    old = (date(2000, 1, 1), date(2000, 1, 31))
    seen = _get(client, world, *old).json()["seen"]
    r = _pdf(client, world, seen, *old)
    assert r.status_code == 409 and not sent[0]


def test_pdf_not_delivered_says_so(client, world, sent):
    pytest.importorskip("fpdf")
    sent[1]["ok"] = False
    r = _pdf(client, world, _get(client, world).json()["seen"])
    assert r.status_code == 502 and "Старт" in r.json()["detail"]


@pytest.mark.parametrize("status, ok", [(200, True), (403, False)])
def test_send_document_waits_for_telegram(monkeypatch, status, ok):
    seen = {}

    def post(url, **kw):
        seen.update(url=url, **kw)
        return type("R", (), {"status_code": status, "text": ""})()

    monkeypatch.setattr(telegram, "BOT_TOKEN", "1:x")
    monkeypatch.setattr(telegram._client, "post", post)
    assert telegram.send_document(7, "a.pdf", b"%PDF", "c") is ok
    assert seen["url"].endswith("/sendDocument") and seen["data"]["chat_id"] == "7"
