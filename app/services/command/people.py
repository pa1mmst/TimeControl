"""Голосом: люди, заказчики, поля (доска #78)."""
from decimal import Decimal

from sqlalchemy import select

from app.limits import MAX_RATE, check_rate_date
from app.models import User, WorkEntry
from app.services import client_report, fields, invites, rates
from app.services.command import draft as d
from app.services.command.plan import Planner, Step, Thing, handles, same_text
from app.services.inventory import held_by
from app.services.invites import PHONE_DIGITS, international_digits, phone_digits
from app.services.payroll import owed_by_user
from app.services.returning import left_with_phone

PHONE_WORDS = ("телефон", "номер", "teléfon", "telefon", "númer", "numer")
LANGS = {"ru": "Русский", "uk": "Українська", "es": "Español"}


def _same_name(p: Planner, s: Step, kind: str, name: str, but: int | str | None = None) -> None:
    if any(same_text(x.name, name) and x.ref != but for x in p.all(kind).values()):
        s.notes.append(p.t(f"cmd_note_same_{kind}", name=name))


# ---------- заказчики и поля ----------

@handles("client_new")
def client_new(p: Planner, c: d.ClientNew, i: int) -> None:
    ref = f"$c{i}"
    name = p.text(i, "name", c.name, p.t("cmd_q_name_client"))
    # «У Педро новое поле»: модель иногда заводит и самого Педро, хотя он в списке.
    if old := next((x for x in p.all("client").values() if same_text(x.name, name)), None):
        p.add("client", c.ref, old)
        raise p.stop("cmd_note_same_client", name=name)
    p.add("client", c.ref, Thing(ref, name))
    s = p.step(i)
    s.row(name, note=c.note or "", big=True)
    s.call("POST", "/api/clients", {"name": name, "notes": c.note, "request_id": p.sent(i)},
           save=ref)


@handles("client_edit")
def client_edit(p: Planner, c: d.ClientEdit, i: int) -> None:
    who = p.one("client", c.client, i)
    s = p.step(i, who.name)
    body = {}
    if c.name:
        s.row(p.t("cmd_name"), c.name, was=who.name)
        _same_name(p, s, "client", c.name, who.ref)
        body["name"] = c.name
    if c.note:
        s.row(p.t("cmd_note"), c.note, was="" if who.new else who.row.notes or "")
        body["notes"] = c.note
    elif c.clear and not who.new and who.row.notes:
        s.row(p.t("cmd_note"), p.t("cmd_none"), was=who.row.notes)
        body["notes"] = None
    if not body:
        raise p.stop("cmd_no_change")
    s.call("PATCH", f"/api/clients/{who.ref}", body)


@handles("field_new")
def field_new(p: Planner, c: d.FieldNew, i: int) -> None:
    ref = f"$c{i}"
    clients = p.all("client")
    if c.client is None and len(clients) == 1 and not any(
            kind == "client" for kind, _ in p.made.values()):
        owner = next(iter(clients.values()))
    elif c.client is None and len(
            new := [x for kind, x in p.made.values() if kind == "client"]) == 1:
        owner = new[0]
    else:
        owner = p.one("client", c.client, i)
    name = p.text(i, "name", c.name, p.t("cmd_q_name_field"))
    p.add("field", c.ref, Thing(ref, name, owner.name, owner=owner))
    s = p.step(i, owner.name)
    s.row(name, note=c.note or "", big=True)
    if any(same_text(f.name, name) and f.owner.ref == owner.ref
           for f in p.all("field").values()):
        s.notes.append(p.t("cmd_note_same_field", name=name))
    s.call("POST", f"/api/clients/{owner.ref}/locations",
           {"name": name, "note": c.note, "request_id": p.sent(i)}, save=ref)


@handles("field_edit")
def field_edit(p: Planner, c: d.FieldEdit, i: int) -> None:
    field = p.one("field", c.field, i)
    s = p.step(i, f"{field.name}, {field.sub}")
    body = {}
    if c.name:
        s.row(p.t("cmd_name"), c.name, was=field.name)
        body["name"] = c.name
    if c.note:
        if field.new:
            raise p.stop("cmd_no_change")
        s.row(p.t("cmd_way"), c.note, was=field.row.note or "")
        body["note"] = c.note
    if c.address:
        s.row(p.t("cmd_address"), c.address, was="" if field.new else field.row.address or "")
        body["address"] = c.address
    for key, label in (("note", "cmd_way"), ("address", "cmd_address")):
        was = None if field.new else getattr(field.row, key)
        if key in c.clear and key not in body and was:
            s.row(p.t(label), p.t("cmd_none"), was=was)
            body[key] = None
    if not body:
        raise p.stop("cmd_no_change")
    s.call("PATCH", f"/api/clients/{field.owner.ref}/locations/{field.ref}", body)


@handles("field_delete")
def field_delete(p: Planner, c: d.FieldDelete, i: int) -> None:
    field = p.one("field", c.field, i)
    if field.new:
        raise p.stop("cmd_no_change")
    if not fields.can_delete(p.db, field.ref):
        raise p.stop("err_location_has_hours")
    use = fields.field_use(p.db, field.ref)
    s = p.step(i)
    s.gone = True
    s.row(field.name, note=field.sub, big=True)
    if use["jobs"]:
        s.notes.append(p.t("cmd_note_field_jobs", jobs=", ".join(use["jobs"])))
    if use["people_today"]:
        s.notes.append(p.t("cmd_note_field_people", n=use["people_today"]))
    s.call("DELETE", f"/api/clients/{field.owner.ref}/locations/{field.ref}?seen={use['seen']}")


@handles("voice_delete")
def voice_delete(p: Planner, c: d.VoiceDelete, i: int) -> None:
    field = p.one("field", c.field, i)
    voice = None if field.new else field.row.voice
    if voice is None:
        raise p.stop("cmd_no_voice", name=field.name)
    s = p.step(i)
    s.gone = True
    s.row(field.name, p.t("cmd_seconds", n=voice.seconds), note=field.sub, big=True)
    s.call("DELETE", f"/api/voice/{field.ref}?rev={voice.rev}")


@handles("es_name")
def es_name(p: Planner, c: d.EsName, i: int) -> None:
    kind = next((k for k in ("job", "field", "client") if getattr(c, k) is not None), "job")
    thing = p.one(kind, getattr(c, kind), i)
    if not client_report.needs_name(thing.name):
        raise p.stop("cmd_no_es", name=thing.name)
    es = p.text(i, "es", c.es, p.t("cmd_q_es", name=thing.name))
    s = p.step(i)
    s.row(thing.name, es, big=True)
    s.notes.append(p.t("cmd_note_es"))
    s.call("PUT", "/api/reports/es-names", {"source": thing.name, "es": es[:200]})


# ---------- люди ----------

def _phone(p: Planner, i: int, said: str | None) -> str | None:
    """Номер из фразы; услышали не весь или с лишней цифрой — спросить. Не говорили — None.

    «…шесть семь восемь, девять евро»: распознавалка приклеивает ставку к номеру, и десятая
    цифра без кода страны значит именно это. Поправленный человеком номер берём как в форме.
    """
    if said is None and f"c{i}.phone" not in p.answers:
        return None
    phone = p.answers.get(f"c{i}.phone", said)
    digits = phone_digits(phone if isinstance(phone, str) else "")
    whole = (f"c{i}.phone" in p.answers or len(digits) == PHONE_DIGITS
             or len(digits) == PHONE_DIGITS + 1 and digits.startswith("0")
             or bool(international_digits(phone)))
    if not whole or not PHONE_DIGITS <= len(digits) <= 15:
        raise p.ask(f"c{i}.phone", i, "phone", p.t("cmd_q_phone"), value=digits)
    return ("+" if phone.strip().startswith("+") else "") + digits


def _by_digits(phone: str) -> str:
    """«+34 612 345 678»: по три с конца, чтобы сверить на слух."""
    plus, digits = phone.startswith("+"), phone_digits(phone)
    tail = digits[-PHONE_DIGITS:]
    code = digits[:-PHONE_DIGITS]
    parts = [("+" if plus else "") + code] if code else []
    return " ".join(parts + [tail[k:k + 3] for k in range(0, len(tail), 3)])


def _phone_taken(p: Planner, s: Step, phone: str, but: int | None = None) -> None:
    tail = phone_digits(phone)[-PHONE_DIGITS:]
    same = [x.name for x in p.all("person").values()
            if x.ref != but and phone_digits(x.row.phone)[-PHONE_DIGITS:] == tail]
    if same:
        s.notes.append(p.t("cmd_note_same_phone", name=same[0]))


def _rate(p: Planner, i: int, rate: Decimal | None) -> Decimal | None:
    if rate is None and f"c{i}.rate" not in p.answers:
        return None
    rate = p.number(i, "rate", rate, p.t("cmd_q_rate"), unit="€")
    if rate > MAX_RATE:
        raise p.stop("err_rate_range", max=int(MAX_RATE))
    return rate


def _per_hour(p: Planner, rate: Decimal) -> str:
    return p.t("cmd_per_hour", sum=p.euro(rate))


@handles("person_new")
def person_new(p: Planner, c: d.PersonNew, i: int) -> None:
    ref = f"$c{i}"
    name = p.text(i, "name", c.name, p.t("cmd_q_name_person"))
    phone = _phone(p, i, c.phone)
    # Ставку модель может не расслышать и промолчать: спросить, а не завести по 0 €.
    rate = c.rate if c.manager and not c.rate else p.number(
        i, "rate", c.rate or None, p.t("cmd_q_rate"), unit="€", zero=True)
    if rate and rate > MAX_RATE:
        raise p.stop("err_rate_range", max=int(MAX_RATE))
    if phone and (old := left_with_phone(p.db, phone)):
        raise p.stop("cmd_no_phone_left", name=old[0].name)
    p.add("person", c.ref, Thing(ref, name))
    s = p.step(i)
    s.row(p.t("cmd_name_person"), name, big=True)
    if phone:
        s.row(p.t("cmd_phone"), _by_digits(phone), big=True)
        _phone_taken(p, s, phone)
    else:
        s.notes.append(p.t("cmd_note_no_phone"))
    if rate:
        s.row(p.t("cmd_rate"), _per_hour(p, rate), big=True)
    else:
        s.notes.append(p.t("cmd_note_no_rate_said"))
    lang = c.lang or getattr(p.lang, "value", p.lang)
    s.row(p.t("cmd_lang"), LANGS[lang])
    if c.manager:
        s.notes.append(p.t("cmd_note_manager"))
    _same_name(p, s, "person", name)
    s.call("POST", "/api/users", {
        "name": name, "phone": phone, "hourly_rate": str(rate or 0), "lang": lang,
        "is_manager": bool(c.manager), "request_id": p.sent(i)}, save=ref)


@handles("person_edit")
def person_edit(p: Planner, c: d.PersonEdit, i: int) -> None:
    who = p.one("person", c.person, i)
    if who.new:
        raise p.stop("cmd_no_change")
    user: User = who.row
    s = p.step(i, who.name)
    body: dict = {}
    if c.name:
        s.row(p.t("cmd_name_person"), c.name, was=user.name, big=True)
        _same_name(p, s, "person", c.name, who.ref)
        body["name"] = c.name
    if phone := _phone(p, i, c.phone):
        s.row(p.t("cmd_phone"), _by_digits(phone), was=user.phone or "", big=True)
        _phone_taken(p, s, phone, who.ref)
        body["phone"] = phone
    # «Подними ставку» без числа: команда пришла пустой — спросить ставку.
    nothing = not body and c.lang is None and c.manager is None
    if nothing and c.rate is None:
        if any(w.startswith(PHONE_WORDS) for w in p.heard):
            raise p.ask(f"c{i}.phone", i, "phone", p.t("cmd_q_phone"))
        p.number(i, "rate", None, p.t("cmd_q_rate"), unit="€")
    rate = _rate(p, i, c.rate)
    if rate and c.rate_from:
        check_rate_date(c.rate_from)
    # Та же ставка без даты — не «с сегодняшнего дня»: иначе вчерашние часы ушли бы по прежней.
    if rate and rate == user.hourly_rate and not (
            c.rate_from and rates.changes(p.db, user, rate, c.rate_from)):
        s.row(p.t("cmd_rate"), _per_hour(p, rate), note=p.t("cmd_note_same"), off=True)
    elif rate:
        s.row(p.t("cmd_rate"), _per_hour(p, rate),
              was=_per_hour(p, user.hourly_rate) if user.hourly_rate else "", big=True)
        since = c.rate_from or rates.entered_today_from(p.db, user.id) or p.today
        if not user.hourly_rate or since == rates.RATE_EPOCH:
            s.notes.append(p.t("cmd_note_rate_all"))
            body["shown_on"] = p.today.isoformat()  # после полуночи было бы «с нового дня»
        else:  # день — как на экране: «Да» могут нажать и после полуночи
            s.notes.append(p.t("cmd_note_rate_from", day=p.day_name(since)))
            body["rate_from"] = since.isoformat()
            if rate == user.hourly_rate:
                s.notes.append(p.t("cmd_note_rate_moved"))
        if any(e.rate_snapshot == 0 and e.hours for e in p.db.scalars(
                select(WorkEntry).where(WorkEntry.user_id == user.id))):
            s.notes.append(p.t("cmd_note_zero_hours"))
        body["hourly_rate"] = str(rate)
    if c.lang:
        s.row(p.t("cmd_lang"), LANGS[c.lang])
        body["lang"] = c.lang
    if c.manager is not None:
        if user.id == p.actor.id and not c.manager:
            raise p.stop("err_demote_self")
        s.row(p.t("cmd_manager"), p.t("cmd_yes" if c.manager else "cmd_no"))
        if c.manager:
            s.notes.append(p.t("cmd_note_manager"))
        body["is_manager"] = c.manager
    if body:
        s.call("PATCH", f"/api/users/{who.ref}", body)


@handles("person_off")
def person_off(p: Planner, c: d.PersonOff, i: int) -> None:
    who = p.one("person", c.person, i)
    if who.new:
        raise p.stop("cmd_no_change")
    if who.ref == p.actor.id:
        raise p.stop("err_deactivate_self")
    s = p.step(i)
    s.row(who.name, big=True)
    s.notes.append(p.t("cmd_note_off"))
    owed = owed_by_user(p.db, p.today, [who.ref]).get(who.ref)
    if owed and owed["net"] > 0:
        s.notes.append(p.t("cmd_note_owed", sum=p.euro(owed["net"])))
    if held := held_by(p.db, who.ref):
        s.notes.append(p.t("cmd_note_holds", items=", ".join(
            f"{h['name']} ×{h['qty']}" for h in held)))
    s.call("DELETE", f"/api/users/{who.ref}")


@handles("person_back")
def person_back(p: Planner, c: d.PersonBack, i: int) -> None:
    gone = p.gone
    if c.person is None or not gone:
        who = p.choose(f"c{i}.person", i, "person", p.t("cmd_q_person"), among=gone.values())
    else:
        who = p.one("person", c.person, i, narrow=lambda ids: [x for x in ids if x in gone])
    if who.ref not in gone:
        raise p.stop("cmd_no_works", name=who.name)
    s = p.step(i)
    s.row(who.name, big=True)
    if who.row.is_manager:
        s.notes.append(p.t("cmd_note_manager"))
    s.call("PATCH", f"/api/users/{who.ref}", {"is_active": True})


@handles("invite_cancel")
def invite_cancel(p: Planner, c: d.InviteCancel, i: int) -> None:
    who = p.one("person", c.person, i)
    if who.new or invites.states(p.db, [who.row])[who.ref] not in ("invited", "expired"):
        raise p.stop("cmd_no_invite", name=who.name)
    s = p.step(i)
    s.row(who.name, big=True)
    s.notes.append(p.t("cmd_note_invite_off"))
    s.call("DELETE", f"/api/users/{who.ref}/invite")


@handles("telegram_off")
def telegram_off(p: Planner, c: d.TelegramOff, i: int) -> None:
    who = p.one("person", c.person, i)
    if who.ref == p.actor.id:
        raise p.stop("err_tg_off_self")
    if who.new or who.row.tg_id is None:
        raise p.stop("cmd_no_tg", name=who.name)
    s = p.step(i)
    s.row(who.name, big=True)
    s.notes.append(p.t("cmd_note_tg_off"))
    s.call("DELETE", f"/api/users/{who.ref}/telegram")
