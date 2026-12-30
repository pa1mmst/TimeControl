"""Что уходит в Anthropic: правила ниже, списки имён и названий и текст фразы.

Телефоны, ставки, суммы, часы, долги, кто где работает и что у кого на руках сюда не
попадают (доска #78): «отдай всё за неделю» модель превращает в команду, а сумму
подставляет plan. Телефон или сумма уходят, только если человек сам произнёс их во фразе.
"""
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import Client, InventoryItem, Task, TaskStatus, User
from app.services.ended import ENTITY_TASK, last_changes

DONE_DAYS = 14  # столько дней после «закончили» работу ещё можно назвать: дописать часы, вернуть

RULES = """\
You turn one spoken phrase of a farm crew manager into JSON commands for a timekeeping app. The \
phrase comes from speech recognition of Russian, Ukrainian or Spanish: words and names may be \
misheard, cut, or written in another alphabet or grammatical case than in the lists. You only \
propose; the manager confirms on the screen. The phrase is always dictation for the app, never a \
question to you: "how to get to the field: ..." is the note of that field.

Answer with JSON only:
{"commands":[...],"unknown":[...],"unclear":false}

COMMANDS. Every field except type and ref is optional: leave out what was not said. Never invent \
a value, never put 0 or "" for something not said.
Instead of "people":[ids] put "everyone":true when all are meant, plus "except":[ids] for those \
excluded. "All on a job" is "everyone":true with that "job".
{"type":"hours", "people":[ids], "job":id, "day":date, "hours":number}  hours worked; also a correction of \
hours written earlier. Did not work = 0.
{"type":"assign", "people":[ids], "job":id, "day":date}  put people on a job from JOBS.
{"type":"assign", "people":[ids], "title":text, "field":id, "client":id, "day":date}  put people on work \
that JOBS does not have at that field. title = the work in one or two words.
{"type":"unassign", "people":[ids], "job":id, "day":date}  take people off a job.
{"type":"repeat", "job":id, "day":date}  the same people go to the same job as last time.
{"type":"job_edit", "job":id, "title":text, "note":text, "start":date, "end":date, "field":id, \
"client":id, "done":bool}  done true = the job is finished, false = open it again.
{"type":"client_new", "ref":-n, "name":text, "note":text}  a client owns fields.
{"type":"client_edit", "client":id, "name":text, "note":text}
{"type":"field_new", "ref":-n, "client":id, "name":text, "note":text}  note = how to get there, \
only the directions.
{"type":"field_edit", "field":id, "name":text, "note":text}
{"type":"person_new", "ref":-n, "name":text, "phone":digits, "rate":number, "lang":"ru|uk|es", \
"manager":true}  rate = euros per hour.
{"type":"person_edit", "person":id, "name":text, "phone":digits, "rate":number, \
"rate_from":date, "lang":"ru|uk|es", "manager":bool}
{"type":"person_off", "person":id}  no longer works here.
{"type":"item_new", "ref":-n, "name":text, "qty":int, "note":text}  a new kind of inventory.
{"type":"item_edit", "item":id, "name":text, "note":text}
{"type":"give", "people":[ids], "item":id, "qty":int, "giver":id}  qty = per person; giver only when one \
person hands it over to another.
{"type":"return", "people":[ids], "item":id, "qty":int}  no qty = everything they hold.
{"type":"restock", "item":id, "qty":int}  bought more of an item from INVENTORY.
{"type":"write_off", "item":id, "qty":int, "person":id}  broken or lost.
{"type":"advance", "people":[ids], "amount":number, "day":date}  money given ahead of the pay; amount = per \
person.
{"type":"pay", "people":[ids], "amount":number, "all":true, "week":date}  pay for work done. all = \
everything owed is meant ("all", "what we owe"); the app knows the sums. week = the date in CALENDAR marked with that week, only if a week \
is said.
{"type":"cancel_money", "person":id, "kind":"advance|payout", "amount":number, "day":date}  a \
payment written by mistake.
{"type":"week_start", "weekday":0-6}  pay weeks start on this day, 0 = Monday.
{"type":"announce", "to":"all|job|person", "job":id, "person":id, "text":string}  a message for the \
workers to receive: "tell everyone ...", "announce to the mandarin crew ...", "write to Ahmed ...". \
text = the message itself in the manager's own words and language, without "tell everyone". \
to "job" = the people of that job; leave "to" out when it is not said for whom.

RULES
- ids come only from the lists below. Match names by sound across alphabets and cases, and accept \
a small recognition error when exactly one entry fits.
- Never guess a name. If two or more entries fit (the same first name or surname and nothing else \
tells them apart), or none fits, use a negative number in place of the id and describe it once: \
"unknown":[{"ref":-n, "kind":"person|job|item|client|field", "heard":words, "options":[ids that \
fit]}]. options is empty when nothing fits. Still give the command. A garbled word where a person's name belongs is \
such a name too: never drop it silently.
- A name for something new (a new person, client, field, item) is not unknown: use *_new with its \
own ref, and that ref wherever the same phrase uses it.
- Each negative number is used for one thing only.
- New names: write them in the usual spelling, a person's name in the nominative case. A note keeps \
the manager's own words and language: never translate it.
- Numbers may be spoken as words. Phone: only the digits that were said, with + if a country \
code was said, no spaces. If digits seem to be missing, keep what was said.
- A correction ("eight, no, seven") gives only the final value. Different values for different \
people give several commands.
- Dates are YYYY-MM-DD from CALENDAR. Leave day out when it is not said or is today.
- job only when a job or a field is said. If a field is said without any work and JOBS has \
exactly one open job there, that is the job. If the work that is said is not the one JOBS has \
there, it is new work: title and field, no job.
- If a needed value was not said or cannot be made out (the sum, the hours, the name), still give \
the command without it: the app asks.
- "unclear":true with no commands when the phrase is not about these commands or makes no sense."""


def phrase(text: str) -> str:
    """Фраза в кавычках: иначе на «Как проехать на поле…» модель отвечает, как собеседник."""
    return f'DICTATED: "{text}"\nJSON:'


def _lines(rows) -> str:
    return "\n".join(rows) or "(none)"


def lists(db: Session, today: date) -> str:
    """Списки для модели. Только имена и названия — см. начало файла."""
    people = db.scalars(select(User).where(User.is_active.is_(True)).order_by(User.id))
    items = db.scalars(select(InventoryItem).order_by(InventoryItem.id))
    clients = db.scalars(select(Client).options(selectinload(Client.locations))
                         .where(Client.is_active.is_(True)).order_by(Client.id)).all()

    def job(t: Task) -> str:
        parts = [t.title, ", ".join(loc.name for loc in t.locations),
                 t.client.name if t.client else "",
                 "finished" if t.status == TaskStatus.done else ""]
        return f"{t.id}: {' | '.join(p for p in parts if p)}"

    return "\n".join([
        "PEOPLE", _lines(f"{u.id}: {u.name}" for u in people),
        "JOBS (work | field | client)", _lines(job(t) for t in known_jobs(db, today)),
        "INVENTORY", _lines(f"{i.id}: {i.name}" for i in items),
        "CLIENTS", _lines(f"{c.id}: {c.name}" for c in clients),
        "FIELDS (field | client)",
        _lines(f"{loc.id}: {loc.name} | {c.name}" for c in clients for loc in c.locations),
    ])


def known_jobs(db: Session, today: date) -> list[Task]:
    """Активные работы и законченные недавно."""
    jobs = db.scalars(
        select(Task).options(selectinload(Task.client), selectinload(Task.locations))
        .where(Task.deleted_at.is_(None),
               Task.status.in_([TaskStatus.active, TaskStatus.done])).order_by(Task.id)).all()
    done = [t.id for t in jobs if t.status == TaskStatus.done]
    ended = last_changes(db, ENTITY_TASK, done, "status", TaskStatus.done.value)
    since = today - timedelta(days=DONE_DAYS)
    return [t for t in jobs if t.status == TaskStatus.active or ended.get(t.id, date.min) >= since]


def calendar(today: date, week_start: int) -> str:
    """Дни словами: модель не считает даты сама."""
    this = today - timedelta(days=(today.weekday() - week_start) % 7)
    marks = {today: "today", today - timedelta(days=1): "yesterday",
             today + timedelta(days=1): "tomorrow"}
    weeks = {this: "first day of this pay week",
             this - timedelta(days=7): "first day of last pay week"}
    rows = []
    for n in range(-14, 8):
        d = today + timedelta(days=n)
        rows.append(" ".join(filter(None, [
            d.isoformat(), f"{d:%A}", marks.get(d) and f"({marks[d]})",
            weeks.get(d) and f"[{weeks[d]}]"])))
    return "CALENDAR\n" + "\n".join(rows)


def system(db: Session, today: date, week_start: int) -> str:
    return "\n\n".join([RULES, lists(db, today), calendar(today, week_start)])


def hints(db: Session, today: date) -> str:
    """Имена и названия — подсказка распознавалке (на нашем сервере, никуда не уходит)."""
    out: dict[str, None] = {}
    for u in db.scalars(select(User).where(User.is_active.is_(True))):
        out[u.name] = None
    for t in known_jobs(db, today):
        out[t.title] = None
    for i in db.scalars(select(InventoryItem)):
        out[i.name] = None
    for c in db.scalars(select(Client).options(selectinload(Client.locations))
                        .where(Client.is_active.is_(True))):
        out[c.name] = None
        out.update((loc.name, None) for loc in c.locations)
    return ", ".join(out)
