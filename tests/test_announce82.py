"""«Написать людям», «как проехать» и причина исправления на языке человека (доска #82)."""
import json
from datetime import timedelta
from decimal import Decimal

import pytest

from app.db import Base, SessionLocal, engine
from app.errors import AppError
from app.models import (
    Client,
    DayAssignment,
    Location,
    SentOriginal,
    Setting,
    Task,
    TaskAssignment,
    TaskStatus,
    Translation,
    User,
    WorkerNotice,
)
from app.services import translate
from app.services.command import model
from app.tz import today_local
from tests.conftest import init_for, seed_manager, send_notices

TODAY = today_local()
RU = "Завтра в 7 у канала, возьмите перчатки."
ES = "Mañana a las ⟨1⟩ junto al canal. Traed guantes."
UK = "Завтра о ⟨1⟩ біля каналу, візьміть рукавички."


class Model:
    """Переводы по словарю; чего в нём нет — «ES: …» с теми же метками."""

    def __init__(self):
        self.asked, self.down = [], False

    def __call__(self, system, content, max_tokens=0):
        self.asked.append(content)
        if self.down:
            raise AppError(503, "err_command_model")
        text = content.split('"""\n')[1].split('\n"""')[0]
        same = {"ru": text, "es": ES if "канала" in text else f"ES {text}",
                "uk": UK if "канала" in text else f"UK {text}"}
        return json.dumps(same, ensure_ascii=False)


@pytest.fixture
def w(fake_telegram, tmp_path, monkeypatch):
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    (tmp_path / "anthropic.key").write_text("test-key\n", encoding="utf-8")
    monkeypatch.setenv("VOICE_DIR", str(tmp_path))
    fake = Model()
    monkeypatch.setattr(model, "ask", fake)
    translate._asked.clear()
    # Фоновый перевод — сразу, в этом же потоке.
    monkeypatch.setattr(translate, "later", lambda text: text and translate._quietly(text))
    boss = seed_manager()
    with SessionLocal() as db:
        people = {
            "Оксана": User(name="Оксана", lang="ru", tg_id=200001),
            "Тарас": User(name="Тарас", lang="uk", tg_id=200002),
            "Juan": User(name="Juan", lang="es", tg_id=200003, hourly_rate=Decimal(10)),
            "Fatima": User(name="Fatima", lang="es"),  # без Telegram
            "Ушёл": User(name="Ушёл", lang="es", tg_id=200009, is_active=False),
        }
        client_ = Client(name="Pérez")
        db.add_all([*people.values(), client_])
        db.flush()
        place = Location(name="Campo", client_id=client_.id)
        db.add(place)
        jobs = {title: Task(title=title, client_id=client_.id, created_by=boss["id"],
                            status=TaskStatus.active, locations=[place]) for title in ("Сбор", "Полив")}
        db.add_all(jobs.values())
        db.commit()
        out = {"boss": boss, "p": {n: u.id for n, u in people.items()},
               "tg": {n: u.tg_id for n, u in people.items()},
               "j": {n: j.id for n, j in jobs.items()}, "client": client_.id, "place": place.id,
               "model": fake, "tg_sent": fake_telegram}
    send_notices()
    fake_telegram.sent.clear()
    fake_telegram.answered.clear()
    fake.asked.clear()
    # announce шлёт своим именем send_message
    from app.services import announce
    monkeypatch.setattr(announce, "send_message",
                        lambda chat, text, reply_markup=None: fake_telegram.sent.append(
                            (chat, text, reply_markup)))
    return out


def _put(w, name, job, day=TODAY):
    with SessionLocal() as db:
        db.add(DayAssignment(work_date=day, user_id=w["p"][name], task_id=w["j"][job],
                             created_by=w["boss"]["id"]))
        db.add(TaskAssignment(task_id=w["j"][job], user_id=w["p"][name]))
        db.commit()


def _post(client, w, path, status=200, who=None, **body):
    r = client.post(f"/api/messages/{path}", json=body, headers=init_for(who or w["boss"]))
    assert r.status_code == status, r.text
    return r.json()


def _to(w, name):
    return [(text, markup) for chat, text, markup in w["tg_sent"].sent if chat == w["tg"][name]]


def _buttons(markup):
    return [b for row in (markup or {}).get("inline_keyboard", []) for b in row]


def _press(client, tg_id, data):
    r = client.post("/bot/webhook", headers={"X-Telegram-Bot-Api-Secret-Token": "test"}, json={
        "callback_query": {"id": "1", "from": {"id": tg_id}, "data": data,
                           "message": {"chat": {"id": tg_id}}}})
    assert r.status_code == 200, r.text


# ---------- объявление ----------

def test_everyone_gets_it_in_own_language_and_sees_who_will_not(client, w):
    shown = _post(client, w, "preview", to="all", text=RU)
    assert [(g["lang"], g["translated"], g["names"]) for g in shown["groups"]] == [
        ("ru", True, ["Оксана"]), ("uk", True, ["Тарас"]), ("es", True, ["Juan"])]
    assert shown["no_telegram"] == ["Fatima"]
    assert shown["groups"][2]["text"] == ES.replace("⟨1⟩", "7")
    assert w["tg_sent"].sent == []  # просмотр никому не шлёт

    body = {"to": "all", "text": RU, "seen": shown["seen"], "request_id": "announce-000001"}
    assert _post(client, w, "send", **body)["sent"] == 3
    assert len(w["model"].asked) == 1  # за перевод заплатили один раз
    [(ru, no_button)] = _to(w, "Оксана")
    assert ru == f"📣 <b>Объявление</b>\n{RU}" and no_button is None
    [(es, markup)] = _to(w, "Juan")
    assert es == f"📣 <b>Aviso</b>\n{ES.replace('⟨1⟩', '7')}"
    [button] = _buttons(markup)
    assert button["text"] == "Ver original"
    assert len(w["tg_sent"].sent) == 3  # ни отправителю, ни уволенному

    # Повтор после потерянного ответа второй раз не шлёт.
    assert _post(client, w, "send", **body) == {"sent": 3, "repeated": True}
    assert len(w["tg_sent"].sent) == 3

    w["tg_sent"].sent.clear()
    _press(client, w["tg"]["Juan"], button["callback_data"])
    assert [(c, t) for c, t, _ in w["tg_sent"].sent] == [(w["tg"]["Juan"], RU)]
    w["tg_sent"].sent.clear()
    for stranger in (999999, w["tg"]["Ушёл"]):
        _press(client, stranger, button["callback_data"])
    _press(client, w["tg"]["Juan"], "orig:999")
    _press(client, w["tg"]["Juan"], "orig:x")
    assert w["tg_sent"].sent == []


def test_one_job_means_placed_today_or_tomorrow(client, w):
    _put(w, "Juan", "Сбор")
    _put(w, "Тарас", "Сбор", TODAY + timedelta(days=1))
    _put(w, "Оксана", "Сбор", TODAY - timedelta(days=1))
    _put(w, "Fatima", "Полив")
    options = client.get("/api/messages/options", headers=init_for(w["boss"])).json()
    assert [(j["title"], j["count"]) for j in options["jobs"]] == [("Полив", 1), ("Сбор", 2)]
    shown = _post(client, w, "preview", to="job", task_id=w["j"]["Сбор"], text=RU)
    assert sorted(n for g in shown["groups"] for n in g["names"]) == ["Juan", "Тарас"]
    assert shown["no_telegram"] == []


def test_one_person_and_nobody_is_never_everyone(client, w):
    shown = _post(client, w, "preview", to="person", user_id=w["p"]["Juan"], text=RU)
    assert [g["names"] for g in shown["groups"]] == [["Juan"]]
    for body in ({"to": "person"}, {"to": "person", "user_id": w["boss"]["id"]},
                 {"to": "person", "user_id": w["p"]["Ушёл"]}):
        _post(client, w, "preview", status=422, text=RU, **body)
    _post(client, w, "preview", status=404, to="job", text=RU)
    _post(client, w, "preview", status=422, to="all", text="   ")
    _post(client, w, "preview", status=422, to="all", text="x" * 1001)
    _post(client, w, "send", status=422, to="person", user_id=w["p"]["Fatima"], text=RU, seen=[])
    assert w["tg_sent"].sent == []


def test_changed_list_of_people_is_asked_again(client, w):
    _put(w, "Juan", "Сбор")
    shown = _post(client, w, "preview", to="job", task_id=w["j"]["Сбор"], text=RU)
    _put(w, "Тарас", "Сбор")
    _post(client, w, "send", status=409, to="job", task_id=w["j"]["Сбор"], text=RU,
          seen=shown["seen"])
    assert w["tg_sent"].sent == []


def test_no_translation_is_said_before_sending_and_original_goes(client, w):
    w["model"].down = True
    shown = _post(client, w, "preview", to="all", text=RU)
    assert [g["translated"] for g in shown["groups"]] == [False, False, False]
    assert [g["text"] for g in shown["groups"]] == [RU] * 3
    _post(client, w, "send", to="all", text=RU, seen=shown["seen"])
    [(text, markup)] = _to(w, "Juan")
    assert text.endswith(RU) and markup is None


def test_only_manager_may_write(client, w):
    worker = {"id": 100}
    with SessionLocal() as db:
        db.get(User, w["p"]["Juan"]).tg_id = 100000 + worker["id"]
        db.commit()
    for path, body in (("preview", {"to": "all", "text": RU}),
                       ("send", {"to": "all", "text": RU, "seen": []})):
        _post(client, w, path, status=403, who=worker, **body)
    assert client.get("/api/messages/options", headers=init_for(worker)).status_code == 403


def test_text_is_not_markup(client, w):
    text = "<b>стоп</b> & <a href=x>сюда</a>"
    shown = _post(client, w, "preview", to="person", user_id=w["p"]["Juan"], text=text)
    _post(client, w, "send", to="person", user_id=w["p"]["Juan"], text=text, seen=shown["seen"])
    [(sent, _)] = _to(w, "Juan")
    assert "&lt;b&gt;стоп&lt;/b&gt; &amp;" in sent and "<a href=x>" not in sent


# ---------- голосом ----------

def _say(client, w, commands, text="объяви"):
    r = client.post("/api/command/check", headers=init_for(w["boss"]), json={
        "text": text, "key": "0123456789abcdef", "draft": {"commands": commands, "unknown": []}})
    assert r.status_code == 200, r.text
    return r.json()


def test_voice_opens_the_screen_and_sends_nothing(client, w):
    _put(w, "Juan", "Сбор")
    plan = _say(client, w, [{"type": "announce", "to": "job", "job": w["j"]["Сбор"], "text": RU}],
                "объяви всем на сборе " + RU)
    assert (plan["status"], plan["announce"]) == ("announce", {
        "to": "job", "task_id": w["j"]["Сбор"], "user_id": None, "text": RU})
    # Кому не сказано — приложение спросит само, а не пошлёт всем.
    assert _say(client, w, [{"type": "announce", "text": RU}])["announce"]["to"] is None
    assert w["tg_sent"].sent == []
    with SessionLocal() as db:
        assert db.query(SentOriginal).count() == 0


@pytest.mark.parametrize(("heard", "written", "kept"), [
    ("объяви всем: завтра в семь у канала", "Завтра в 7 у канала", True),
    ("объяви всем: завтра в 7:30 у канала", "Завтра в 7:30 у канала", True),
    ("объяви всем: завтра в семь у канала", "Завтра в 17 у канала", False),
    ("объяви всем: завтра в 7 у канала", "Завтра в 8 у канала", False),
    ("объяви всем: завтра в семнадцать у канала", "Завтра в 7 у канала", False),
    ("объяви всем: выходим в 7:30", "Выходим в 7", False),
    ("объяви всем: выходим в 7:30", "30", False),
    ("объяви всем: работаем с 7 до 8", "Работаем с 8 до 7", False),
    ("объяви всем: выходим в 7", "Выходим в семнадцать", False),
    ("объяви всем что все идём на поле", "Всё идём на поле", True),
    # Отрезать можно только обращение: без «не» приказ меняется на обратный.
    ("объяви всем: не приходите завтра", "приходите завтра", False),
    ("скажи всем никто не выходит", "выходит", False),
    ("объяви всем: в семь выходим", "выходим", False),
    ("оголоси всім людям: завтра вихідний", "завтра вихідний", True),
    ("diles a todos que mañana no hay trabajo", "mañana no hay trabajo", True),
    ("объяви всем: берите другое ведро", "Берите 2 ведро", False),
    ("скажи всем объявление на воротах не срывать", "на воротах не срывать", False),
    ("объяви всем: работы завтра не будет", "завтра не будет", False),
    ("объяви всем: по одному не заходить", "одному не заходить", False),
    ("объяви всем: людей не брать", "не брать", False),
    ("скажи всем: передайте ключи Петру", "ключи Петру", False),
    ("объяви всем: выходим в 7, 30 ящиков берём", "Выходим в 7:30 ящиков берем", False),
])
def test_voice_text_never_gets_a_number_nobody_said(client, w, heard, written, kept):
    plan = _say(client, w, [{"type": "announce", "to": "all", "text": written}], heard)
    # Числа не те — в окно уходит фраза как сказана, а не переписанная моделью.
    assert plan["announce"]["text"] == (written if kept else heard)


def test_the_job_or_person_in_the_address_may_be_cut(client, w):
    _put(w, "Juan", "Сбор")
    plan = _say(client, w, [{"type": "announce", "to": "job", "job": w["j"]["Сбор"],
                             "text": "берите перчатки"}],
                "напиши людям на сборе: берите перчатки")
    assert plan["announce"]["text"] == "берите перчатки"
    plan = _say(client, w, [{"type": "announce", "to": "person", "person": w["p"]["Juan"],
                             "text": "берите перчатки"}], "скажи Хуану: берите перчатки")
    assert plan["announce"]["text"] == "берите перчатки"


@pytest.mark.parametrize(("job", "heard", "written", "kept"), [
    ("Мандарины", "объяви всем на мандаринах: берите перчатки", "берите перчатки", True),
    ("Сбор мандаринов", "напиши людям на сборе мандаринов: берите перчатки",
     "берите перчатки", True),
    ("Апельсины", "отправь всем на апельсинах сообщение: берите перчатки",
     "берите перчатки", True),
    ("Апельсины", "сделай объявление людям на апельсинах: берите перчатки",
     "берите перчатки", True),
    ("Поле 3", "скажи людям на поле 3, берите перчатки", "берите перчатки", True),
    ("Поле 3", "скажи людям на поле: 3 ящика не брать", "ящика не брать", False),
    ("Сбор", "скажи людям на сборе: работы завтра не будет", "завтра не будет", False),
    ("Сбор", "напиши людям на сборе: по одному не заходить", "одному не заходить", False),
    ("Полив", "скажи людям на поливе полив отменяется", "отменяется", False),
    ("Сбор мандаринов", "скажи людям на сборе мандарины не трогать", "не трогать", False),
    ("Мандарины", "объяви всем мандаринов не брать", "не брать", False),
    ("Поле 3", "скажи людям на поле три ящика не брать", "ящика не брать", False),
    ("Поле 7", "скажи людям на поле семена не брать: склад", "не брать склад", False),
    ("Сбор", "скажи людям на сборе всем быть в 7", "быть в 7", False),
    ("Сбор", "напиши на сборе людям: берите перчатки", "берите перчатки", True),
    ("Сбор", "напиши по сбору всем что берите перчатки", "берите перчатки", True),
    ("Обрезка на поле", "напиши людям на обрезке на поле: берите перчатки",
     "берите перчатки", True),
    ("Recogida de naranjas", "di a la cuadrilla de recogida de naranjas: traed guantes",
     "traed guantes", True),
    ("Бригада", "скажи бригаде: берите перчатки", "берите перчатки", True),
    ("Поле 3", "напиши людям на третьем поле, берите перчатки", "берите перчатки", True),
])
def test_only_the_address_of_a_job_message_is_cut(client, w, job, heard, written, kept):
    i = w["j"]["Полив" if job == "Полив" else "Сбор"]
    with SessionLocal() as db:  # та же работа под названием из примера
        db.get(Task, i).title = job
        db.commit()
    plan = _say(client, w, [{"type": "announce", "to": "job", "job": i,
                             "text": written}], heard)
    assert plan["announce"]["text"] == (written if kept else heard)


def test_preview_shows_the_translation_already_paid_for(client, w, monkeypatch):
    """Модель перестала отвечать, а на один язык перевод уже есть: на проверке он же,
    что уйдёт."""
    with SessionLocal() as db:
        db.add(Translation(digest=translate._digest(RU), lang="es", text="ES есть"))
        db.commit()

    def down(*args, **kwargs):
        raise AppError(503, "cmd_model_down")

    monkeypatch.setattr(model, "ask", down)
    shown = _post(client, w, "preview", to="all", text=RU)
    got = {g["lang"]: (g["text"], g["translated"]) for g in shown["groups"]}
    assert got["es"] == ("ES есть", True) and got["uk"] == (RU, False)


def test_an_old_note_that_failed_is_ordered_again_only_hours_later(w, monkeypatch):
    ordered = []
    monkeypatch.setattr(translate, "later", ordered.append)
    now = [1000.0]
    monkeypatch.setattr(translate.time, "monotonic", lambda: now[0])
    for step in (0, 60, translate.RETRY_AFTER):
        now[0] += step
        translate.later_missing(["Въезд у канала"], {})
    assert ordered == ["Въезд у канала"] * 2


def test_voice_announcement_is_said_on_its_own(client, w):
    plan = _say(client, w, [{"type": "announce", "to": "all", "text": RU},
                            {"type": "week_start", "weekday": 2}])
    assert plan["status"] == "check"
    [stopped] = [s for s in plan["steps"] if s["type"] == "announce"]
    assert stopped["stop"] and not stopped["calls"]


# ---------- «как проехать» и причина исправления ----------

def _note(client, w, note):
    r = client.patch(f"/api/clients/{w['client']}/locations/{w['place']}", json={"note": note},
                     headers=init_for(w["boss"]))
    assert r.status_code == 200, r.text


def _assign(client, w, job, *names):
    r = client.post("/api/day/assign", headers=init_for(w["boss"]), json={
        "task_id": w["j"][job], "user_ids": [w["p"][n] for n in names], "mode": "add"})
    assert r.status_code == 200, r.text


def test_place_note_comes_translated_with_the_original_at_hand(client, w):
    _note(client, w, "Въезд у канала с 7")
    _assign(client, w, "Сбор", "Juan", "Оксана")
    send_notices()
    [(es, markup)] = _to(w, "Juan")
    assert ES.replace("⟨1⟩", "7") in es and "Въезд" not in es
    original = [b for b in _buttons(markup) if b.get("callback_data")]
    [(ru, ru_markup)] = _to(w, "Оксана")
    assert "Въезд у канала с 7" in ru and not any(b.get("callback_data") for b in _buttons(ru_markup))
    w["tg_sent"].sent.clear()
    _press(client, w["tg"]["Juan"], original[0]["callback_data"])
    assert [t for _, t, _ in w["tg_sent"].sent] == ["Campo:\nВъезд у канала с 7"]
    w["tg_sent"].sent.clear()
    _press(client, w["tg"]["Оксана"], original[0]["callback_data"])
    assert w["tg_sent"].sent == []  # чужое


def test_worker_screen_reads_the_cache_and_never_calls_the_model(client, w, monkeypatch):
    juan = {"id": 100}
    with SessionLocal() as db:
        db.get(User, w["p"]["Juan"]).tg_id = 100000 + juan["id"]
        db.get(Location, w["place"]).note = "Въезд у канала с 7"  # перевода ещё нет
        db.commit()
    _put(w, "Juan", "Сбор")

    def screen():
        r = client.get("/api/me/today", headers=init_for(juan))
        assert r.status_code == 200, r.text
        return r.json()["tasks"][0]["locations"][0]

    ordered = []  # фоновый перевод: в тесте только записываем, что заказано
    monkeypatch.setattr(translate, "later", ordered.append)
    for _ in range(2):  # пометка старше перевода: заказали один раз, экран не ждал
        loc = screen()
        assert loc["note"] == "Въезд у канала с 7" and "note_original" not in loc
    assert ordered == ["Въезд у канала с 7"] and w["model"].asked == []
    translate.translate(ordered[0])
    loc = screen()
    assert loc["note"] == ES.replace("⟨1⟩", "7") and loc["note_original"] == "Въезд у канала с 7"
    assert len(ordered) == 1


def test_saving_a_note_translates_it(client, w):
    _note(client, w, "Ворота справа")
    assert len(w["model"].asked) == 1
    with SessionLocal() as db:
        assert translate.lookup(db, "Ворота справа", "es")
    _note(client, w, "Ворота справа")  # не изменили
    assert len(w["model"].asked) == 1


def test_no_translation_sends_the_original_and_tells_the_manager_once_a_day(client, w):
    w["model"].down = True
    _note(client, w, "Въезд у канала")
    _assign(client, w, "Сбор", "Juan")
    send_notices()
    [(es, _)] = _to(w, "Juan")
    assert "Въезд у канала" in es
    told = [t for chat, t, _ in w["tg_sent"].sent if chat == 100001]
    assert len(told) == 1 and "без перевода" in told[0]
    _assign(client, w, "Сбор", "Тарас")
    send_notices()
    assert len([t for chat, t, _ in w["tg_sent"].sent if chat == 100001]) == 1
    with SessionLocal() as db:
        assert db.get(Setting, f"translate_told:{w['boss']['id']}").value == TODAY.isoformat()


def test_correction_reason_is_translated_and_hours_stay(client, w):
    _put(w, "Juan", "Сбор")
    r = client.post("/api/day/person-hours", headers=init_for(w["boss"]), json={
        "task_id": w["j"]["Сбор"], "user_id": w["p"]["Juan"], "hours": "8"})
    assert r.status_code == 200, r.text
    send_notices()
    w["tg_sent"].sent.clear()
    with SessionLocal() as db:
        entry = client.get("/work-entries", headers=init_for(w["boss"])).json()[0]["id"]
        assert db.query(WorkerNotice).count() == 0
    r = client.patch(f"/work-entries/{entry}", headers=init_for(w["boss"]),
                     json={"hours": "6.5", "reason": "Ушёл раньше на 2 часа"})
    assert r.status_code == 200, r.text
    send_notices()
    [(text, markup)] = _to(w, "Juan")
    assert "Motivo: ES Ушёл раньше на 2 часа" in text and "6,5 h" in text
    assert any(b.get("callback_data", "").startswith("orig:") for b in _buttons(markup))


def test_without_a_key_nothing_changes_and_nobody_is_bothered(client, w, tmp_path):
    (tmp_path / "anthropic.key").unlink()
    _note(client, w, "Въезд у канала")
    _assign(client, w, "Сбор", "Juan")
    send_notices()
    assert len(w["tg_sent"].sent) == 1 and w["model"].asked == []
    assert "Въезд у канала" in w["tg_sent"].sent[0][1]

