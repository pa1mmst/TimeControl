"""Голосом вместо ручного ввода (доска #78): вопросы, показ перед «Да» и запись.

Модель здесь не вызывается: тест даёт готовое предложение (draft), а запросы из шагов
отправляет настоящим адресам так же, как приложение после «Да».
"""
import hashlib
import io
import json
import subprocess
import sys
import time
import wave
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

import anthropic
import httpx2
import pytest

from app.db import SessionLocal
from app.models import (
    Advance,
    Client,
    DayAssignment,
    InventoryHolding,
    InventoryItem,
    Location,
    Payout,
    Task,
    TaskStatus,
    User,
    UserRate,
    WorkEntry,
)
from app.services import rates, speech
from app.services.command import draft as drafts
from app.services.command import model, names, prompt
from app.tz import today_local
from tests.conftest import init_for, seed_manager

TODAY = today_local()
YESTERDAY = TODAY - timedelta(days=1)


@pytest.fixture
def w(fake_telegram):
    """Каждому тесту — свои данные."""
    from app.db import Base, engine
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    boss = seed_manager()
    db = SessionLocal()
    people = {n: User(name=n, hourly_rate=Decimal(10), phone=p) for n, p in {
        "Ahmed Benali": "+34611000001", "Juan García": "+34611000002",
        "Андрій Мельник": "+380671112233", "Сергій Мельник": None, "Fatima Zahra": None}.items()}
    gone = User(name="Rachid Ouali", is_active=False, phone="+34699888777")
    cl, other = Client(name="Pedro Ruiz"), Client(name="Lucía Vega")
    db.add_all([*people.values(), gone, cl, other])
    db.flush()
    fields = {n: Location(name=n, client_id=c.id) for n, c in {
        "Huerta Norte": cl, "La Loma": cl, "El Pinar": other}.items()}
    db.add_all(fields.values())
    items = {n: InventoryItem(name=n, stock=q) for n, q in {"Секатор": 5, "Перчатки": 10}.items()}
    db.add_all(items.values())
    db.flush()
    jobs = {}
    for title, field in {"Обрезка": "Huerta Norte", "Полив": "La Loma", "Прополка": "El Pinar"}.items():
        jobs[title] = Task(title=title, client_id=fields[field].client_id, created_by=boss["id"],
                           status=TaskStatus.active, date_start=TODAY - timedelta(days=5),
                           locations=[fields[field]])
    db.add_all(jobs.values())
    db.commit()
    out = {"boss": boss, "gone": gone.id, "clients": {"pedro": cl.id, "lucia": other.id}}
    for kind, rows in {"p": people, "f": fields, "i": items, "j": jobs}.items():
        out[kind] = {name: row.id for name, row in rows.items()}
    db.close()
    return out


def check(client, w, text, commands, *, unknown=(), answers=None, skip=(), status=200):
    r = client.post("/api/command/check", headers=init_for(w["boss"]), json={
        "text": text, "key": hashlib.md5(json.dumps([text, commands]).encode()).hexdigest()[:16], "answers": answers or {}, "skip": list(skip),
        "draft": {"commands": commands, "unknown": list(unknown)}})
    assert r.status_code == status, r.text
    return r.json()


def _fill(value, made):
    if isinstance(value, str) and value in made:
        return made[value]
    if isinstance(value, list):
        return [_fill(v, made) for v in value]
    if isinstance(value, dict):
        return {k: _fill(v, made) for k, v in value.items()}
    return value


def run(client, w, plan, status=200):
    """«Да»: запросы по порядку, как их отправляет приложение (58b_command.js)."""
    assert plan["status"] == "check", plan
    made, last = {}, None
    for call in [c for s in plan["steps"] for c in s["calls"]]:
        path = call["path"]
        for ref, got in made.items():
            path = path.replace(ref, str(got))
        last = client.request(call["method"], path, json=_fill(call["body"], made),
                              headers=init_for(w["boss"]))
        assert last.status_code == status, last.text
        if "save" in call:
            made[call["save"]["as"]] = last.json()[call["save"]["field"]]
    return last.json()


def place(w, title, *people, day=TODAY):
    db = SessionLocal()
    db.add_all(DayAssignment(work_date=day, user_id=w["p"][n], task_id=w["j"][title],
                             created_by=w["boss"]["id"]) for n in people)
    db.commit()
    db.close()


def worked(w, title, hours, *people, day=TODAY):
    db = SessionLocal()
    db.add_all(WorkEntry(work_date=day, user_id=w["p"][n], task_id=w["j"][title], hours=hours,
                         rate_snapshot=10, entered_by=w["boss"]["id"]) for n in people)
    db.commit()
    db.close()


def hours_of(w, day=TODAY):
    db = SessionLocal()
    byid = {v: k for k, v in w["p"].items()} | {}
    jobs = {v: k for k, v in w["j"].items()}
    out = {(byid.get(e.user_id, e.user_id), jobs.get(e.task_id, e.task_id)): float(e.hours)
           for e in db.query(WorkEntry).filter(WorkEntry.work_date == day)}
    db.close()
    return out


def rows(plan, step=0):
    return {r["name"]: r for r in plan["steps"][step]["rows"]}


# ---------- часы ----------

def test_everyone_hours_go_to_all_on_job_and_named_get_their_own(client, w):
    place(w, "Обрезка", "Ahmed Benali", "Juan García", "Fatima Zahra")
    plan = check(client, w, "всем на обрезке по восемь, а Ахмеду шесть", [
        {"type": "hours", "everyone": True, "job": w["j"]["Обрезка"], "hours": 8},
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 6}])
    assert set(rows(plan)) == {"Juan García", "Fatima Zahra"}
    assert rows(plan, 1)["Ahmed Benali"]["value"] == "6 ч"
    assert hours_of(w) == {}  # до «Да» ничего не записано
    run(client, w, plan)
    assert hours_of(w) == {("Juan García", "Обрезка"): 8, ("Fatima Zahra", "Обрезка"): 8,
                           ("Ahmed Benali", "Обрезка"): 6}


def test_everyone_keeps_hours_written_before(client, w):
    place(w, "Обрезка", "Ahmed Benali", "Juan García")
    worked(w, "Обрезка", 5, "Ahmed Benali")
    plan = check(client, w, "всем по восемь", [{"type": "hours", "everyone": True, "hours": 8}])
    assert rows(plan)["Ahmed Benali"]["off"] and not rows(plan)["Juan García"]["off"]
    run(client, w, plan)
    assert hours_of(w) == {("Ahmed Benali", "Обрезка"): 5, ("Juan García", "Обрезка"): 8}


def test_everyone_names_people_with_two_jobs_instead_of_guessing(client, w):
    place(w, "Обрезка", "Ahmed Benali", "Juan García")
    place(w, "Полив", "Ahmed Benali")
    plan = check(client, w, "всем по восемь", [{"type": "hours", "everyone": True, "hours": 8}])
    assert set(rows(plan)) == {"Juan García"}
    assert "Ahmed Benali" in " ".join(plan["steps"][0]["notes"])


def test_correction_shows_was_and_becomes(client, w):
    worked(w, "Обрезка", 6, "Ahmed Benali", day=YESTERDAY)
    plan = check(client, w, "вчера у Ахмеда было восемь", [
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 8,
         "day": YESTERDAY.isoformat()}])
    row = rows(plan)["Ahmed Benali"]
    assert (row["was"], row["value"]) == ("6 ч", "8 ч")
    run(client, w, plan)
    assert hours_of(w, YESTERDAY) == {("Ahmed Benali", "Обрезка"): 8}


def test_did_not_work_is_zero(client, w):
    worked(w, "Обрезка", 6, "Ahmed Benali")
    plan = check(client, w, "Ахмед сегодня не работал", [
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 0}])
    assert rows(plan)["Ahmed Benali"]["value"] == "не работал(а)"
    run(client, w, plan)
    assert hours_of(w) == {("Ahmed Benali", "Обрезка"): 0}


def test_job_not_known_is_asked_then_written(client, w):
    cmd = [{"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 7}]
    plan = check(client, w, "Ахмеду семь часов", cmd)
    (q,) = plan["questions"]
    assert plan["status"] == "ask" and plan["steps"] == []
    assert {o["label"] for o in q["options"]} == {"Обрезка", "Полив", "Прополка"}
    plan = check(client, w, "Ахмеду семь часов", cmd, answers={q["id"]: w["j"]["Полив"]})
    run(client, w, plan)
    assert hours_of(w) == {("Ahmed Benali", "Полив"): 7}


def test_hours_not_heard_are_asked(client, w):
    place(w, "Обрезка", "Ahmed Benali")
    cmd = [{"type": "hours", "people": [w["p"]["Ahmed Benali"]]}]
    (q,) = check(client, w, "запиши Ахмеду часы", cmd)["questions"]
    assert q["kind"] == "number"
    plan = check(client, w, "запиши Ахмеду часы", cmd, answers={q["id"]: "7,5"})
    assert rows(plan)["Ahmed Benali"]["value"] == "7,5 ч"
    for bad in ("", "abc", "-3", "NaN", "7,555"):
        assert check(client, w, "запиши Ахмеду часы", cmd,
                     answers={q["id"]: bad})["status"] == "ask", bad


def test_too_many_hours_and_future_day_are_refused_before_yes(client, w):
    worked(w, "Полив", 20, "Ahmed Benali")
    place(w, "Обрезка", "Ahmed Benali")
    plan = check(client, w, "Ахмеду восемь на обрезке", [
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 8, "job": w["j"]["Обрезка"]}])
    assert plan["status"] == "nothing" and rows(plan)["Ahmed Benali"]["off"]
    plan = check(client, w, "завтра Ахмеду восемь", [
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 8,
         "day": (TODAY + timedelta(days=1)).isoformat()}])
    assert plan["status"] == "nothing" and plan["steps"][0]["stop"]


def test_two_jobs_in_one_phrase(client, w):
    plan = check(client, w, "Ахмеду четыре на обрезке и четыре на поливе", [
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 4, "job": w["j"]["Обрезка"]},
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 4, "job": w["j"]["Полив"]}])
    run(client, w, plan)
    assert hours_of(w) == {("Ahmed Benali", "Обрезка"): 4, ("Ahmed Benali", "Полив"): 4}


def test_change_made_meanwhile_is_not_overwritten(client, w):
    place(w, "Обрезка", "Ahmed Benali")
    plan = check(client, w, "Ахмеду восемь", [
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 8}])
    worked(w, "Обрезка", 5, "Ahmed Benali")  # другой телефон успел раньше
    run(client, w, plan, status=409)
    assert hours_of(w) == {("Ahmed Benali", "Обрезка"): 5}


# ---------- не угадывать ----------

def test_model_choice_between_two_melnyks_is_questioned(client, w):
    """Модель выбрала сама, а во фразе только фамилия: спрашиваем."""
    place(w, "Обрезка", "Андрій Мельник", "Сергій Мельник")
    cmd = [{"type": "hours", "people": [w["p"]["Сергій Мельник"]], "hours": 8}]
    (q,) = check(client, w, "Мельнику восемь часов", cmd)["questions"]
    assert {o["label"] for o in q["options"][:q["likely"]]} == {"Андрій Мельник", "Сергій Мельник"}
    assert check(client, w, "Сергею Мельнику восемь часов", cmd)["status"] == "check"
    plan = check(client, w, "Мельнику восемь часов", cmd,
                 answers={q["id"]: w["p"]["Андрій Мельник"]})
    assert set(rows(plan)) == {"Андрій Мельник"}


def test_name_not_in_the_phrase_is_questioned(client, w):
    place(w, "Обрезка", "Fatima Zahra")
    cmd = [{"type": "hours", "people": [w["p"]["Fatima Zahra"]], "hours": 8}]
    assert check(client, w, "Пете восемь часов", cmd)["status"] == "ask"


def test_unknown_person_from_model(client, w):
    place(w, "Обрезка", "Андрій Мельник")
    cmd = [{"type": "hours", "people": [-1], "hours": 8}]
    unknown = [{"ref": -1, "kind": "person", "heard": "Мельнику",
                "options": [w["p"]["Андрій Мельник"], w["p"]["Сергій Мельник"]]}]
    (q,) = check(client, w, "Мельнику восемь", cmd, unknown=unknown)["questions"]
    assert "Мельнику" in q["text"] and q["likely"] == 2 and len(q["options"]) == 6
    # Ответ не из списка — не ответ.
    again = check(client, w, "Мельнику восемь", cmd, unknown=unknown, answers={q["id"]: w["gone"]})
    assert again["status"] == "ask"


def test_ids_the_model_made_up_are_questions(client, w):
    plan = check(client, w, "Ахмеду аванс", [
        {"type": "advance", "people": [9999], "amount": 50}])
    assert plan["status"] == "ask"
    plan = check(client, w, "верни Рашиду", [
        {"type": "advance", "people": [w["gone"]], "amount": 50}])
    assert plan["status"] == "ask"


def test_same_job_on_two_fields_is_narrowed_by_where_people_are(client, w):
    db = SessionLocal()
    db.get(Task, w["j"]["Полив"]).title = "Обрезка"
    db.commit()
    db.close()
    cmd = [{"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 8,
            "job": w["j"]["Обрезка"]}]
    assert check(client, w, "Ахмеду восемь на обрезке", cmd)["status"] == "ask"
    place(w, "Полив", "Ahmed Benali")
    plan = check(client, w, "Ахмеду восемь на обрезке", cmd)
    assert "La Loma" in plan["steps"][0]["sub"]


@pytest.mark.parametrize("name,text,heard", [
    ("Juan García", "Хуану Гарсии восемь", True), ("Ahmed Benali", "а в меду семь", True),
    ("Youssef Amrani", "Юсефу три ведра", True), ("José Martínez", "Хосе шесть", True),
    ("Олена Коваленко", "a Olena seis horas", True), ("Поле 3", "на третьем поле", True),
    ("Fatima Zahra", "Антонио вернул", False), ("Ahmed", "Ах меду восемь", True),
    ("Rachid Ouali", "Рашеду ставку", True), ("Youssef Amrani", "у Юсепа шесть", True),
    # короткие слова и артикли — не имена
    ("Поле 3", "всем по восемь", False), ("Поле 3", "новое поле у Педро", False),
    ("Mohamed El Idrissi", "el adelanto de ayer", False), ("La Loma", "a la hora", False),
])
def test_names_are_compared_by_sound(name, text, heard):
    assert (names.said(name, names.words(text)) > 0) is heard


def test_name_words_must_stand_together():
    heard = names.words("Ахмед Бенали и Карим Хаддад")
    assert names.said("Karim Benali", heard) < names.said("Ahmed Benali", heard) - names.MARGIN


# ---------- кто где работает ----------

def test_new_field_client_and_job_in_one_phrase(client, w):
    plan = check(client, w, "новый заказчик Хавьер, поле Солана, и Ахмеда туда на обрезку", [
        {"type": "assign", "people": [w["p"]["Ahmed Benali"]], "title": "Обрезка", "field": -2},
        {"type": "field_new", "ref": -2, "client": -1, "name": "Solana", "note": "за мостом"},
        {"type": "client_new", "ref": -1, "name": "Javier Mora"}])
    assert [s["type"] for s in plan["steps"]] == ["client_new", "field_new", "assign"]
    run(client, w, plan)
    db = SessionLocal()
    loc = db.query(Location).filter_by(name="Solana").one()
    assert (loc.client.name, loc.note) == ("Javier Mora", "за мостом")
    placed = db.query(DayAssignment).filter_by(user_id=w["p"]["Ahmed Benali"]).one()
    assert db.get(Task, placed.task_id).locations == [loc]
    db.close()


def test_assign_and_hours_for_the_new_job_together(client, w):
    plan = check(client, w, "Ахмед сегодня на поливе на Норте, восемь часов", [
        {"type": "assign", "people": [w["p"]["Ahmed Benali"]], "title": "Полив",
         "field": w["f"]["Huerta Norte"]},
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "hours": 8}])
    run(client, w, plan)
    ((who, _), h), = hours_of(w).items()
    assert (who, h) == ("Ahmed Benali", 8)


def test_assign_finds_running_job_and_skips_who_is_there(client, w):
    place(w, "Обрезка", "Juan García")
    plan = check(client, w, "Ахмеда и Хуана на Норте", [
        {"type": "assign", "people": [w["p"]["Ahmed Benali"], w["p"]["Juan García"]],
         "field": w["f"]["Huerta Norte"]}])
    assert plan["steps"][0]["job"] == "Обрезка" and rows(plan)["Juan García"]["off"]
    run(client, w, plan)
    db = SessionLocal()
    assert db.query(DayAssignment).count() == 2 and db.query(Task).count() == 3
    db.close()


def test_assign_asks_what_and_where(client, w):
    ahmed = w["p"]["Ahmed Benali"]
    (q,) = check(client, w, "Ахмеда на сбор", [
        {"type": "assign", "people": [ahmed], "title": "Сбор"}])["questions"]
    assert q["id"] == "c0.field" and len(q["options"]) == 3
    plan = check(client, w, "Ахмеда на сбор", [
        {"type": "assign", "people": [ahmed], "title": "Сбор"}],
        answers={"c0.field": w["f"]["El Pinar"]})
    assert run(client, w, plan)["created"] is True


def test_unassign_and_repeat(client, w):
    place(w, "Обрезка", "Ahmed Benali", "Juan García", day=YESTERDAY)
    plan = check(client, w, "сегодня туда же", [{"type": "repeat"}])
    assert set(rows(plan)) == {"Ahmed Benali", "Juan García"}
    run(client, w, plan)
    plan = check(client, w, "Хуана сними", [
        {"type": "unassign", "people": [w["p"]["Juan García"]]}])
    run(client, w, plan)
    db = SessionLocal()
    assert [x.user_id for x in db.query(DayAssignment).filter_by(work_date=TODAY)] == \
        [w["p"]["Ahmed Benali"]]
    db.close()
    assert check(client, w, "Фатиму сними", [
        {"type": "unassign", "people": [w["p"]["Fatima Zahra"]]}])["status"] == "nothing"


def test_job_edit_finish_and_move_field(client, w):
    place(w, "Обрезка", "Ahmed Benali")
    plan = check(client, w, "обрезка закончена", [
        {"type": "job_edit", "job": w["j"]["Обрезка"], "done": True}])
    assert "Ahmed Benali" in " ".join(plan["steps"][0]["notes"])  # часов ещё нет
    run(client, w, plan)
    plan = check(client, w, "полив теперь на Пинаре", [
        {"type": "job_edit", "job": w["j"]["Полив"], "field": w["f"]["El Pinar"]}])
    run(client, w, plan)
    db = SessionLocal()
    assert db.get(Task, w["j"]["Обрезка"]).status == TaskStatus.done
    moved = db.get(Task, w["j"]["Полив"])
    assert (moved.client_id, [x.name for x in moved.locations]) == (
        w["clients"]["lucia"], ["El Pinar"])
    db.close()


# ---------- люди, поля, заказчики ----------

def test_new_person_phone_by_digits_and_rate(client, w):
    plan = check(client, w, "новый работник Карим Хаддад телефон ставка девять с половиной", [
        {"type": "person_new", "ref": -1, "name": "Карим Хаддад", "phone": "+34612345678",
         "rate": 9.5},
        {"type": "assign", "people": [-1], "job": w["j"]["Обрезка"]}])
    # «обрезка» во фразе нет — спросит; отвечаем
    plan = check(client, w, "новый работник Карим Хаддад на обрезку", [
        {"type": "person_new", "ref": -1, "name": "Карим Хаддад", "phone": "+34612345678",
         "rate": 9.5},
        {"type": "assign", "people": [-1], "job": w["j"]["Обрезка"]}])
    r = rows(plan)
    assert r["Телефон"]["value"] == "+34 612 345 678" and r["Телефон"]["big"]
    assert r["Ставка"]["value"] == "9,50 € в час"
    run(client, w, plan)
    db = SessionLocal()
    u = db.query(User).filter_by(name="Карим Хаддад").one()
    assert (u.phone, u.hourly_rate) == ("+34612345678", Decimal("9.50"))
    assert db.query(DayAssignment).filter_by(user_id=u.id).count() == 1
    db.close()


def test_second_yes_does_not_make_a_second_person(client, w):
    plan = check(client, w, "новый Карим", [
        {"type": "person_new", "ref": -1, "name": "Карим", "rate": 9},
        {"type": "advance", "people": [-1], "amount": 20}])
    run(client, w, plan)
    run(client, w, plan)
    db = SessionLocal()
    assert db.query(User).filter_by(name="Карим").count() == 1
    assert db.query(Advance).count() == 1
    db.close()


@pytest.mark.parametrize("phone,asked", [
    ("6123456789", True),   # «…семь восемь, девять евро»: ставка приклеилась к номеру
    ("612345678", False), ("0671234567", False), ("34612345678", False), ("+212612345678", False),
])
def test_phone_with_a_stray_digit_is_asked(client, w, phone, asked):
    plan = check(client, w, "новый работник Карим", [
        {"type": "person_new", "ref": -1, "name": "Карим", "phone": phone, "rate": 9}])
    assert plan["status"] == ("ask" if asked else "check")
    if asked:
        assert (plan["questions"][0]["kind"], plan["questions"][0]["value"]) == ("phone", phone)


def test_new_person_without_a_rate_is_asked(client, w):
    new = [{"type": "person_new", "ref": -1, "name": "Карим"}]
    (q,) = check(client, w, "новый работник Карим", new)["questions"]
    assert (q["kind"], q["unit"]) == ("number", "€")
    plan = check(client, w, "новый работник Карим", new, answers={q["id"]: "0"})
    assert plan["status"] == "check" and any("0 €" in n for n in plan["steps"][0]["notes"])


def test_known_client_is_not_created_twice(client, w):
    plan = check(client, w, "у Педро Руиса новое поле Монте Альто", [
        {"type": "client_new", "ref": -1, "name": "Pedro Ruiz"},
        {"type": "field_new", "ref": -2, "client": -1, "name": "Монте Альто"}])
    assert plan["steps"][0]["stop"] and not plan["steps"][0]["calls"]
    assert f'/api/clients/{w["clients"]["pedro"]}/locations' == plan["steps"][1]["calls"][0]["path"]


def test_empty_text_means_not_said():
    got = drafts.read('{"commands":[{"type":"item_new","ref":-1,"name":"Бензопила","qty":2,"note":""}]}')
    assert got.commands[0].note is None


def test_short_phone_is_asked_and_left_person_stops(client, w):
    def new(phone):
        return [{"type": "person_new", "ref": -1, "name": "Карим", "phone": phone, "rate": 9}]
    (q,) = check(client, w, "Карим", new("61234"))["questions"]
    assert (q["kind"], q["value"]) == ("phone", "61234")
    plan = check(client, w, "Карим", new("61234"), answers={q["id"]: "612 345 678"})
    assert rows(plan)["Телефон"]["value"] == "612 345 678"
    plan = check(client, w, "Карим", new("699888777"))
    assert plan["status"] == "nothing" and "Rachid Ouali" in plan["steps"][0]["stop"]


def test_rate_change_shows_old_and_from_when(client, w):
    ahmed = w["p"]["Ahmed Benali"]
    plan = check(client, w, "Ахмеду ставка двенадцать со вчера", [
        {"type": "person_edit", "person": ahmed, "rate": 12, "rate_from": YESTERDAY.isoformat()}])
    row = rows(plan)["Ставка"]
    assert (row["was"], row["value"]) == ("10,00 € в час", "12,00 € в час")
    assert "вчера" in plan["steps"][0]["notes"][0]
    run(client, w, plan)
    db = SessionLocal()
    assert db.get(User, ahmed).hourly_rate == 12
    db.close()
    assert check(client, w, "Ахмеду подними ставку", [
        {"type": "person_edit", "person": ahmed}])["questions"][0]["id"] == "c0.rate"
    assert check(client, w, "Ахмеду ставка пять тысяч", [
        {"type": "person_edit", "person": ahmed, "rate": 5000}])["status"] == "nothing"


def test_person_off_warns_about_debt_and_things(client, w):
    worked(w, "Обрезка", 8, "Ahmed Benali", day=YESTERDAY)
    ahmed = w["p"]["Ahmed Benali"]
    db = SessionLocal()
    db.add(InventoryHolding(item_id=w["i"]["Секатор"], user_id=ahmed, qty=1))
    db.commit()
    db.close()
    plan = check(client, w, "Ахмед больше не работает", [{"type": "person_off", "person": ahmed}])
    notes = " ".join(plan["steps"][0]["notes"])
    assert "80,00 €" in notes and "Секатор" in notes
    run(client, w, plan)
    db = SessionLocal()
    assert db.get(User, ahmed).is_active is False
    db.close()


def test_client_and_field_edit(client, w):
    plan = check(client, w, "Педро Руис пометка звонить после пяти, Норте за мостом налево", [
        {"type": "client_edit", "client": w["clients"]["pedro"], "note": "звонить после пяти"},
        {"type": "field_edit", "field": w["f"]["Huerta Norte"], "note": "за мостом налево"}])
    run(client, w, plan)
    db = SessionLocal()
    assert db.get(Client, w["clients"]["pedro"]).notes == "звонить после пяти"
    assert db.get(Location, w["f"]["Huerta Norte"]).note == "за мостом налево"
    db.close()


# ---------- деньги ----------

def test_advance_each_and_total(client, w):
    plan = check(client, w, "Ахмеду и Хуану по пятьдесят аванс", [
        {"type": "advance", "people": [w["p"]["Ahmed Benali"], w["p"]["Juan García"]],
         "amount": 50}])
    assert all(r["big"] and r["value"] == "50,00 €" for r in rows(plan).values())
    assert "100,00 €" in " ".join(plan["steps"][0]["notes"])
    run(client, w, plan)
    plan = check(client, w, "Ахмеду аванс тридцать", [
        {"type": "advance", "people": [w["p"]["Ahmed Benali"]], "amount": 30}])
    assert "50,00 €" in rows(plan)["Ahmed Benali"]["note"]  # сегодня аванс уже был


@pytest.mark.parametrize("amount", [None, 0])
def test_sum_not_heard_is_asked(client, w, amount):
    cmd = {"type": "advance", "people": [w["p"]["Ahmed Benali"]]}
    if amount is not None:
        cmd["amount"] = amount
    (q,) = check(client, w, "Ахмеду аванс", [cmd])["questions"]
    assert (q["id"], q["kind"]) == ("c0.amount", "number")


def test_pay_all_owed_is_counted_by_our_code(client, w):
    worked(w, "Обрезка", 8, "Ahmed Benali", "Juan García", day=YESTERDAY)
    plan = check(client, w, "отдай всем всё", [{"type": "pay", "everyone": True, "all": True}])
    assert {n: r["value"] for n, r in rows(plan).items()} == {
        "Ahmed Benali": "80,00 €", "Juan García": "80,00 €"}
    run(client, w, plan)
    db = SessionLocal()
    assert sorted(p.net for p in db.query(Payout)) == [80, 80]
    db.close()
    assert check(client, w, "отдай всем", [{"type": "pay", "everyone": True, "all": True}])["status"] == "nothing"


def test_pay_part_more_than_owed_and_week(client, w):
    worked(w, "Обрезка", 8, "Ahmed Benali", day=YESTERDAY)
    ahmed = [w["p"]["Ahmed Benali"]]
    plan = check(client, w, "Ахмеду отдай сто", [{"type": "pay", "people": ahmed, "amount": 100}])
    assert plan["status"] == "nothing" and "80,00 €" in rows(plan)["Ahmed Benali"]["note"]
    plan = check(client, w, "Ахмеду отдай за неделю", [
        {"type": "pay", "people": ahmed, "all": True, "week": YESTERDAY.isoformat()}])
    assert rows(plan)["Ahmed Benali"]["value"] == "80,00 €"
    run(client, w, plan)


def test_money_is_not_counted_over_other_records_of_the_phrase(client, w):
    worked(w, "Обрезка", 8, "Ahmed Benali", day=YESTERDAY)
    place(w, "Обрезка", "Ahmed Benali")
    ahmed = [w["p"]["Ahmed Benali"]]
    plan = check(client, w, "Ахмеду восемь часов и отдай всё", [
        {"type": "hours", "people": ahmed, "hours": 8}, {"type": "pay", "people": ahmed, "all": True}])
    assert plan["steps"][1]["stop"] and not plan["steps"][1]["calls"]
    run(client, w, plan)


def test_debt_changed_meanwhile_nothing_is_paid(client, w):
    worked(w, "Обрезка", 8, "Ahmed Benali", day=YESTERDAY)
    plan = check(client, w, "Ахмеду отдай всё", [
        {"type": "pay", "people": [w["p"]["Ahmed Benali"]], "all": True}])
    worked(w, "Полив", 2, "Ahmed Benali", day=YESTERDAY)
    run(client, w, plan, status=409)


def test_cancel_payment_picks_the_one_or_asks(client, w):
    ahmed = w["p"]["Ahmed Benali"]
    for amount in (50, 30):
        run(client, w, check(client, w, "Ахмеду аванс", [
            {"type": "advance", "people": [ahmed], "amount": amount}]))
    cmd = {"type": "cancel_money", "person": ahmed}
    (q,) = check(client, w, "отмени Ахмеду аванс", [cmd])["questions"]
    assert len(q["options"]) == 2
    plan = check(client, w, "отмени Ахмеду аванс тридцать", [cmd | {"amount": 30}])
    assert rows(plan)["Ahmed Benali"]["value"] == "30,00 €"
    run(client, w, plan)
    db = SessionLocal()
    assert [a.amount for a in db.query(Advance) if a.cancelled_at] == [30]
    db.close()


def test_week_start(client, w):
    plan = check(client, w, "неделя с субботы", [{"type": "week_start", "weekday": 5}])
    assert rows(plan)["суббота"]["was"] == "понедельник"
    assert run(client, w, plan) == {"start_day": 5}


# ---------- инвентарь ----------

def test_inventory_from_purchase_to_write_off(client, w):
    ahmed, juan = w["p"]["Ahmed Benali"], w["p"]["Juan García"]
    run(client, w, check(client, w, "купили три лестницы, одну Ахмеду", [
        {"type": "item_new", "ref": -1, "name": "Лестница", "qty": 3},
        {"type": "give", "item": -1, "people": [ahmed]}]))
    run(client, w, check(client, w, "Ахмеду и Хуану по секатору", [
        {"type": "give", "item": w["i"]["Секатор"], "people": [ahmed, juan]}]))
    db = SessionLocal()
    held = {(h.item.name, h.user_id): h.qty for h in db.query(InventoryHolding)}
    assert held == {("Лестница", ahmed): 1, ("Секатор", ahmed): 1, ("Секатор", juan): 1}
    db.close()
    plan = check(client, w, "Ахмед вернул всё", [{"type": "return", "people": [ahmed]}])
    assert len(plan["steps"][0]["calls"]) == 2
    plan = check(client, w, "списать десять секаторов", [
        {"type": "write_off", "item": w["i"]["Секатор"], "qty": 10}])
    assert plan["status"] == "nothing" and "3" in plan["steps"][0]["stop"]


def test_give_more_than_in_stock_counts_the_whole_phrase(client, w):
    ahmed, juan = w["p"]["Ahmed Benali"], w["p"]["Juan García"]
    plan = check(client, w, "Ахмеду три секатора, Хуану три", [
        {"type": "give", "item": w["i"]["Секатор"], "people": [ahmed], "qty": 3},
        {"type": "give", "item": w["i"]["Секатор"], "people": [juan], "qty": 3}])
    assert plan["steps"][0]["calls"] and "2" in plan["steps"][1]["stop"]


def test_same_item_name_is_a_restock(client, w):
    plan = check(client, w, "новые перчатки пять", [
        {"type": "item_new", "ref": -1, "name": "перчатки", "qty": 5}])
    assert "Перчатки" in " ".join(plan["steps"][0]["notes"])
    assert run(client, w, plan)["stock"] == 15


# ---------- убрать, пустое, права ----------

def test_skipped_command_is_left_out(client, w):
    cmds = [{"type": "advance", "people": [w["p"]["Ahmed Benali"]], "amount": 50},
            {"type": "advance", "people": [w["p"]["Juan García"]], "amount": 50}]
    plan = check(client, w, "Ахмеду и Хуану", cmds, skip=[1])
    assert [s["cmd"] for s in plan["steps"]] == [0]
    assert check(client, w, "Ахмеду и Хуану", cmds, skip=[0, 1])["status"] == "unclear"


def test_worker_has_no_access(client, w):
    db = SessionLocal()
    db.get(User, w["p"]["Ahmed Benali"]).tg_id = 100000 + w["p"]["Ahmed Benali"]
    db.commit()
    db.close()
    h = init_for({"id": w["p"]["Ahmed Benali"]})
    assert client.get("/api/command", headers=h).status_code == 403
    assert client.post("/api/command/parse", json={"text": "x"}, headers=h).status_code == 403
    assert client.post("/api/command/listen", content=b"x", headers=h).status_code == 403
    assert client.post("/api/command/check", json={}, headers=h).status_code == 403


# ---------- ответ модели ----------

def test_bad_model_answers_are_refused_whole():
    ok = {"commands": [{"type": "hours", "people": [1], "hours": 8}]}
    assert drafts.read("```json\n" + json.dumps(ok) + "\n```").commands[0].hours == 8
    for bad in ("", "Sorry", "[]", '{"commands":[{"type":"drop"}]}',
                '{"commands":[{"type":"hours","people":["1"]}]}',
                '{"commands":[{"type":"hours","sum":5}]}',
                '{"commands":[{"type":"hours","hours":-1}]}',
                '{"commands":[{"type":"hours","hours":NaN}]}',
                '{"commands":[{"type":"client_new","ref":3}]}',
                '{"commands":[{"type":"client_new","ref":-1},{"type":"item_new","ref":-1}]}'):
        assert drafts.read(bad) is None, bad


def test_no_phones_money_or_hours_go_to_anthropic(client, w, monkeypatch):
    worked(w, "Обрезка", 7.25, "Ahmed Benali", day=YESTERDAY)
    db = SessionLocal()
    boss = db.get(User, w["boss"]["id"])
    db.get(User, w["p"]["Ahmed Benali"]).hourly_rate = Decimal("13.37")
    db.get(Client, w["clients"]["pedro"]).notes = "секретная пометка"
    db.get(Location, w["f"]["Huerta Norte"]).note = "ключ под камнем"
    db.add(Advance(user_id=w["p"]["Ahmed Benali"], amount=Decimal("71.93"), date=YESTERDAY,
                   created_by=boss.id))
    db.add(InventoryHolding(item_id=w["i"]["Секатор"], user_id=w["p"]["Ahmed Benali"], qty=41))
    db.commit()
    text = prompt.system(db, TODAY, 0)
    db.close()
    assert "Ahmed Benali" in text and "Huerta Norte" in text and TODAY.isoformat() in text
    for secret in ("611000001", "671112233", "13.37", "71.93", "7.25", "96.93", "41",
                   "секретная", "под камнем", "Rachid"):
        assert secret not in text.replace(TODAY.isoformat(), ""), secret


@pytest.fixture
def voice_on(tmp_path, monkeypatch):
    for name in ("asr", speech.VAD, *speech.MODELS.values()):
        (tmp_path / name).write_bytes(b"x")
    (tmp_path / "anthropic.key").write_text("test-key\n", encoding="utf-8")
    monkeypatch.setenv("VOICE_DIR", str(tmp_path))
    return tmp_path


def _wav(seconds=1.0, rate=16000):
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes(b"\0\0" * int(seconds * rate))
    return out.getvalue()


def test_no_files_no_button(client, w, tmp_path, monkeypatch):
    h = init_for(w["boss"])
    monkeypatch.setenv("VOICE_DIR", str(tmp_path))
    assert client.get("/api/command", headers=h).json() == {"on": False}
    assert client.post("/api/command/parse", json={"text": "x"}, headers=h).status_code == 503


def test_listen_from_sound_to_question(client, w, voice_on, monkeypatch):
    h = init_for(w["boss"])
    assert client.get("/api/command", headers=h).json() == {"on": True}
    seen = {}

    class Done:
        stdout = '[{"text":"Ахмеду","start":0,"end":1},{"text":"аванс.","start":1,"end":2}]\n'.encode()

    def asr(args, **kw):
        seen.update(args=args, stdin=kw["input"])
        return Done
    monkeypatch.setattr(speech.subprocess, "run", asr)
    monkeypatch.setattr(model, "propose", lambda system, phrase: json.dumps(
        {"commands": [{"type": "advance", "people": [w["p"]["Ahmed Benali"]]}]}))
    r = client.post("/api/command/listen", content=_wav(), headers=h | {"Content-Type": "audio/wav"})
    assert r.status_code == 200, r.text
    assert (r.json()["text"], r.json()["status"]) == ("Ахмеду аванс.", "ask")
    # Имена — подсказка распознавалке, но не в списке процессов.
    assert b"Ahmed Benali" in seen["stdin"] and "Ahmed" not in " ".join(seen["args"])

    monkeypatch.setattr(model, "propose", lambda system, phrase: "не понимаю")
    r = client.post("/api/command/parse", json={"text": "бу-бу"}, headers=h)
    assert r.json()["status"] == "unclear"


@pytest.mark.parametrize("data,status", [
    (b"not a wav", 422), (_wav()[:16] + b"\xff\xff\xff\x7f" + _wav()[20:], 422), (_wav(0.1), 422), (_wav(1, 12000), 422), (_wav(40), 413)])
def test_bad_sound_is_refused(client, w, voice_on, data, status):
    r = client.post("/api/command/listen", content=data,
                    headers=init_for(w["boss"]) | {"Content-Type": "audio/wav"})
    assert r.status_code == status


def test_daily_limit_and_model_failure_leave_a_clear_answer(client, w, voice_on, monkeypatch):
    h = init_for(w["boss"])

    class Broken:
        def __init__(self, **kw):
            raise anthropic.AnthropicError("сеть")
    monkeypatch.setattr(anthropic, "Anthropic", Broken)
    monkeypatch.setattr(model, "_count", (TODAY, model.MAX_PER_DAY - 1))
    assert client.post("/api/command/parse", json={"text": "x"}, headers=h).status_code == 503
    assert client.post("/api/command/parse", json={"text": "x"}, headers=h).status_code == 429


@pytest.mark.parametrize("status, kind, said, code", [
    (401, "authentication_error", "invalid x-api-key", "err_command_key"),
    (403, "permission_error", "no", "err_command_key"),
    (400, "invalid_request_error", "This API key is not scoped to a workspace, so x",
     "err_command_key"),
    (402, "billing_error", "check your payment details", "err_command_paid"),
    (400, "invalid_request_error", "Your credit balance is too low", "err_command_paid"),
    (429, "rate_limit_error", "You have reached your API usage limits: x", "err_command_paid"),
    (400, "invalid_request_error", "messages: too long", "err_command_model"),
    (400, "invalid_request_error", "This organization has been disabled.", "err_command_key"),
    (403, "forbidden", "Request not allowed", "err_command_model"),
    (404, "not_found_error", "model: x", "err_command_model"),
    (529, "overloaded_error", "busy now", "err_command_model"),
])
def test_bad_key_and_empty_account_are_named(client, w, voice_on, monkeypatch, caplog,
                                             status, kind, said, code):
    """Ключ или деньги — это к владельцу: «попробуйте ещё раз» тут не поможет."""
    sent, real = [], anthropic.Anthropic

    def answer(request):
        sent.append(request.headers.get("anthropic-workspace-id"))
        return httpx2.Response(status, headers={"retry-after-ms": "1"}, json={
            "type": "error", "error": {"type": kind, "message": said}})
    monkeypatch.setattr(anthropic, "Anthropic", lambda **kw: real(
        **kw, http_client=httpx2.Client(transport=httpx2.MockTransport(answer))))
    h = init_for(w["boss"])
    r = client.post("/api/command/parse", json={"text": "Ахмеду восемь"}, headers=h)
    # 424: приложение не предложит «Повторить»
    assert r.status_code == (503 if code == "err_command_model" else 424)
    assert r.json()["detail"] in {
        json.loads(f.read_text(encoding="utf-8"))[code] for f in Path("app/i18n").glob("*.json")}
    assert set(sent) == {None}
    assert code in caplog.text and "test-key" not in caplog.text and said not in caplog.text
    (voice_on / "anthropic.workspace").write_text("wrkspc_1\n", encoding="utf-8")
    sent.clear()
    client.post("/api/command/parse", json={"text": "Ахмеду восемь"}, headers=h)
    assert set(sent) == {"wrkspc_1"}


def test_server_starts_without_loading_the_model_library():
    """anthropic грузится секунды: сервер не должен ждать её при каждом запуске."""
    subprocess.run([sys.executable, "-c",
                    "import sys, app.main; sys.exit('anthropic' in sys.modules)"], check=True)


# ---------- находки ревью: что нельзя угадывать и о чём нельзя промолчать ----------

def test_pay_without_a_heard_sum_is_asked(client, w):
    worked(w, "Обрезка", 8, "Ahmed Benali", day=YESTERDAY)
    pay = [{"type": "pay", "people": [w["p"]["Ahmed Benali"]]}]
    (q,) = check(client, w, "выплати Ахмеду евро", pay)["questions"]
    assert (q["id"], q["kind"]) == ("c0.amount", "number")
    plan = check(client, w, "выплати Ахмеду евро", pay, answers={"c0.amount": "30"})
    assert rows(plan)["Ahmed Benali"]["value"] == "30,00 €"
    run(client, w, plan)
    again = check(client, w, "выплати Ахмеду тридцать", [pay[0] | {"amount": 30}])
    assert "сегодня уже выплачено 30,00 €" in rows(again)["Ahmed Benali"]["note"]


def test_one_name_for_two_people_is_asked_even_if_the_model_took_both(client, w):
    both = [w["p"]["Андрій Мельник"], w["p"]["Сергій Мельник"]]
    advance = {"type": "advance", "people": both, "amount": 100}
    assert check(client, w, "Мельнику аванс сто", [advance])["status"] == "ask"
    each = [{"type": "advance", "people": [x], "amount": n} for x, n in zip(both, (8, 5), strict=True)]
    assert check(client, w, "Мельнику восемь, а Мельнику пять", each)["status"] == "ask"
    plan = check(client, w, "Андрею Мельнику и Сергею Мельнику аванс по сто", [advance])
    assert plan["status"] == "check" and len(rows(plan)) == 2


def test_take_everyone_off_then_put_one_back(client, w):
    place(w, "Полив", "Ahmed Benali", "Juan García")
    ahmed = w["p"]["Ahmed Benali"]
    plan = check(client, w, "сними всех, а на полив поставь Ахмеда", [
        {"type": "unassign", "everyone": True},
        {"type": "assign", "people": [ahmed], "job": w["j"]["Полив"]}])
    run(client, w, plan)
    db = SessionLocal()
    assert [a.user_id for a in db.query(DayAssignment).filter_by(work_date=TODAY)] == [ahmed]
    db.close()


def test_hours_on_another_job_are_shown_with_the_total(client, w):
    place(w, "Полив", "Ahmed Benali")
    worked(w, "Обрезка", 8, "Ahmed Benali")
    plan = check(client, w, "всем на поливе по восемь", [
        {"type": "hours", "everyone": True, "job": w["j"]["Полив"], "hours": 8}])
    assert "всего за день 16 ч" in rows(plan)["Ahmed Benali"]["note"]


def test_everyone_on_a_job_includes_the_one_named_for_another_job(client, w):
    place(w, "Полив", "Ahmed Benali", "Juan García")
    place(w, "Обрезка", "Ahmed Benali")
    plan = check(client, w, "всем на поливе по четыре, Ахмеду на обрезке четыре", [
        {"type": "hours", "everyone": True, "job": w["j"]["Полив"], "hours": 4},
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "job": w["j"]["Обрезка"], "hours": 4}])
    assert set(rows(plan)) == {"Ahmed Benali", "Juan García"}


def test_job_that_was_not_heard_is_asked(client, w):
    plan = check(client, w, "поставь Ахмеда на прививку", [
        {"type": "assign", "people": [w["p"]["Ahmed Benali"]], "job": w["j"]["Полив"]}])
    assert plan["status"] == "ask" and plan["questions"][0]["of"] == "job"


def test_new_client_of_a_job_asks_for_the_field(client, w):
    cmd = [{"type": "job_edit", "job": w["j"]["Обрезка"], "client": w["clients"]["lucia"]}]
    (q,) = check(client, w, "обрезка теперь у Лусии Веги", cmd)["questions"]
    assert [o["label"] for o in q["options"]] == ["El Pinar"]
    plan = check(client, w, "обрезка теперь у Лусии Веги", cmd, answers={q["id"]: q["options"][0]["id"]})
    row = rows(plan)["Поле"]
    assert (row["was"], row["value"]) == ("Huerta Norte", "El Pinar")
    run(client, w, plan)


def test_new_client_can_be_described_in_the_same_phrase(client, w):
    plan = check(client, w, "новый заказчик Хавьер, хозяин Хосе", [
        {"type": "client_new", "ref": -1, "name": "Хавьер"},
        {"type": "client_edit", "client": -1, "note": "хозяин Хосе"}])
    run(client, w, plan)


def test_person_who_cannot_be_added_is_left_out_by_name(client, w):
    place(w, "Полив", "Juan García")
    plan = check(client, w, "новый работник Самир, его и Ахмеда на полив", [
        {"type": "person_new", "ref": -1, "name": "Самир", "phone": "699888777", "rate": 9},
        {"type": "assign", "people": [-1, w["p"]["Ahmed Benali"]], "job": w["j"]["Полив"]}])
    assert plan["steps"][0]["stop"] and set(rows(plan, 1)) == {"Ahmed Benali"}
    assert any("Самир" in n for n in plan["steps"][1]["notes"])
    run(client, w, plan)


def test_everyone_does_not_include_who_leaves_in_the_same_phrase(client, w):
    plan = check(client, w, "Ахмед больше не работает, всех на полив", [
        {"type": "person_off", "person": w["p"]["Ahmed Benali"]},
        {"type": "assign", "everyone": True, "job": w["j"]["Полив"]}])
    assert "Ahmed Benali" not in rows(plan, 1) and "Juan García" in rows(plan, 1)
    run(client, w, plan)


def test_new_phone_without_a_number_asks_for_the_phone(client, w):
    (q,) = check(client, w, "поменяй Ахмеду телефон", [
        {"type": "person_edit", "person": w["p"]["Ahmed Benali"]}])["questions"]
    assert q["kind"] == "phone"


def _person(*full_names):
    db = SessionLocal()
    users = [User(name=n, hourly_rate=Decimal(10)) for n in full_names]
    db.add_all(users)
    db.commit()
    ids = [u.id for u in users]
    db.close()
    return ids


@pytest.mark.parametrize("people,text", [
    # длинное имя «слышно» словом раньше короткого — это не отличие
    (["José Luis Fernández", "José Martínez"], "Дай аванс Хосе сто евро"),
    (["Juan Carlos Pérez", "Juan Pinto"], "Запиши сегодня аванс Хуану сто евро"),
    (["María del Carmen", "Maria"], "Anticipo para Maria cien"),
    # фамилия сказана про другого
    (["Karim Benali", "Karim Sulimani"], "Аванс Ахмеду Бенали и Кариму по сто"),
])
def test_shared_name_is_always_asked(client, w, people, text):
    picked = _person(*people)[0]
    who = [w["p"]["Ahmed Benali"], picked] if "Ахмеду" in text else [picked]
    plan = check(client, w, text, [{"type": "advance", "people": who, "amount": 100}])
    assert plan["status"] == "ask" and picked in [o["id"] for o in plan["questions"][0]["options"]]


def test_unheard_job_is_asked_even_if_a_finished_one_was_heard(client, w):
    place(w, "Прополка", "Juan García", day=YESTERDAY)
    db = SessionLocal()
    old = db.get(Task, w["j"]["Полив"])
    old.status = TaskStatus.done
    old.date_end = TODAY
    db.commit()
    db.close()
    plan = check(client, w, "запиши Ахмеду вчера полив восемь часов", [
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "job": w["j"]["Прополка"],
         "day": YESTERDAY.isoformat(), "hours": 8}])
    assert plan["status"] == "ask"


def test_late_repeat_of_a_payout_does_not_pay_twice(client, w):
    """Ответ потерялся, а долг к повтору снова такой же: ещё один такой же рабочий день."""
    worked(w, "Обрезка", 8, "Ahmed Benali", day=YESTERDAY)
    plan = check(client, w, "Ахмеду отдай всё", [
        {"type": "pay", "people": [w["p"]["Ahmed Benali"]], "all": True}])
    run(client, w, plan)
    worked(w, "Полив", 8, "Ahmed Benali", day=YESTERDAY)
    run(client, w, plan)
    db = SessionLocal()
    assert [p.net for p in db.query(Payout)] == [80]
    db.close()


def test_rate_starts_on_the_shown_day(client, w):
    plan = check(client, w, "Ахмеду ставка двенадцать", [
        {"type": "person_edit", "person": w["p"]["Ahmed Benali"], "rate": 12}])
    assert plan["steps"][0]["calls"][0]["body"]["rate_from"] == TODAY.isoformat()


def test_one_job_of_everyone_can_be_dropped(client, w):
    place(w, "Полив", "Ahmed Benali")
    place(w, "Обрезка", "Juan García")
    cmd = [{"type": "hours", "everyone": True, "hours": 8}]
    plan = check(client, w, "всем по восемь", cmd)
    assert len(plan["steps"]) == 2
    left = check(client, w, "всем по восемь", cmd, skip=[plan["steps"][0]["cmd"]])
    assert [s["job"] for s in left["steps"]] == [plan["steps"][1]["job"]]


def test_everyone_hours_survive_a_person_who_cannot_be_added(client, w):
    place(w, "Полив", "Ahmed Benali")
    plan = check(client, w, "всем на поливе по восемь, новому Ивану пять", [
        {"type": "person_new", "ref": -1, "name": "Иван", "phone": "699888777", "rate": 9},
        {"type": "hours", "everyone": True, "job": w["j"]["Полив"], "hours": 8},
        {"type": "hours", "people": [-1], "job": w["j"]["Полив"], "hours": 5}])
    assert [bool(s["stop"]) for s in plan["steps"]] == [True, False, True]


def _rates(w, *steps):
    """История ставок Ахмеда: (с какого дня, ставка)."""
    db = SessionLocal()
    ahmed = w["p"]["Ahmed Benali"]
    db.get(User, ahmed).hourly_rate = steps[-1][1]
    db.add_all(UserRate(user_id=ahmed, from_date=d, rate=r, entered_on=d) for d, r in steps)
    db.commit()
    db.close()
    return ahmed


def test_same_rate_does_not_move_its_start(client, w):
    """Ставка 12 действует месяц: «ставка двенадцать» не возвращает прошлым дням прежние 10."""
    ahmed = _rates(w, (rates.RATE_EPOCH, 10), (TODAY - timedelta(days=28), 12))
    plan = check(client, w, "Ахмеду ставка двенадцать", [
        {"type": "person_edit", "person": ahmed, "rate": 12}])
    assert plan["status"] == "nothing" and rows(plan)["Ставка"]["note"] == "уже так"
    both = check(client, w, "Ахмеду ставка двенадцать и испанский", [
        {"type": "person_edit", "person": ahmed, "rate": 12, "lang": "es"}])
    assert both["steps"][0]["calls"][0]["body"] == {"lang": "es"}
    moved = check(client, w, "Ахмеду ставка двенадцать со вчера", [
        {"type": "person_edit", "person": ahmed, "rate": 12, "rate_from": YESTERDAY.isoformat()}])
    assert any("более ранних дней" in n for n in moved["steps"][0]["notes"])


def test_rate_for_all_days_is_refused_after_midnight(client, w):
    ahmed = _rates(w, (rates.RATE_EPOCH, 10))
    db = SessionLocal()
    db.query(UserRate).update({"entered_on": TODAY})
    db.commit()
    plan = check(client, w, "Ахмеду ставка двенадцать", [
        {"type": "person_edit", "person": ahmed, "rate": 12}])
    call = plan["steps"][0]["calls"][0]
    assert call["body"] == {"hourly_rate": "12", "shown_on": TODAY.isoformat()}
    call["body"]["shown_on"] = YESTERDAY.isoformat()
    run(client, w, plan, status=409)
    call["body"]["shown_on"] = TODAY.isoformat()
    run(client, w, plan)
    assert [(r.from_date, r.rate) for r in db.query(UserRate)] == [(rates.RATE_EPOCH, 12)]
    db.close()


def test_another_name_in_the_phrase_is_not_a_doubt_about_the_first(client, w):
    ahmed = w["p"]["Ahmed Benali"]
    melnyks = [w["p"]["Андрій Мельник"], w["p"]["Сергій Мельник"]]
    plan = check(client, w, "Ахмеду и Мельнику аванс по пятьдесят", [
        {"type": "advance", "people": [ahmed, -1], "amount": 50}],
        unknown=[{"ref": -1, "kind": "person", "heard": "Мельнику", "options": melnyks}])
    assert [q["id"] for q in plan["questions"]] == ["r-1"]
    _, sulimani, _ = _person("Karim Haddad", "Karim Sulimani", "Pedro Sánchez")
    for text, cmd in [
        ("Ахмеду и Кариму Сулимани аванс по пятьдесят",
         {"type": "advance", "people": [ahmed, sulimani], "amount": 50}),
        ("Ахмеду восемь часов на обрезке у Педро",
         {"type": "hours", "people": [ahmed], "job": w["j"]["Обрезка"], "hours": 8}),
        ("Ахмеда переименуй в Хуан", {"type": "person_edit", "person": ahmed, "name": "Хуан"}),
    ]:
        assert check(client, w, text, [cmd])["status"] == "check", text


def _advance(*people, amount=50):
    return {"type": "advance", "people": list(people), "amount": amount}


def _warned(client, w, text, *commands, **more):
    plan = check(client, w, text, commands, **more)
    assert plan["status"] == "check", plan["questions"]
    return plan["warn"]


def test_name_the_model_lost_is_a_warning(client, w):
    """Хуана во фразе слышно, а в командах нет. Не вопрос: ответ на него был бы не про ту сумму."""
    ahmed, fatima = w["p"]["Ahmed Benali"], w["p"]["Fatima Zahra"]
    for text in ("Ахмеду и Хуану аванс по пятьдесят", "Ахмеду Бенали и Хуану аванс по пятьдесят"):
        assert "«Хуану»" in _warned(client, w, text, _advance(ahmed))
    assert "«Хуану»" in _warned(client, w, "Ахмеду аванс сто, а Фатиме и Хуану по пятьдесят",
                                _advance(ahmed, amount=100), _advance(fatima))
    place(w, "Обрезка", "Ahmed Benali", "Juan García")
    everyone = {"type": "hours", "everyone": True, "job": w["j"]["Обрезка"], "hours": 8}
    assert "«Хуану»" in _warned(client, w, "всем на обрезке по восемь, Хуану шесть", everyone)
    assert "«Хуана»" in _warned(client, w, "всем на обрезке кроме Ахмеда и Хуана по восемь",
                                {**everyone, "except": [ahmed]})


def test_person_picked_by_hand_is_not_missing(client, w):
    """Модель выбрала Фатиму, человек поправил на Хуана: больше не спрашиваем и не предупреждаем."""
    juan = w["p"]["Juan García"]
    for cmd in (_advance(w["p"]["Fatima Zahra"]),
                {"type": "person_edit", "person": w["p"]["Fatima Zahra"], "manager": True}):
        text = "Хуану аванс пятьдесят, он руководитель"
        (q,) = check(client, w, text, [cmd])["questions"]
        assert _warned(client, w, text, cmd, answers={q["id"]: juan}) == ""


def test_lost_name_is_not_explained_by_something_else(client, w):
    ahmed = w["p"]["Ahmed Benali"]
    _, sulimani, _ = _person("Karim Haddad", "Karim Sulimani", "Pedro Sánchez")
    hours = {"type": "hours", "people": [ahmed], "job": w["j"]["Обрезка"], "hours": 8}
    # непонятое имя, на которое не ссылается ни одна команда: о нём никто не спросит
    assert "«Мельнику»" in _warned(client, w, "Ахмеду и Мельнику аванс по пятьдесят", _advance(ahmed), unknown=[
        {"ref": -1, "kind": "person", "heard": "Мельнику", "options": []}])
    # заказчика работы зовут так же, но сказано «Ахмеду и Педро»
    assert "«Педро»" in _warned(client, w, "Ахмеду и Педро по восемь часов на обрезке", hours)
    assert _warned(client, w, "Ахмеду восемь часов на обрезке у Педро", hours) == ""
    assert _warned(client, w, "Ахмеда на сбор на уэрта норте у Педро", {
        "type": "assign", "people": [ahmed], "title": "Сбор", "field": w["f"]["Huerta Norte"]}) == ""
    # второй Карим — не тот, кого уже назвали с фамилией
    assert "«Кариму»" in _warned(client, w, "Кариму Сулимани сто, Ахмеду и Кариму по пятьдесят",
                                 _advance(sulimani, amount=100), _advance(ahmed))
    # заказчицу Carmen никто не называл
    db = SessionLocal()
    db.get(Client, w["clients"]["pedro"]).name = "Carmen López"
    db.commit()
    db.close()
    assert "«Кариму»" in _warned(client, w, "Ахмеду и Кариму по восемь часов на обрезке", hours)


def test_weakly_heard_second_name_is_a_warning(client, w):
    youssef, _ = _person("Youssef Amrani", "Rachid Haddad")
    assert "«Рашеду»" in _warned(client, w, "Юсафу и Рашеду аванс по пятьдесят", _advance(youssef))


@pytest.mark.parametrize("worker,text,heard", [
    ("Ali Mansour", "Ахмеду и Али аванс по пятьдесят", "Али"),
    ("Аня Коваль", "Ахмеду и Ане аванс по пятьдесят", "Ане"),
    ("Mohamed Tazi", "Ахмеду и Мухаммеду аванс по пятьдесят", "Мухаммеду"),
    ("Ibrahim Naciri", "Ахмеду и Ибрагиму аванс по пятьдесят", "Ибрагиму"),
    ("Youssef Amrani", "Ахмеду и Юсифу Амрами аванс по пятьдесят", "Юсифу"),
])
def test_short_long_and_misheard_lost_names(client, w, worker, text, heard):
    _person(worker)
    assert f"«{heard}»" in _warned(client, w, text, _advance(w["p"]["Ahmed Benali"]))


def test_short_name_whose_money_went_to_another(client, w):
    ahmed = w["p"]["Ahmed Benali"]
    _person("Ali Mansour")
    assert "«Али»" in _warned(client, w, "Ахмеду сто, Али пятьдесят аванс",
                              _advance(ahmed, amount=100), _advance(ahmed))


def test_name_said_twice_is_explained_once(client, w):
    """Имя в пометке, в новом человеке или у хозяина поля не прячет того, кого пропустили."""
    ahmed, juan = w["p"]["Ahmed Benali"], w["p"]["Juan García"]
    _person("Karim Haddad", "Pedro Sánchez")
    assign = {"type": "assign", "people": [ahmed], "title": "Полив", "field": w["f"]["La Loma"]}
    assert "«Хуана»" in _warned(
        client, w, "Ахмеда и Хуана на полив на Ла Лома, проезд после дома Хуана налево", assign,
        {"type": "field_edit", "field": w["f"]["La Loma"], "note": "после дома Хуана налево"})
    assert "«Karim»" in _warned(
        client, w, "Nuevo trabajador Karim Sulimani, nueve euros. Anticipo de cincuenta a Ahmed y a Karim",
        {"type": "person_new", "ref": -1, "name": "Karim Sulimani", "rate": 9}, _advance(ahmed))
    assert "«Педро»" in _warned(client, w, "Ахмеда, Педро и Хуана на сбор на уэрта норте", {
        "type": "assign", "people": [ahmed, juan], "title": "Сбор", "field": w["f"]["Huerta Norte"]})


@pytest.mark.parametrize("worker,text", [
    ("Ali Mansour", "Ахмеду Бенали аванс пятьдесят al riego"),
    ("Noé Ruiz", "Ахмеду Бенали аванс no пятьдесят"),
    ("Вера Лис", "Ахмеду Бенали аванс пятьдесят за два ведра"),
    ("Said Alaoui", "Ахмеду Бенали аванс пятьдесят в саду"),
])
def test_ordinary_words_are_not_names(client, w, worker, text):
    _person(worker)
    assert _warned(client, w, text, _advance(w["p"]["Ahmed Benali"])) == ""


def test_long_note_with_a_name_is_checked_quickly(client, w):
    note = " ".join(["после дома Хуана налево и прямо до старого колодца у дороги"] * 8)
    started = time.monotonic()
    assert _warned(client, w, f"Как проехать на Ла Лома {note}", {
        "type": "field_edit", "field": w["f"]["La Loma"], "note": note}) == ""
    assert time.monotonic() - started < 3


def test_customer_name_does_not_make_another_job_heard(client, w):
    """Педро — и работник, и заказчик: работа, которую не расслышали, — та, где он стоит."""
    w["p"]["Pedro Sánchez"], = _person("Pedro Sánchez")
    db = SessionLocal()
    db.get(Task, w["j"]["Обрезка"]).locations = []
    db.commit()
    db.close()
    place(w, "Прополка", "Pedro Sánchez")
    plan = check(client, w, "Педро восемь часов на культивации", [
        {"type": "hours", "people": [w["p"]["Pedro Sánchez"]], "job": w["j"]["Прополка"], "hours": 8}])
    assert plan["status"] == "check" and plan["steps"][0]["job"] == "Прополка"


def test_dated_rate_that_changes_nothing(client, w):
    ahmed = _rates(w, (rates.RATE_EPOCH, 12))
    plan = check(client, w, "Ахмеду ставка двенадцать со вчера", [
        {"type": "person_edit", "person": ahmed, "rate": 12, "rate_from": YESTERDAY.isoformat()}])
    assert plan["status"] == "nothing" and rows(plan)["Ставка"]["note"] == "уже так"


def test_heard_job_is_not_replaced_by_where_the_person_stands(client, w):
    place(w, "Прополка", "Ahmed Benali")
    plan = check(client, w, "Ахмеду восемь часов на поливе", [
        {"type": "hours", "people": [w["p"]["Ahmed Benali"]], "job": w["j"]["Прополка"], "hours": 8}])
    assert plan["status"] == "ask"


def test_every_job_dropped_after_a_person_who_cannot_be_added(client, w):
    place(w, "Полив", "Ahmed Benali")
    place(w, "Обрезка", "Juan García")
    cmd = [{"type": "person_new", "ref": -1, "name": "Иван", "phone": "699888777", "rate": 9},
           {"type": "hours", "people": [-1, w["p"]["Ahmed Benali"], w["p"]["Juan García"]], "hours": 5}]
    text = "новому Ивану, Ахмеду и Хуану по пять"
    drop = [s["cmd"] for s in check(client, w, text, cmd)["steps"] if s["calls"]]
    assert len(drop) == 2 and check(client, w, text, cmd, skip=drop)["status"] == "nothing"


# ---------- последнее ревью перед выкладкой ----------

@pytest.mark.parametrize("people,text", [
    (["Karim Benali", "Ahmed Benali", "Ahmed Tazi"], "Кариму Бенали, Ахмеду аванс по сто"),
    (["Karim Benali", "Ahmed Benali", "Ahmed Tazi"], "Кариму Бенали Ахмеду аванс по сто"),
    (["Juan Fernández", "José Luis Fernández", "José Martínez"], "Хуану Фернандесу и Хосе аванс по сто"),
])
def test_surname_of_the_one_before_does_not_choose_between_namesakes(client, w, people, text):
    db = SessionLocal()
    db.query(User).filter(User.name.in_(["Ahmed Benali", "Juan García"])).update({"is_active": False})
    db.commit()
    db.close()
    first, wrong, right = _person(*people)
    plan = check(client, w, text, [_advance(first, wrong)])
    assert plan["status"] == "ask" and len(plan["questions"]) == 1, plan["steps"]
    assert {wrong, right} <= {o["id"] for o in plan["questions"][0]["options"][:3]}
    plan = check(client, w, text, [_advance(first, wrong)], answers={plan["questions"][0]["id"]: right})
    assert set(rows(plan)) == {people[0], people[2]}


@pytest.mark.parametrize("text", [
    "Кариму Тази, Ахмеду Бенали аванс по сто", "Кариму Тази и Ахмеду Бенали по сто",
    "Ахмеду Бенали, Кариму Тази аванс по сто"])
def test_full_names_in_a_row_are_not_questioned(client, w, text):
    karim, _ = _person("Karim Tazi", "Ahmed Tazi")
    plan = check(client, w, text, [_advance(karim, w["p"]["Ahmed Benali"])])
    assert plan["status"] == "check", plan["questions"]


@pytest.mark.parametrize("order", [1, -1])
def test_the_same_people_without_one(client, w, order):
    place(w, "Полив", "Ahmed Benali", "Juan García", day=YESTERDAY)
    job = w["j"]["Полив"]
    plan = check(client, w, "На поливе те же, что вчера, только без Ахмеда", [
        {"type": "repeat", "job": job},
        {"type": "unassign", "people": [w["p"]["Ahmed Benali"]], "job": job}][::order])
    run(client, w, plan)
    db = SessionLocal()
    there = {a.user_id for a in db.query(DayAssignment).filter_by(work_date=TODAY, task_id=job)}
    db.close()
    assert there == {w["p"]["Juan García"]}


def _owed_to_the_one_who_left(w):
    db = SessionLocal()
    db.add(WorkEntry(work_date=YESTERDAY, user_id=w["gone"], task_id=w["j"]["Обрезка"], hours=8,
                     rate_snapshot=10, entered_by=w["boss"]["id"]))
    db.commit()
    db.close()


def test_the_one_who_left_is_paid_and_not_his_namesake(client, w):
    _owed_to_the_one_who_left(w)
    haddad, = _person("Rachid Haddad")
    db = SessionLocal()
    db.add(WorkEntry(work_date=YESTERDAY, user_id=haddad, task_id=w["j"]["Обрезка"], hours=2,
                     rate_snapshot=10, entered_by=w["boss"]["id"]))
    db.commit()
    db.close()
    # модель об ушедших не знает и берёт тёзку
    phrase, pay = "Выплати Рашиду Уали всё", [{"type": "pay", "people": [haddad], "all": True}]
    q = check(client, w, phrase, pay)["questions"][0]
    assert w["gone"] in [o["id"] for o in q["options"][:2]]
    plan = check(client, w, phrase, pay, answers={q["id"]: w["gone"]})
    assert rows(plan)["Rachid Ouali"]["value"].startswith("80") and plan["warn"] == ""
    run(client, w, plan)
    db = SessionLocal()
    assert [(p.user_id, p.net) for p in db.query(Payout)] == [(w["gone"], 80)]
    db.close()
    # выплату, записанную по ошибке, можно и отменить
    cancel = check(client, w, "Отмени выплату Рашиду Уали", [{"type": "cancel_money", "person": -1}],
                   unknown=[{"ref": -1, "kind": "person", "heard": "Рашиду Уали", "options": []}])
    assert cancel["questions"][0]["options"][0]["id"] == w["gone"]


def test_the_one_who_left_does_not_get_in_the_way(client, w):
    _owed_to_the_one_who_left(w)
    haddad, = _person("Rachid Haddad")
    for command in (_advance(haddad), {"type": "hours", "people": [haddad], "job": w["j"]["Полив"], "hours": 8}):
        assert check(client, w, "Рашиду на поливе", [command])["status"] == "check"
    plan = check(client, w, "Всем аванс по десять", [{"type": "advance", "everyone": True, "amount": 10}])
    assert "Rachid Ouali" not in rows(plan)


def test_long_phrase_about_many_people_is_quick(client, w):
    said = [f"{a} {b}" for a in ("Karim", "Youssef", "Omar", "Hassan", "Antonio")
            for b in ("Haddad", "Amrani", "Moreno", "Ouali")]
    ids = _person(*said)
    started = time.monotonic()
    plan = check(client, w, ", ".join(f"{name} аванс {n + 10}" for n, name in enumerate(said)),
                 [_advance(x, amount=n + 10) for n, x in enumerate(ids)])
    assert time.monotonic() - started < 3
    assert plan["status"] == "check", plan["questions"]


def test_reply_that_is_not_from_the_model_is_a_clear_refusal(client, w, voice_on, monkeypatch):
    class Page:
        def __init__(self, **kw):
            self.messages = self

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def create(self, **kw):
            return "<html>proxy</html>"
    monkeypatch.setattr(anthropic, "Anthropic", Page)
    r = client.post("/api/command/parse", json={"text": "x"}, headers=init_for(w["boss"]))
    assert r.status_code == 503
    assert drafts.read("[" * 200_000) is None


def _dry(client, w, text, *commands, **more):
    """Кого ставят и снимают запросы, по порядку: (путь, работа, люди)."""
    plan = check(client, w, text, commands, **more)
    assert plan["status"] == "check", plan
    return [(c["path"].rsplit("/", 1)[-1], c["body"].get("task_id"),
             c["body"].get("user_ids") or c["body"].get("user_id") or list(c["body"].get("seen", {})))
            for s in plan["steps"] for c in s["calls"]]


def test_taken_off_before_hours_or_another_day_stays_in_order(client, w):
    ahmed, juan = w["p"]["Ahmed Benali"], w["p"]["Juan García"]
    prune, water = w["j"]["Обрезка"], w["j"]["Полив"]
    place(w, "Обрезка", "Ahmed Benali", "Juan García")
    place(w, "Полив", "Ahmed Benali", day=YESTERDAY)
    calls = _dry(client, w, "Ахмеда с обрезки сними, всем по восемь, а на завтра те же", {
        "type": "unassign", "people": [ahmed], "job": prune}, {
        "type": "hours", "everyone": True, "hours": 8}, {
        "type": "repeat", "job": prune, "day": (TODAY + timedelta(days=1)).isoformat()})
    assert calls[:2] == [("unassign", prune, ahmed), ("person-hours", prune, juan)]
    calls = _dry(client, w, "Всех сними, на полив тех же, что вчера",
                 {"type": "unassign", "everyone": True}, {"type": "repeat", "job": water})
    assert calls[-1][:2] == ("copy", water) and ("unassign", water, ahmed) not in calls
    # поставили на другую работу: снять — с прежней
    calls = _dry(client, w, "Ахмеда на полив, с прежней сними", {
        "type": "assign", "people": [ahmed], "job": water}, {"type": "unassign", "people": [ahmed]})
    assert calls == [("assign", water, [ahmed]), ("unassign", prune, ahmed)]
    calls = _dry(client, w, "Ахмеда на полив, остальных сними", {
        "type": "assign", "people": [ahmed], "job": water}, {"type": "unassign", "everyone": True})
    assert ("unassign", water, ahmed) not in calls


def test_answer_about_the_one_who_left_is_not_given_to_the_namesake(client, w):
    _owed_to_the_one_who_left(w)
    haddad, = _person("Rachid Haddad")
    db = SessionLocal()
    db.add(WorkEntry(work_date=YESTERDAY, user_id=haddad, task_id=w["j"]["Обрезка"], hours=2,
                     rate_snapshot=10, entered_by=w["boss"]["id"]))
    db.commit()
    db.close()
    text = "Рашиду выплати всё и дай аванс пятьдесят"
    commands = [{"type": "pay", "people": [haddad], "all": True}, _advance(haddad)]
    q = check(client, w, text, commands)["questions"][0]
    plan = check(client, w, text, commands, answers={q["id"]: w["gone"]})
    assert "Rachid Ouali" in rows(plan) and "Rachid Ouali" in plan["steps"][1]["stop"]
    assert not plan["steps"][1]["calls"]


def test_answer_takes_the_surname_from_the_next_one(client, w):
    benali, tazi, other = _person("Karim Benali", "Karim Tazi", "Ahmed Tazi")
    ahmed = w["p"]["Ahmed Benali"]
    text, commands = "Кариму Бенали, Ахмеду аванс по сто", [_advance(tazi, ahmed)]
    q = check(client, w, text, commands)["questions"][0]
    assert q["id"] == f"s.person.{tazi}"
    plan = check(client, w, text, commands, answers={q["id"]: benali})
    assert plan["status"] == "ask" and other in [o["id"] for o in plan["questions"][0]["options"][:2]]


def test_same_person_by_number_and_by_words_is_asked_once(client, w):
    plan = check(client, w, "Ахмеду Бенали аванс сто и восемь часов на поливе", [
        _advance(w["p"]["Ahmed Benali"]),
        {"type": "hours", "people": [-1], "job": w["j"]["Полив"], "hours": 8}],
        unknown=[{"ref": -1, "kind": "person", "heard": "Ахмеду Бенали", "options": []}])
    assert [q["id"] for q in plan["questions"]] == ["r-1"]


def test_answer_about_a_job_is_not_a_person(client, w):
    """Модель дала один номер и человеку, и работе: ответ про работу — не ответ «кто это»."""
    ahmed, juan = w["p"]["Ahmed Benali"], w["p"]["Juan García"]
    cmds = [_advance(-1), {"type": "hours", "people": [ahmed], "job": -1, "hours": 8}]
    unknown = [{"ref": -1, "kind": "job", "heard": "поливе", "options": []}]
    plan = check(client, w, "Хуяну аванс сто, Ахмеду восемь на поливе", cmds, unknown=unknown,
                 answers={"c0.person.-1": juan, "r-1": ahmed})
    paid = [c["body"]["user_id"] for s in plan["steps"] for c in s["calls"] if "advances" in c["path"]]
    assert paid == [juan]


@pytest.mark.parametrize("between", ["assign", "hours", "skipped"])
def test_taken_off_stays_off_whatever_is_said_about_the_others(client, w, between):
    ahmed, juan, serg = (w["p"][n] for n in ("Ahmed Benali", "Juan García", "Сергій Мельник"))
    prune = w["j"]["Обрезка"]
    place(w, "Обрезка", "Ahmed Benali", "Juan García", day=YESTERDAY)
    middle = {"type": "assign", "people": [serg], "job": prune}
    if between == "hours":
        place(w, "Обрезка", "Сергій Мельник")
        middle = {"type": "hours", "people": [serg], "job": prune, "hours": 6}
    if between == "skipped":
        middle = {"type": "hours", "everyone": True, "hours": 8}
    calls = _dry(client, w, "Без Ахмеда, Сергея Мельника на обрезку, остальные те же, всем по восемь", {
        "type": "unassign", "people": [ahmed]}, middle, {"type": "repeat", "job": prune}, {
        "type": "hours", "everyone": True, "hours": 8}, skip=[1] if between == "skipped" else [])
    worked = [who for path, _, who in calls if path == "person-hours"]
    assert ("unassign", prune, ahmed) in calls and ahmed not in worked and juan in worked


def test_taken_off_every_job_that_is_repeated(client, w):
    ahmed, prune, water = w["p"]["Ahmed Benali"], w["j"]["Обрезка"], w["j"]["Полив"]
    place(w, "Обрезка", "Ahmed Benali", "Juan García", day=YESTERDAY)
    place(w, "Полив", "Ahmed Benali", "Fatima Zahra", day=YESTERDAY)
    plan = check(client, w, "Без Ахмеда, на обрезке и на поливе те же", [
        {"type": "unassign", "people": [ahmed]}, {"type": "repeat", "job": prune},
        {"type": "repeat", "job": water}])
    assert [s["cmd"] for s in plan["steps"]] == ["1", "2", "0"] or \
        [s["cmd"] for s in plan["steps"]] == [1, 2, 0]
    assert [c["body"]["task_id"] for c in plan["steps"][2]["calls"]] == [prune, water]


def test_taken_off_here_with_hours_elsewhere(client, w):
    """Часы на другой работе — не повод оставить человека там, откуда его сняли."""
    ahmed, prune, water = w["p"]["Ahmed Benali"], w["j"]["Обрезка"], w["j"]["Полив"]
    place(w, "Обрезка", "Ahmed Benali", "Juan García", day=YESTERDAY)
    calls = _dry(client, w, "Без Ахмеда, ему на поливе восемь, на обрезке те же, всем на обрезке по восемь", {
        "type": "unassign", "people": [ahmed]}, {
        "type": "hours", "people": [ahmed], "job": water, "hours": 8}, {
        "type": "repeat", "job": prune}, {"type": "hours", "everyone": True, "job": prune, "hours": 8})
    assert ("person-hours", water, ahmed) in calls and ("unassign", prune, ahmed) in calls
    assert ("person-hours", prune, ahmed) not in calls


def test_taken_off_the_job_chosen_in_the_answer(client, w):
    ahmed, prune = w["p"]["Ahmed Benali"], w["j"]["Обрезка"]
    place(w, "Обрезка", "Ahmed Benali", "Juan García", day=YESTERDAY)
    calls = _dry(client, w, "Ахмеда с абрески сними, остальные те же", {
        "type": "unassign", "people": [ahmed], "job": -1}, {"type": "repeat", "job": prune},
        unknown=[{"ref": -1, "kind": "job", "heard": "абрески", "options": []}],
        answers={"r-1": prune, f"s.job.{prune}": prune})
    assert calls[-1] == ("unassign", prune, ahmed)


def test_two_namesakes_with_two_sums_are_not_one_person(client, w):
    db = SessionLocal()
    db.add_all([User(name=n) for n in ("Мария Иванова", "Мария Петренко")])
    db.commit()
    ivan = db.query(User).filter_by(name="Мария Иванова").one().id
    db.close()
    plan = check(client, w, "Марии десять и Марии Ивановой тридцать", [
        {"type": "advance", "people": [ivan], "amount": 10},
        {"type": "advance", "people": [-3], "amount": 30}],
        unknown=[{"ref": -3, "kind": "person", "heard": "Марии Ивановой", "options": []}],
        answers={"r-3": ivan})
    assert plan["status"] == "ask" and plan["questions"][0]["id"] == f"s.person.{ivan}"


def test_full_name_of_the_one_who_left_is_not_the_namesake(client, w):
    db = SessionLocal()
    db.add_all([User(name="Rachid Haddad"), User(name="Rachid Ouali", is_active=False)])
    db.commit()
    haddad = db.query(User).filter_by(name="Rachid Haddad").one().id
    db.close()
    plan = check(client, w, "Рашиду Уали аванс сто", [_advance(haddad)])
    assert plan["status"] == "ask" and "Rachid Ouali" in plan["questions"][0]["text"]
    assert check(client, w, "Рашиду Хаддаду аванс сто", [_advance(haddad)])["status"] == "check"
    assert check(client, w, "Рашиду Уали аванс сто", [_advance(haddad)],
                 answers={f"s.person.{haddad}": haddad})["status"] == "check"


def test_everyone_except_the_one_who_left(client, w):
    """Ушедшего среди «всех» и так нет: «кроме него» не повод отказать остальным."""
    _owed_to_the_one_who_left(w)
    gone, (haddad,) = w["gone"], _person("Rachid Haddad")
    plan = check(client, w, "Рашиду выплати всё, всем кроме него аванс по пятьдесят", [
        {"type": "pay", "people": [-1], "all": True},
        {"type": "advance", "everyone": True, "except": [-1], "amount": 50}],
        unknown=[{"ref": -1, "kind": "person", "heard": "Рашиду", "options": []}],
        answers={"r-1": gone})
    paid = [c["body"].get("user_id") for s in plan["steps"] for c in s["calls"]]
    assert plan["status"] == "check" and haddad in paid and gone not in paid


def test_everyone_gets_hours_except_the_one_who_left(client, w):
    _owed_to_the_one_who_left(w)
    _person("Rachid Haddad")
    place(w, "Обрезка", "Ahmed Benali")
    calls = _dry(client, w, "Рашиду выплати всё, всем кроме него по восемь", {
        "type": "pay", "people": [-1], "all": True}, {
        "type": "hours", "everyone": True, "except": [-1], "hours": 8},
        unknown=[{"ref": -1, "kind": "person", "heard": "Рашиду", "options": []}],
        answers={"r-1": w["gone"]})
    assert calls[-1] == ("person-hours", w["j"]["Обрезка"], w["p"]["Ahmed Benali"])


def test_who_can_only_be_paid_is_offered_whatever_comes_first(client, w):
    """Про одного спрашивают две команды сразу: в списке — все, кто годится хоть одной."""
    _owed_to_the_one_who_left(w)
    haddad, = _person("Rachid Haddad")
    plan = check(client, w, "Рашиду Уали дай аванс и выплати всё", [
        _advance(haddad), {"type": "pay", "people": [haddad], "all": True}])
    (q,) = plan["questions"]
    assert w["gone"] in [o["id"] for o in q["options"][:q["likely"]]]


def test_surname_of_the_next_one_is_not_the_one_who_left(client, w):
    ahmed, (tazi,) = w["p"]["Ahmed Benali"], _person("Karim Tazi")
    db = SessionLocal()
    db.add(User(name="Karim Benali", is_active=False))
    db.commit()
    db.close()
    for text in ("Ахмеду Бенали, Кариму по пятьдесят", "Ахмед Бенали. Карим по пятьдесят",
                 "Ахмеду Бенали и Кариму по пятьдесят", "Кариму, Ахмеду Бенали по пятьдесят"):
        assert check(client, w, text, [_advance(ahmed, tazi)])["status"] == "check", text
    for text in ("Кариму Бенали пятьдесят", "Ахмеду Бенали, Кариму Бенали по пятьдесят"):
        people = [ahmed, tazi] if "Ахмеду" in text else [tazi]
        assert check(client, w, text, [_advance(*people)])["status"] == "ask", text


def test_name_of_two_like_words_needs_two_spoken():
    assert names.said("Hassan Hassan", ["хасану", "хасану"]) > 1.5


def test_one_word_is_not_both_first_name_and_surname():
    assert names.said("María Marín", ["марин"]) == names.said("Carmen Marín", ["марин"])


def test_taken_off_the_same_people_but_stays_where_he_was(client, w):
    place(w, "Обрезка", "Ahmed Benali", "Juan García", day=YESTERDAY)
    place(w, "Прополка", "Ahmed Benali")
    plan = check(client, w, "Без Ахмеда, остальные на обрезке те же", [
        {"type": "unassign", "people": [w["p"]["Ahmed Benali"]]},
        {"type": "repeat", "job": w["j"]["Обрезка"]}])
    assert plan["status"] == "check" and "Прополка" in plan["steps"][-1]["rows"][0]["note"]


def test_put_back_by_name_is_not_taken_off(client, w):
    ahmed, water, weed = w["p"]["Ahmed Benali"], w["j"]["Полив"], w["j"]["Прополка"]
    for job in ("Полив", "Прополка"):
        place(w, job, "Ahmed Benali", "Juan García", day=YESTERDAY)
    calls = _dry(client, w, "Без Ахмеда, на поливе те же, Ахмеда на полив, на прополке те же", {
        "type": "unassign", "people": [ahmed]}, {"type": "repeat", "job": water}, {
        "type": "assign", "people": [ahmed], "job": water}, {"type": "repeat", "job": weed})
    assert [c[1] for c in calls if c[0] == "unassign"] == [weed]


def test_job_settled_without_a_question_is_the_same_job(client, w):
    ahmed, prune = w["p"]["Ahmed Benali"], w["j"]["Обрезка"]
    place(w, "Обрезка", "Ahmed Benali", "Juan García", day=YESTERDAY)
    place(w, "Обрезка", "Ahmed Benali")
    calls = _dry(client, w, "Ахмеда с абрески сними, остальные на обрезке те же", {
        "type": "unassign", "people": [ahmed], "job": -1}, {"type": "repeat", "job": prune},
        unknown=[{"ref": -1, "kind": "job", "heard": "абрески", "options": [prune, w["j"]["Полив"]]}])
    assert calls[-1] == ("unassign", prune, ahmed)


def test_job_answered_elsewhere_does_not_take_these_hours(client, w):
    juan, fatima = w["p"]["Juan García"], w["p"]["Fatima Zahra"]
    water, weed = w["j"]["Полив"], w["j"]["Прополка"]
    place(w, "Полив", "Juan García", "Fatima Zahra")
    calls = _dry(client, w, "Хуана с полива сними, Фатиме на прополке пять", {
        "type": "unassign", "people": [juan], "job": -1}, {
        "type": "hours", "people": [fatima], "job": weed, "hours": 5},
        unknown=[{"ref": -1, "kind": "job", "heard": "полива", "options": []}], answers={"r-1": water})
    assert calls[-1] == ("person-hours", weed, fatima)


def test_comma_inside_the_name_of_the_one_who_left(client, w):
    haddad, = _person("Rachid Haddad")
    assert check(client, w, "Рашиду, Уали пятьдесят", [_advance(haddad)])["status"] == "ask"


def test_the_one_who_left_next_to_his_namesake_is_a_warning(client, w):
    haddad, = _person("Rachid Haddad")
    commands = [_advance(haddad, amount=100), _advance(haddad)]
    assert "Уали" in check(client, w, "Рашиду Уали сто, Рашиду Хаддаду пятьдесят", commands)["warn"]
    assert not check(client, w, "Рашиду Хаддаду сто и ещё пятьдесят", commands)["warn"]


def test_ordinary_word_is_not_the_one_who_left(client, w):
    db = SessionLocal()
    db.add_all([User(name="Vera", is_active=False), User(name="Rosa", is_active=False)])
    db.commit()
    db.close()
    ahmed = w["p"]["Ahmed Benali"]
    for text in ("Ахмеду Бенали вчера аванс пятьдесят", "Ahmed Benali cincuenta euros a mano"):
        assert not check(client, w, text, [_advance(ahmed)])["warn"], text
