"""Приглашение по ссылке (доска #24).

Главное правило владельца: ссылка сама никого не привязывает, открыть
приложение может только Telegram с тем номером, что записал руководитель.
Жизнь ссылки: действует / использована / просрочена / отменена / чужой номер.
"""
import itertools
from datetime import timedelta

import pytest

import app.bot.router as bot_router_mod
import app.routers.invite as invite_mod
import app.routers.users as users_mod
from app.bot.i18n import t
from app.bot.telegram import WEBHOOK_SECRET
from app.db import SessionLocal
from app.models import AccessRequest, AuditLog, Invite, InviteOpening, User
from app.services import invites
from tests.conftest import init_for, make_init_data, seed_manager

H = {"X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET}
BOSS_TG = 100001
APP_URL = "https://farm.example/app"
# номера и Telegram разных тестов не должны совпадать: база одна на модуль
_seq = itertools.count(1)


@pytest.fixture(scope="module")
def boss(fresh_db):
    return seed_manager()


@pytest.fixture(autouse=True)
def stubs(monkeypatch, fake_telegram):
    """Имя бота и адрес Mini App без обращения к Telegram."""
    monkeypatch.setattr(users_mod, "bot_username", lambda: "farm_bot")
    monkeypatch.setattr(users_mod, "bot_has_main_app", lambda: False)
    monkeypatch.setattr(invite_mod, "bot_username", lambda: "farm_bot")
    monkeypatch.setattr(bot_router_mod, "mini_app_url", lambda: APP_URL)
    fake_telegram.sent.clear()


def new_phone() -> str:
    return f"+34 600 {next(_seq):06d}"


def new_tg() -> int:
    return 900000 + next(_seq)


def add_person(client, boss, **over) -> dict:
    body = {"name": f"Работник {next(_seq)}", "phone": new_phone(), "lang": "es",
            "hourly_rate": "10", **over}
    r = client.post("/api/users", json=body, headers=init_for(boss))
    assert r.status_code == 200, r.text
    return r.json()


def invite(client, boss, person, renew=False):
    return client.post(f"/api/users/{person['id']}/invite",
                       json={"renew": renew}, headers=init_for(boss))


def token_of(response) -> str:
    assert response.status_code == 200, response.text
    return response.json()["link"].split("?start=")[1]


def tg_start(client, tg_id, token="", lang="ru", first_name="Гость"):
    text = f"/start {token}".strip()
    r = client.post("/bot/webhook", headers=H, json={"message": {
        "chat": {"id": tg_id}, "text": text,
        "from": {"id": tg_id, "first_name": first_name, "language_code": lang}}})
    assert r.status_code == 200, r.text


def tg_contact(client, tg_id, phone, owner_id=None, first_name="Гость", username=None):
    frm = {"id": tg_id, "first_name": first_name, "language_code": "ru"}
    if username:
        frm["username"] = username
    r = client.post("/bot/webhook", headers=H, json={"message": {
        "chat": {"id": tg_id}, "from": frm,
        "contact": {"user_id": owner_id or tg_id, "phone_number": phone}}})
    assert r.status_code == 200, r.text


def to(fake, chat_id) -> list[tuple]:
    return [m for m in fake.sent if m[0] == chat_id]


def db_user(user_id) -> User:
    with SessionLocal() as db:
        return db.get(User, user_id)


def db_invite(token) -> Invite:
    with SessionLocal() as db:
        return db.query(Invite).filter(Invite.token == token).one()


def state_of(client, boss, person) -> str:
    r = client.get(f"/api/users/{person['id']}", headers=init_for(boss))
    return r.json()["invite_state"]


def expire(token):
    with SessionLocal() as db:
        row = db.query(Invite).filter(Invite.token == token).one()
        row.expires_at = invites.now_utc() - timedelta(minutes=1)
        db.commit()


def asks_for_contact(message) -> bool:
    keyboard = (message[2] or {}).get("keyboard")
    return bool(keyboard and keyboard[0][0]["request_contact"])


# ---------- API руководителя ----------

def test_create_returns_link_qr_and_message(client, boss):
    person = add_person(client, boss)
    assert state_of(client, boss, person) == "none"
    body = invite(client, boss, person).json()
    token = body["link"].removeprefix("https://t.me/farm_bot?start=")
    assert len(token) >= 20 and token != body["link"]
    assert body["qr"].startswith("data:image/svg+xml")
    assert body["phone"] == person["phone"]
    # текст — на языке человека, без ссылки (её добавляет приложение)
    assert person["name"] in body["message"] and "«Compartir»" in body["message"] and "de abajo" in body["message"]
    row = db_invite(token)
    assert row.expires_at - row.created_at == timedelta(days=invites.INVITE_DAYS)
    assert state_of(client, boss, person) == "invited"
    listed = client.get("/api/users", headers=init_for(boss)).json()
    assert [u["invite_state"] for u in listed if u["id"] == person["id"]] == ["invited"]
    summary = client.get(f"/api/users/{person['id']}/summary", headers=init_for(boss))
    assert summary.json()["invite_state"] == "invited"


def test_second_tap_returns_same_link_and_renew_replaces_it(client, boss):
    person = add_person(client, boss)
    first = token_of(invite(client, boss, person))
    assert token_of(invite(client, boss, person)) == first
    second = token_of(invite(client, boss, person, renew=True))
    assert second != first
    assert db_invite(first).revoked_at is not None
    with SessionLocal() as db:
        live = db.query(Invite).filter(Invite.user_id == person["id"],
                                       Invite.revoked_at.is_(None)).count()
    assert live == 1


def test_expired_link_is_replaced_without_renew(client, boss):
    person = add_person(client, boss)
    first = token_of(invite(client, boss, person))
    expire(first)
    assert state_of(client, boss, person) == "expired"
    assert token_of(invite(client, boss, person)) != first
    assert state_of(client, boss, person) == "invited"


def test_revoke(client, boss):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    r = client.delete(f"/api/users/{person['id']}/invite", headers=init_for(boss))
    assert r.json()["invite_state"] == "none"
    assert db_invite(token).revoked_at is not None


@pytest.mark.parametrize("over, status", [
    ({"phone": None}, 400),
    ({"phone": "12345"}, 400),
    ({"is_manager": True}, 400),
])
def test_cannot_invite(client, boss, over, status):
    person = add_person(client, boss, **over)
    assert invite(client, boss, person).status_code == status


def test_cannot_invite_inactive_or_joined(client, boss):
    gone = add_person(client, boss)
    client.delete(f"/api/users/{gone['id']}", headers=init_for(boss))
    assert invite(client, boss, gone).status_code == 400
    assert invite(client, boss, boss).status_code == 400  # руководитель
    joined = add_person(client, boss)
    tg_contact(client, new_tg(), joined["phone"])
    assert invite(client, boss, joined).status_code == 409


def test_no_bot_name_no_invite_row(client, boss, monkeypatch):
    person = add_person(client, boss)
    monkeypatch.setattr(users_mod, "bot_username", lambda: None)
    assert invite(client, boss, person).status_code == 503
    assert state_of(client, boss, person) == "none"


def test_only_manager(client, boss):
    person = add_person(client, boss)
    tg = new_tg()
    tg_contact(client, tg, person["phone"])
    other = add_person(client, boss)
    headers = {"X-Telegram-Init-Data": make_init_data(tg)}
    for method, path in (("post", "invite"), ("delete", "invite"), ("delete", "telegram")):
        url = f"/api/users/{other['id']}/{path}"
        kwargs = {"json": {}} if method == "post" else {}
        assert getattr(client, method)(url, headers=headers, **kwargs).status_code == 403
        assert getattr(client, method)(url, **kwargs).status_code == 401


# ---------- вход из приложения (ссылка открывает Mini App) ----------

def signed(tg_id, start_param=""):
    return {"X-Telegram-Init-Data": make_init_data(tg_id, start_param)}


def app_open(client, tg_id, token=""):
    r = client.post("/api/invite/open", headers=signed(tg_id, token))
    assert r.status_code == 200, r.text
    return r.json()


def app_state(client, tg_id, token=""):
    r = client.get("/api/invite/state", headers=signed(tg_id, token))
    assert r.status_code == 200, r.text
    return r.json()["state"]


def test_link_opens_the_app_when_bot_has_main_app(client, boss, monkeypatch):
    monkeypatch.setattr(users_mod, "bot_has_main_app", lambda: True)
    person = add_person(client, boss)
    body = invite(client, boss, person).json()
    assert body["link"].startswith("https://t.me/farm_bot?startapp=")
    assert "de abajo" not in body["message"]  # приложение открывается сразу


# Доска #28: сообщение — приветствие на «ты» на языке приглашённого, с именем и номером
@pytest.mark.parametrize("lang, hello, button", [
    ("ru", "Привет, {name}!\nНажми на ссылку", "кнопку внизу экрана"),
    ("uk", "Привіт, {name}!\nНатисни на посилання", "кнопку внизу екрана"),
    ("es", "¡Hola, {name}!\nToca el enlace", "botón de abajo"),
])
@pytest.mark.parametrize("main_app", [True, False])
def test_invite_message_greets_in_persons_language(client, boss, monkeypatch,
                                                   lang, hello, button, main_app):
    monkeypatch.setattr(users_mod, "bot_has_main_app", lambda: main_app)
    person = add_person(client, boss, lang=lang)
    message = invite(client, boss, person).json()["message"]
    assert message.startswith(hello.format(name=person["name"]))
    assert person["phone"] in message
    assert (button in message) is not main_app  # кнопка — только при входе через чат бота
    assert "http" not in message  # ссылку добавляет приложение


def test_app_open_then_share_links(client, boss):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg = new_tg()
    assert app_open(client, tg, token) == {  # язык — из карточки, не из Telegram
        "state": "waiting", "lang": "es",
        "bot_link": f"https://t.me/farm_bot?start={token}"}
    assert db_user(person["id"]).tg_id is None  # открытие ещё не пускает
    assert app_state(client, tg, token) == "waiting"
    tg_contact(client, tg, person["phone"])  # requestContact шлёт контакт боту
    assert app_state(client, tg, token) == "joined"
    assert db_user(person["id"]).tg_id == tg
    assert app_open(client, tg, token)["state"] == "joined"


def test_app_forwarded_link_wrong_number(client, boss):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg = new_tg()
    app_open(client, tg, token)
    tg_contact(client, tg, new_phone())
    assert app_state(client, tg, token) == "wrong_phone"
    assert db_user(person["id"]).tg_id is None
    assert db_invite(token).used_at is None
    # новая попытка начинается чистой; открытие без кода помнит ссылку
    assert app_open(client, tg)["state"] == "waiting"
    assert app_state(client, tg) == "waiting"


def test_app_someone_elses_contact_does_not_link(client, boss):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg = new_tg()
    app_open(client, tg, token)
    tg_contact(client, tg, person["phone"], owner_id=new_tg())
    assert app_state(client, tg, token) == "waiting"
    assert db_user(person["id"]).tg_id is None


def test_app_dead_link_and_no_link(client, boss):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    expire(token)
    tg = new_tg()
    assert app_open(client, tg, token) == {"state": "dead", "lang": None, "bot_link": None}
    assert app_open(client, tg, "net-takogo-koda")["state"] == "dead"
    assert app_open(client, tg) == {"state": "none", "lang": None, "bot_link": None}


def test_app_invite_needs_telegram_signature(client, boss):
    token = token_of(invite(client, boss, add_person(client, boss)))
    forged = make_init_data(new_tg()) + "&start_param=" + token
    for headers in ({"X-Telegram-Init-Data": forged}, {}):
        assert client.post("/api/invite/open", headers=headers).status_code in (401, 422)
        assert client.get("/api/invite/state", headers=headers).status_code in (401, 422)


# ---------- бот ----------

def test_start_alone_does_not_link(client, boss, fake_telegram):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg = new_tg()
    tg_start(client, tg, token)
    reply = to(fake_telegram, tg)[-1]
    assert asks_for_contact(reply)
    assert "Compartir" in reply[1]  # язык человека, не клиента Telegram
    assert person["name"] not in reply[1]  # до проверки номера имя не раскрываем
    assert db_user(person["id"]).tg_id is None
    assert db_invite(token).used_at is None


def test_right_number_links_once(client, boss, fake_telegram):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg = new_tg()
    tg_start(client, tg, token)
    fake_telegram.sent.clear()
    # тот же номер, записанный по-другому
    tg_contact(client, tg, person["phone"].replace(" ", "").lstrip("+"),
               first_name="Juan", username="juan_es")
    reply = to(fake_telegram, tg)[-1]
    assert person["name"] in reply[1]
    assert reply[2]["inline_keyboard"][0][0]["web_app"] == {"url": APP_URL}
    told = to(fake_telegram, BOSS_TG)
    assert len(told) == 1 and person["name"] in told[0][1] and "@juan_es" in told[0][1]
    assert db_user(person["id"]).tg_id == tg
    row = db_invite(token)
    assert row.used_at is not None and row.used_tg_id == tg
    assert state_of(client, boss, person) == "joined"
    with SessionLocal() as db:
        assert db.get(InviteOpening, tg) is None
        audit = db.query(AuditLog).filter(AuditLog.entity == "users",
                                          AuditLog.entity_id == person["id"],
                                          AuditLog.field == "tg_id").one()
        assert (audit.new_value, audit.reason) == (str(tg), "invite")

    # использованная ссылка: чужой Telegram ничего не получает
    stranger = new_tg()
    tg_start(client, stranger, token)
    assert "уже не работает" in to(fake_telegram, stranger)[-1][1]
    assert db_user(person["id"]).tg_id == tg
    # сам вошедший открывает ссылку ещё раз — «вы уже в системе»
    tg_start(client, tg, token)
    assert person["name"] in to(fake_telegram, tg)[-1][1]


def test_forwarded_link_wrong_number(client, boss, fake_telegram):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    stranger, stranger_phone = new_tg(), new_phone()
    tg_start(client, stranger, token)
    fake_telegram.sent.clear()
    tg_contact(client, stranger, stranger_phone, first_name="Чужой")
    assert "para otro número" in to(fake_telegram, stranger)[-1][1]
    told = to(fake_telegram, BOSS_TG)
    assert len(told) == 1
    assert person["name"] in told[0][1] and stranger_phone in told[0][1]
    assert db_user(person["id"]).tg_id is None
    assert db_invite(token).used_at is None  # хозяину ссылка ещё нужна
    with SessionLocal() as db:
        assert db.query(AccessRequest).filter(AccessRequest.tg_id == stranger).count() == 0
        assert db.query(User).filter(User.tg_id == stranger).count() == 0

    # повторное нажатие не заваливает руководителя сообщениями
    fake_telegram.sent.clear()
    tg_contact(client, stranger, stranger_phone)
    assert to(fake_telegram, BOSS_TG) == []

    # хозяин номера после чужого всё равно входит
    owner = new_tg()
    tg_start(client, owner, token)
    tg_contact(client, owner, person["phone"])
    assert db_user(person["id"]).tg_id == owner


def test_manager_fixes_typo_then_same_link_works(client, boss, fake_telegram):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg, real_phone = new_tg(), new_phone()
    tg_start(client, tg, token)
    tg_contact(client, tg, real_phone)
    assert db_user(person["id"]).tg_id is None
    client.patch(f"/api/users/{person['id']}", json={"phone": real_phone},
                 headers=init_for(boss))
    tg_start(client, tg, token)
    tg_contact(client, tg, real_phone)
    assert db_user(person["id"]).tg_id == tg


def test_someone_elses_contact_card_is_refused(client, boss):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg = new_tg()
    tg_start(client, tg, token)
    # пересылает чужую визитку с нужным номером: contact.user_id не его
    tg_contact(client, tg, person["phone"], owner_id=tg + 1)
    assert db_user(person["id"]).tg_id is None


@pytest.mark.parametrize("kill", ["expired", "revoked", "made_up", "inactive"])
def test_dead_link(client, boss, fake_telegram, kill):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    if kill == "expired":
        expire(token)
    elif kill == "revoked":
        client.delete(f"/api/users/{person['id']}/invite", headers=init_for(boss))
    elif kill == "inactive":
        client.delete(f"/api/users/{person['id']}", headers=init_for(boss))
    else:
        token = "made-up-code"
    tg = new_tg()
    tg_start(client, tg, token)
    reply = to(fake_telegram, tg)[-1]
    assert "уже не работает" in reply[1] and asks_for_contact(reply)
    assert db_user(person["id"]).tg_id is None
    with SessionLocal() as db:
        assert db.get(InviteOpening, tg) is None


def test_link_expires_between_start_and_number(client, boss, fake_telegram):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg, other_phone = new_tg(), new_phone()
    tg_start(client, tg, token)
    expire(token)
    tg_contact(client, tg, other_phone)  # не тот номер и ссылка умерла
    assert db_user(person["id"]).tg_id is None
    # обычный путь незнакомца: заявка руководителю
    with SessionLocal() as db:
        assert db.query(AccessRequest).filter(AccessRequest.tg_id == tg).count() == 1


def test_linked_person_opens_other_invite(client, boss, fake_telegram):
    mine, theirs = add_person(client, boss), add_person(client, boss)
    tg = new_tg()
    tg_contact(client, tg, mine["phone"])
    token = token_of(invite(client, boss, theirs))
    tg_start(client, tg, token)
    assert "otra persona" in to(fake_telegram, tg)[-1][1]
    tg_contact(client, tg, theirs["phone"])  # и номер не привяжет второго
    assert db_user(theirs["id"]).tg_id is None
    assert db_user(mine["id"]).tg_id == tg
    assert db_invite(token).used_at is None


def test_deactivated_account_cannot_take_new_record(client, boss, fake_telegram):
    old = add_person(client, boss)
    tg = new_tg()
    tg_contact(client, tg, old["phone"])
    client.delete(f"/api/users/{old['id']}", headers=init_for(boss))
    new = add_person(client, boss)
    tg_start(client, tg, token_of(invite(client, boss, new)))
    tg_contact(client, tg, new["phone"])  # раньше здесь был бы 500 (unique tg_id)
    assert to(fake_telegram, tg)[-1][1] == t("es", "webapp_deactivated")
    assert db_user(new["id"]).tg_id is None


def test_phone_login_without_link_still_works_and_burns_invite(client, boss, fake_telegram):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    fake_telegram.sent.clear()
    tg = new_tg()
    tg_contact(client, tg, person["phone"])
    assert db_user(person["id"]).tg_id == tg
    assert db_invite(token).used_at is not None
    assert to(fake_telegram, BOSS_TG) == []  # «вошёл по приглашению» — только по ссылке


def test_single_use_under_race(client, boss):
    """Ссылку уже погасил параллельный запрос — второй не привязывает."""
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    invite_id = db_invite(token).id
    with SessionLocal() as db:
        assert invites.link_telegram(db, user_id=person["id"], tg_id=new_tg(),
                                     invite_id=invite_id)
    with SessionLocal() as db:
        assert not invites.link_telegram(db, user_id=person["id"], tg_id=new_tg(),
                                         invite_id=invite_id)


# ---------- номер с кодом страны ----------

@pytest.mark.parametrize("written, telegram, same", [
    ("+34 671 234 567", "34671234567", True),
    ("0034 671 234 567", "+34671234567", True),
    ("671 234 567", "34671234567", True),      # без кода страны
    ("067 123 45 67", "380671234567", True),
    ("+38 (067) 123-45-67", "380671234567", True),
    ("+34 671 234 567", "380671234567", False),  # те же 9 цифр, другая страна
    ("+34 671 234 567", "34671234568", False),
    ("", "34671234567", False),
    ("+380 067 123 45 67", "380671234567", True),   # лишний домашний 0
    ("00380 067 123 45 67", "380671234567", True),
    ("(+34) 671 234 567", "34671234567", True),
    ("(+34) 671 234 567", "380671234567", False),
    ("Tel. +34 671 234 567", "380671234567", False),
    ("\u202a+34 671 234 567\u202c", "380671234567", False),
    ("+067 123 45 67", "380671234567", True),        # «+» без кода страны
    ("+612 345 678", "34612345678", True),
    ("34 671 234 567", "380671234567", False),       # код страны без «+»
    ("380 67 123 45 67", "34671234567", False),
    ("380 067 123 45 67", "380671234567", True),
    ("34 671 234 567", "34671234567", True),
])
def test_phones_match(written, telegram, same):
    assert invites.phones_match(written, telegram) is same


@pytest.mark.parametrize("written, full", [
    ("+380 (0)67 123 45 67", "380671234567"),
    ("(+34) 671 234 567", "34671234567"),
    ("0034 671 234 567", "34671234567"),
    ("671 234 567", ""),
    ("+067 123 45 67", ""),
])
def test_international_digits(written, full):
    assert invites.international_digits(written) == full


def test_same_digits_other_country_gets_nothing(client, boss):
    person = add_person(client, boss, phone="+34 671 999 001")
    token = token_of(invite(client, boss, person))
    tg = new_tg()
    tg_start(client, tg, token)
    tg_contact(client, tg, "380671999001")
    assert db_user(person["id"]).tg_id is None


def test_manager_told_again_after_phone_correction(client, boss, fake_telegram):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    tg = new_tg()
    tg_start(client, tg, token)
    tg_contact(client, tg, new_phone())
    client.patch(f"/api/users/{person['id']}", json={"phone": new_phone()},
                 headers=init_for(boss))
    fake_telegram.sent.clear()
    tg_start(client, tg, token)
    tg_contact(client, tg, new_phone())  # исправили, но снова не тот
    assert len(to(fake_telegram, BOSS_TG)) == 1


@pytest.mark.parametrize("second, linked", [("+380 67 555 00 11", 1), ("067 555 00 12", None)])
def test_phone_login_picks_only_a_sure_match(client, boss, second, linked):
    digits = "675550011" if linked is not None else "675550012"
    people = [add_person(client, boss, phone=f"{digits[:2]} {digits[2:]}"),
              add_person(client, boss, phone=second)]
    tg = new_tg()
    tg_contact(client, tg, "380" + digits)
    got = [i for i, p in enumerate(people) if db_user(p["id"]).tg_id == tg]
    assert got == ([] if linked is None else [linked])


def test_forwarded_contact_is_refused(client, boss, fake_telegram):
    person = add_person(client, boss)
    tg = new_tg()
    r = client.post("/bot/webhook", headers=H, json={"message": {
        "chat": {"id": tg}, "from": {"id": tg, "language_code": "ru"},
        "forward_date": 1700000000,
        "contact": {"user_id": tg, "phone_number": person["phone"]}}})
    assert r.status_code == 200
    assert asks_for_contact(to(fake_telegram, tg)[-1])
    assert db_user(person["id"]).tg_id is None


# ---------- заявки и приглашения вместе ----------

def requests_of(tg_id):
    with SessionLocal() as db:
        return db.query(AccessRequest).filter(AccessRequest.tg_id == tg_id).all()


def press(client, action, req_id):
    r = client.post("/bot/webhook", headers=H, json={"callback_query": {
        "id": "x", "from": {"id": BOSS_TG}, "data": f"acc:{action}:{req_id}"}})
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("action", ["approve", "reject"])
def test_old_request_is_closed_after_joining(client, boss, fake_telegram, action):
    tg, phone = new_tg(), new_phone()
    tg_contact(client, tg, phone)  # пришёл раньше, чем его добавили
    req_id = requests_of(tg)[0].id
    person = add_person(client, boss, phone=phone)
    tg_start(client, tg, token_of(invite(client, boss, person)))
    tg_contact(client, tg, phone)
    assert requests_of(tg)[0].status.value == "approved"
    fake_telegram.sent.clear()
    press(client, action, req_id)  # старая кнопка: ни 500, ни второго человека
    assert to(fake_telegram, tg) == []
    with SessionLocal() as db:
        assert db.query(User).filter(User.tg_id == tg).one().id == person["id"]


def test_request_again_after_disconnect(client, boss):
    tg, phone = new_tg(), new_phone()
    tg_contact(client, tg, phone)
    press(client, "approve", requests_of(tg)[0].id)
    with SessionLocal() as db:
        user_id = db.query(User).filter(User.tg_id == tg).one().id
    client.patch(f"/api/users/{user_id}", json={"phone": new_phone()}, headers=init_for(boss))
    client.delete(f"/api/users/{user_id}/telegram", headers=init_for(boss))
    tg_contact(client, tg, phone)  # раньше здесь был бы 500
    rows = requests_of(tg)
    assert len(rows) == 1 and rows[0].status.value == "pending"


def test_rejected_person_can_ask_again(client, boss, fake_telegram):
    tg, phone = new_tg(), new_phone()
    tg_contact(client, tg, phone)
    press(client, "reject", requests_of(tg)[0].id)
    fake_telegram.sent.clear()
    tg_contact(client, tg, phone)
    assert "Заявка отправлена" in to(fake_telegram, tg)[-1][1]
    assert len(to(fake_telegram, BOSS_TG)) == 1
    [row] = requests_of(tg)
    assert row.status.value == "pending" and row.decided_at is None


@pytest.mark.parametrize("how", ["delete", "patch"])
def test_deactivation_revokes_link(client, boss, how):
    person = add_person(client, boss)
    token = token_of(invite(client, boss, person))
    url = f"/api/users/{person['id']}"
    if how == "delete":
        client.delete(url, headers=init_for(boss))
    else:
        client.patch(url, json={"is_active": False}, headers=init_for(boss))
    client.patch(url, json={"is_active": True}, headers=init_for(boss))
    assert db_invite(token).revoked_at is not None
    assert state_of(client, boss, person) == "none"


# ---------- отключить Telegram ----------

def test_disconnect_telegram(client, boss):
    person = add_person(client, boss)
    tg = new_tg()
    tg_contact(client, tg, person["phone"])
    r = client.delete(f"/api/users/{person['id']}/telegram", headers=init_for(boss))
    assert r.status_code == 200
    assert r.json()["tg_id"] is None and r.json()["invite_state"] == "none"
    me = client.get("/api/users/me", headers={"X-Telegram-Init-Data": make_init_data(tg)})
    assert me.status_code == 401
    with SessionLocal() as db:
        row = db.query(AuditLog).filter(AuditLog.entity_id == person["id"],
                                        AuditLog.field == "tg_id",
                                        AuditLog.old_value == str(tg)).one()
        assert row.new_value is None
    assert invite(client, boss, person).status_code == 200  # можно пригласить заново


def test_cannot_disconnect_self(client, boss):
    r = client.delete(f"/api/users/{boss['id']}/telegram", headers=init_for(boss))
    assert r.status_code == 400
    assert db_user(boss["id"]).tg_id == BOSS_TG
