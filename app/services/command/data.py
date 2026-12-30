"""Данные приложения для вопросов руководителя (доска #81): копия в памяти, которую модель читает SQL.

Модель сама пишет SELECT, поэтому настоящей базы она не касается: копия живёт, пока отвечают на
одну фразу, и в ней только перечисленные ниже колонки. Токенов, ссылок приглашений, ключей
отправки, Telegram id и звука в копии нет, прочесть их нельзя никаким запросом. Новая колонка
базы сюда сама не попадает.

Деньги кладут те же функции, что считают экраны (payroll): долг и недели модель не выводит из
часов сама. SUM складывает Decimal и округляет, как приложение: иначе копейка разошлась бы.
"""
import re
import sqlite3
import time
from collections.abc import Iterable
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models import (
    AccessRequest,
    AccessRequestStatus,
    Advance,
    AuditLog,
    Client,
    DayAssignment,
    InventoryItem,
    Lang,
    Location,
    Payout,
    Task,
    User,
    UserRate,
    WorkEntry,
)
from app.services import fields, history, invites, payroll
from app.services.ended import ENTITY_TASK, last_changes, left_days
from app.services.forgotten import without_hours
from app.tz import TZ

MAX_ROWS = 200        # строк в одном ответе модели
MAX_CHARS = 12_000    # и знаков: длинный ответ стоит денег
MAX_CELL = 300
MAX_LENGTH = 100_000  # самое длинное значение внутри запроса
MAX_PATTERN = 100     # и образец LIKE
MAX_LIKE = 2_000      # в стольких первых знаках LIKE ищет
MAX_COLUMNS = 60
MAX_SECONDS = 2.0     # один запрос; дольше — «спроси проще»
MAX_CHANGES = 5_000   # последние записи журнала
CENT = Decimal("0.01")

# Таблица → колонки. Это же описание читает модель (prompt), поэтому пояснения здесь.
TABLES: dict[str, tuple[str, str]] = {
    "people": (
        "id, name, phone, language, is_manager, works_now, added_on, left_on, rate_now, telegram",
        ("everyone, also those who left (works_now=0). rate_now = euros per hour today. "
        "telegram: joined | invited | expired | none")),
    "rates": ("person_id, person, from_day, rate",
              ("hourly rate history; no rows = rate_now has always applied. "
              "1970-01-01 = from the beginning")),
    "clients": ("id, name, note, works_now", "owners of the fields"),
    "fields": ("id, name, client_id, client, way, address, place, crop, on_map, has_voice",
               "way = how to get there"),
    "jobs": (("id, title, note, client_id, client, fields, status, first_day, last_day, finished_on, "
             "created_on"),
             "status: active | done | draft | cancelled. fields = names now. first_day/last_day = plan"),
    "hours": ("person_id, person, day, job_id, job, field, client_id, client, hours, rate, earned",
              ("written hours, one row per person, day and job. 0 hours = did not work. "
              "field = where it was done")),
    "placed": ("person_id, person, day, job_id, job, field, client, hours",
               "who was put on which job each day (past, today, future); hours NULL = not written yet"),
    "missing_hours": ("person_id, person, day, job_id, job",
                      "was put on a job up to today and the hours are still not written"),
    "debts": ("person_id, person, owed",
              ("what the farm owes each person NOW, advances and payments already taken off. "
              "People who left are owed too: never drop them from a total. "
              "Negative = the person was given more than earned")),
    "zero_rate": ("person_id, person, hours, amount",
                  ("only people with hours written at 0 €; not in owed until recalculated. "
                   "amount = what they come to at the person's rate, NULL = no rate")),
    "weeks": (("person_id, person, week_start, week_end, hours, earned, advances, left_to_pay, state, "
              "paid_on"),
              ("pay weeks of each person, only weeks with records. state: due | paid | settled "
              "(closed, not handed over) | none")),
    "given": ("kind, id, person_id, person, amount, day, for_week, comment, cancelled",
              ("money handed over. kind: advance | payout. cancelled=1 = a mistake, does not count: "
              "always filter cancelled=0 unless cancelled ones are asked about")),
    "items": ("id, name, note, in_stock, with_people, total", "inventory; pieces"),
    "holdings": ("item_id, item, person_id, person, qty", "who holds what now"),
    "changes": ("at, who, what, detail",
                ("log of who changed what (at = local time, newest rows first by at); what and detail "
                "are text in the manager's language")),
    "requests": ("name, phone, asked_on", ("strangers who asked for access; the manager answers with the buttons in the bot's "
                  "message in Telegram, not in the app")),
    "days": ("day, weekday, week_start",
             ("calendar from the first record to 14 days ahead; weekday 0 = Monday, "
             "week_start = first day of its pay week")),
}


def describe() -> str:
    return "\n".join(f"{name}({cols}) - {what}" for name, (cols, what) in TABLES.items())


class BadQuery(Exception):
    """Запрос не выполнен; текст — модели, чтобы исправила."""


class _Sum:
    """SUM в Decimal; нужен и оконный (SUM() OVER): встроенный складывает float.

    Отдаёт всегда дробное: целое SQLite делил бы без остатка, и средняя ставка вышла бы без копеек.
    """

    def __init__(self):
        self.total, self.n = Decimal(0), 0

    def step(self, x):
        if x is not None:
            self.total, self.n = self.total + _dec(x), self.n + 1

    def inverse(self, x):
        if x is not None:
            self.total, self.n = self.total - _dec(x), self.n - 1

    def value(self):
        if not self.n:
            return None
        return float(self.total)

    finalize = value


def _dec(x) -> Decimal:
    if isinstance(x, float):  # 7.25 * 13.33 = 96.64250000000001
        return Decimal(repr(round(x, 6)))
    try:
        return Decimal(str(x))
    except ArithmeticError:
        return Decimal(0)


def _put(x: Any) -> Any:
    """Значение для копии. Деньги и часы — дробным числом и когда они целые: 77 / 2 в SQL — это 38."""
    if isinstance(x, Decimal):
        return float(x)
    if isinstance(x, str):  # ссылка на карту записана и в журнале, а в пометках бывает любая
        return _LINK.sub("[link]", x)
    if isinstance(x, datetime):
        return f"{x:%Y-%m-%d %H:%M}"
    if isinstance(x, date):
        return x.isoformat()
    if isinstance(x, bool):
        return int(x)
    return x


_LINK = re.compile(r"\w+://\S+")


def _local(stamp: datetime | None) -> date | None:
    return stamp and stamp.replace(tzinfo=UTC).astimezone(TZ).date()


def _rows(db: Session, today: date) -> Iterable[tuple[str, Iterable[tuple]]]:
    users = db.scalars(select(User).order_by(User.id)).all()
    name = {u.id: u.name for u in users}
    left = left_days(db, [u for u in users if not u.is_active])
    joined = invites.states(db, users)
    yield "people", [(
        u.id, u.name, u.phone, u.lang.value, u.is_manager, u.is_active, _local(u.created_at),
        left.get(u.id), u.hourly_rate, joined.get(u.id) or "none") for u in users]
    yield "rates", [(r.user_id, name.get(r.user_id), r.from_date, r.rate) for r in
                    db.scalars(select(UserRate).order_by(UserRate.user_id, UserRate.from_date))]

    clients = {c.id: c for c in db.scalars(select(Client).order_by(Client.id))}
    yield "clients", [(c.id, c.name, c.notes, c.is_active) for c in clients.values()]
    owner = {i: c.name for i, c in clients.items()}
    places = db.scalars(select(Location).order_by(Location.id)).all()
    yield "fields", [(
        x.id, x.name, x.client_id, owner.get(x.client_id), x.note, x.address, x.place, x.crop,
        x.lat is not None or bool(x.map_url), x.voice is not None) for x in places]

    jobs = db.scalars(select(Task).options(selectinload(Task.locations))
                      .where(Task.deleted_at.is_(None)).order_by(Task.id)).all()
    ended = last_changes(db, ENTITY_TASK, [t.id for t in jobs if t.status.value == "done"],
                         "status", "done")
    yield "jobs", [(
        t.id, t.title, t.description, t.client_id, owner.get(t.client_id),
        ", ".join(x.name for x in t.locations), t.status.value, t.date_start, t.date_end,
        ended.get(t.id), _local(t.created_at)) for t in jobs]

    entries = db.scalars(select(WorkEntry).options(
        joinedload(WorkEntry.task).selectinload(Task.locations))
        .order_by(WorkEntry.work_date, WorkEntry.id)).all()
    field_name, field_owner = fields.field_names(db), fields.field_clients(db)

    def worked(e: WorkEntry) -> tuple:
        whose = fields.client_of(e, field_owner)
        return (e.user_id, name.get(e.user_id), e.work_date, e.task_id, e.task.title,
                fields.place(e, field_name), whose, owner.get(whose), e.hours, e.rate_snapshot,
                e.hours * e.rate_snapshot)

    yield "hours", [worked(e) for e in entries]

    written = {(e.user_id, e.task_id, e.work_date): e.hours for e in entries}
    placed = db.scalars(select(DayAssignment).options(
        joinedload(DayAssignment.task).selectinload(Task.locations))
        .order_by(DayAssignment.work_date, DayAssignment.id)).all()
    yield "placed", [(
        r.user_id, name.get(r.user_id), r.work_date, r.task_id, r.task.title,
        ", ".join(x.name for x in r.task.locations), owner.get(r.task.client_id),
        written.get((r.user_id, r.task_id, r.work_date))) for r in placed]
    yield "missing_hours", [(r.user_id, r.user.name, r.work_date, r.task_id, r.task.title)
                            for r in without_hours(db, date.min, today)]

    ws = payroll.get_week_start(db)
    owed = payroll.owed_by_user(db, today)
    zero = payroll.zero_rate_hours(db)
    yield "debts", [(
        u.id, u.name, owed[u.id]["net"] if u.id in owed else Decimal(0))
        for u in users if u.is_active or u.id in owed]
    yield "zero_rate", [(i, name.get(i), z["hours"], z["amount"]) for i, z in zero.items()]
    yield "weeks", _weeks(payroll.weekly_by_user(db, today, ws), name)

    comments = dict(db.execute(select(Advance.id, Advance.comment)).all())
    given = payroll.given_history(db, None, 1_000_000)["items"]
    yield "given", [(
        g["kind"], g["id"], g["user_id"], g["name"], g["amount"], g["date"], g["week"],
        comments.get(g["id"]) if g["kind"] == "advance" else None, bool(g["cancelled_at"]))
        for g in given]

    items = db.scalars(select(InventoryItem).options(selectinload(InventoryItem.holdings))
                       .order_by(InventoryItem.id)).all()
    held = {x.id: sum(h.qty for h in x.holdings) for x in items}
    yield "items", [(x.id, x.name, x.notes, x.stock, held[x.id], x.stock + held[x.id])
                    for x in items]
    yield "holdings", [(x.id, x.name, h.user_id, name.get(h.user_id), h.qty)
                       for x in items for h in x.holdings]

    yield "requests", [(r.name, r.phone, _local(r.created_at)) for r in db.scalars(
        select(AccessRequest).where(AccessRequest.status == AccessRequestStatus.pending))]

    # Месяц запаса: «кто не работал в прошлом месяце» и тогда, когда записей ещё мало.
    first = min([today - timedelta(days=62), *(e.work_date for e in entries),
                 *(r.work_date for r in placed), *(g["date"] for g in given)])
    span = (today - first).days + 15
    yield "days", [(d, d.weekday(), payroll.week_start_of(d, ws))
                   for d in (first + timedelta(days=n) for n in range(span))]


def _changes(db: Session, lang: Lang) -> Iterable[tuple]:
    """Журнал словами, как в «Кто что менял». Время — отсюда: там оно без года."""
    # Журнал берёт записи по одной; загруженное заранее он найдёт в сессии (пока список жив).
    loaded = [db.scalars(select(m)).all() for m in (WorkEntry, Advance, Payout)]
    at = {i: stamp.replace(tzinfo=UTC).astimezone(TZ) for i, stamp in db.execute(
        select(AuditLog.id, AuditLog.created_at).order_by(AuditLog.id.desc()).limit(MAX_CHANGES))}
    for c in history.changes(db, lang, limit=MAX_CHANGES)["items"]:
        yield at[c["id"]].replace(tzinfo=None), c["who"], c["what"], c["detail"]
    del loaded


def _weeks(data: dict[int, dict], name: dict[int, str]) -> Iterable[tuple]:
    for uid, info in data.items():
        for w in info["weeks"]:
            if not (w["hours"] or w["gross"] or w["advances"] or w["remaining"]):
                continue
            p = payroll.person_week(info, w["start"])
            yield (uid, name.get(uid), w["start"], w["end"], w["hours"], w["gross"], w["advances"],
                   p["week_pay"], p["state"], w["paid_on"])


# Что запросу можно: читать копию. PRAGMA, ATTACH, запись и временные таблицы — нельзя.
_ALLOWED = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION,
            sqlite3.SQLITE_RECURSIVE}
_FORBIDDEN = {"randomblob", "zeroblob", "load_extension"}  # память и чужой код, данным не нужны


class Snapshot:
    """Копия данных на одну фразу. Собирается один раз, настоящая база после этого не нужна."""

    def __init__(self, db: Session, today: date, lang: Lang):
        # Готовят и спрашивают в одном потоке запроса; чужих соединений у копии нет.
        self.db, self.lang = db, lang
        self.con = con = sqlite3.connect(":memory:")
        for table, rows in _rows(db, today):
            self._fill(table, rows)
        self.logged = False  # журнал читается долго, а нужен редко: по первому вопросу о нём
        con.create_window_function("sum", 1, _Sum)
        # Встроенные lower и LIKE знают только латиницу: «Ахмед» не нашёлся бы по «ахмед».
        con.create_function("lower", 1, lambda s: s.lower() if isinstance(s, str) else s,
                            deterministic=True)
        con.create_function("upper", 1, lambda s: s.upper() if isinstance(s, str) else s,
                            deterministic=True)
        self.until = 0.0
        con.create_function("like", 2, self._like, deterministic=True)
        con.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, MAX_LENGTH)
        con.setlimit(sqlite3.SQLITE_LIMIT_LIKE_PATTERN_LENGTH, MAX_PATTERN)
        con.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 20_000)
        con.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, MAX_COLUMNS)
        con.set_authorizer(self._may)

    def _fill(self, table: str, rows: Iterable[tuple]) -> None:
        cols = TABLES[table][0]
        self.con.execute(f"CREATE TABLE {table} ({cols})")
        self.con.executemany(
            f"INSERT INTO {table} VALUES ({','.join('?' * len(cols.split(',')))})",
            ([_put(x) for x in row] for row in rows))
        self.con.commit()

    def _like(self, pattern, text) -> bool | None:
        # Внутри одного шага SQLite обработчик времени не зовёт, а сравнение текста — наш, небыстрый код.
        if time.monotonic() > self.until:
            raise TimeoutError
        return _like(pattern, text)

    @staticmethod
    def _may(action, _table, name, *_):
        if action == sqlite3.SQLITE_FUNCTION and str(name).lower() in _FORBIDDEN:
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK if action in _ALLOWED else sqlite3.SQLITE_DENY

    def ask(self, sql: str) -> dict:
        """{columns, rows, more}; деньги и часы — до сотых. Ошибка — BadQuery."""
        if not self.logged and "changes" in sql.lower():
            # Срок прошлого запроса давно вышел: с ним SQLite оборвал бы загрузку на полпути.
            self.con.set_progress_handler(None, 0)
            self.con.set_authorizer(None)
            try:
                self._fill("changes", _changes(self.db, self.lang))
            finally:
                self.con.set_authorizer(self._may)
            self.logged = True
        self.until = time.monotonic() + MAX_SECONDS
        self.con.set_progress_handler(lambda: time.monotonic() > self.until, 1_000)
        more, rows, size = False, [], 0
        try:
            cur = self.con.execute(sql.strip().rstrip(";"))
            if cur.description is None:
                raise BadQuery("only SELECT is allowed")
            columns = [c[0] for c in cur.description]
            for row in cur:  # по одной: лишние строки не копим
                row = [_shown(x) for x in row]
                size += sum(len(str(x)) + 3 for x in row)
                if len(rows) == MAX_ROWS or size > MAX_CHARS:
                    more = True
                    break
                rows.append(row)
        except (sqlite3.Error, sqlite3.Warning, ValueError, ArithmeticError) as err:
            slow = time.monotonic() > self.until
            raise BadQuery("too slow, ask for less" if slow else str(err)[:300] or "bad number") from None
        finally:
            cur = None  # недочитанный запрос держал бы таблицы занятыми
        return {"columns": columns, "rows": rows, "more": more}

    def close(self) -> None:
        self.con.close()


def _shown(x: Any) -> Any:
    if isinstance(x, float):
        q = _dec(x).quantize(CENT, ROUND_HALF_UP)
        return int(q) if q == int(q) else float(q)
    if isinstance(x, bytes):
        return None
    if isinstance(x, str) and len(x) > MAX_CELL:
        return x[:MAX_CELL] + "…"
    return x


def _like(pattern, text) -> bool | None:
    if pattern is None or text is None:
        return None
    # Не регулярным выражением: «%а%а%а…» оно перебирало бы минутами, а прервать его нечем.
    text = str(text)[:MAX_LIKE].casefold()
    first, *rest = str(pattern).casefold()[:MAX_PATTERN].split("%")
    if not _fits(first, text):
        return False
    if not rest:
        return len(first) == len(text)
    at, last = len(first), rest.pop()
    for part in rest:
        at = next((k for k in range(at, len(text) - len(part) + 1) if _fits(part, text, k)), -1)
        if at < 0:
            return False
        at += len(part)
    return len(text) - len(last) >= at and _fits(last, text, len(text) - len(last))


def _fits(part: str, text: str, at: int = 0) -> bool:
    """part стоит в text с места at; «_» — любой знак."""
    if "_" not in part:
        return text.startswith(part, at)
    here = text[at:at + len(part)]
    return len(here) == len(part) and all(p in ("_", c) for p, c in zip(part, here, strict=True))
