"""
Сообщения работнику в Telegram (SPEC п.21, доска #49): куда ехать, сколько часов
записано, что отдали. Одним коротким сообщением на языке человека.

Правки не уходят по одной. Кто меняет данные, пишет так:

    pending = Pending(actor.id)
    pending.watch(db, "hours", user_id, work_date)   # ДО изменения
    ... изменение и db.commit() ...
    pending.queue()                                  # после commit

Строка очереди (worker_notices) помнит, что человек знал до первой правки. Когда
правки затихли (QUIET), flush_due() сравнивает это с тем, что в базе сейчас:
стало так же — писать не о чем.

Пометка «как проехать» и причина правки часов уходят на языке человека (доска #82): перевод
заказывается до того, как очередь занята, а текст берётся из кэша. Нет перевода — уходит
оригинал, и руководителю говорят об этом раз в день.

Здесь ничего не поднимает исключений наружу после commit: сбой очереди или
Telegram не мешает записи часов и денег.

Руководителю вечером — итог дня: кто где работал, у кого нет часов и что проверить
(доска #80, вместо напоминания о часах из #61): remind_managers, в том же фоновом потоке.
"""
import html
import json
import logging
import os
import threading
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from app.bot.i18n import fmt_money, t
from app.bot.telegram import deliver, mini_app_url, send_message
from app.db import SessionLocal
from app.errors import AppError
from app.models import (
    Advance,
    DayAssignment,
    Location,
    Payout,
    PayoutStatus,
    SentOriginal,
    Setting,
    Task,
    TaskAssignment,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
    WorkerNotice,
)
from app.services import translate
from app.services.command import model
from app.services.fields import map_link
from app.tz import TZ, today_local

log = logging.getLogger("bot")

# Сколько тишины ждать после последней правки и сколько — не больше — после первой.
QUIET = timedelta(seconds=int(os.getenv("NOTIFY_DELAY", "180")))
LONGEST = max(QUIET, timedelta(minutes=10))
# И после предела ждём чуть-чуть: «Выплачено» по двум расчётам — два запроса подряд.
GRACE = min(QUIET, timedelta(seconds=15))
SEND_EVERY = 20      # как часто смотреть в очередь, секунды
STOP_WAIT = 15       # сколько при остановке ждать начатую отправку (у запроса 10 с)
TEXT_LIMIT = 4000    # у Telegram 4096 на сообщение
# Вечерний итог дня коротко и при 30 людях; с обрезанными названиями он меньше TEXT_LIMIT.
JOBS_SHOWN = 8
NAMES_SHOWN = 7
JOB_CHARS = 100
NAME_CHARS = 60
CENT = Decimal("0.01")


def _evening(value: str | None) -> time:
    """«ЧЧ:ММ» из настройки. Непонятное или пустое — 20:00: из-за этой настройки сервер не падает."""
    try:
        return datetime.strptime(value or "20:00", "%H:%M").time()
    except ValueError:
        log.error("REMIND_AT не «ЧЧ:ММ», итог дня в 20:00")
        return time(20)


# Когда вечером слать руководителю итог дня, время хозяйства.
REMIND_AT = _evening(os.getenv("REMIND_AT"))


def _now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def original_button(lang, row_id: int) -> dict:
    """«Оригинал» под переведённым сообщением (доска #82): app/bot/router._handle_original."""
    return {"text": t(lang, "original_btn"), "callback_data": f"orig:{row_id}"}


def open_app_keyboard(lang, url: str | None) -> dict | None:
    if not url:
        return None
    return {"inline_keyboard": [[{"text": t(lang, "open_app_btn"),
                                  "web_app": {"url": url}}]]}


# ---------- что сейчас в базе (то, что человек должен знать) ----------

def _job(db: Session, task: Task) -> dict:
    """Всё о работе, что попадает в сообщение «куда ехать»."""
    places = db.execute(
        select(Location)
        .join(TaskLocation, TaskLocation.location_id == Location.id)
        .where(TaskLocation.task_id == task.id, TaskLocation.send_to_reporter.is_(True))
        .order_by(Location.id)
    ).scalars().all()
    # Работнику — только название поля, пометка и точка (доска #55): ни заказчика,
    # ни адреса, ни культуры.
    return {
        "task": task.id,
        "title": task.title,
        "places": [[p.name, p.note, map_link(p)] for p in places],
    }


def _state(db: Session, user_id: int, kind: str, ref: str) -> str | None:
    """Строка, по которой видно, изменилось ли что-то для человека. None — сказать нечего."""
    if kind == "place":
        tasks = db.execute(select(Task).join(DayAssignment, DayAssignment.task_id == Task.id).where(
            DayAssignment.user_id == user_id,
            DayAssignment.work_date == date.fromisoformat(ref)).order_by(DayAssignment.id)
        ).scalars().all()
        return json.dumps([_job(db, t) for t in tasks], ensure_ascii=False) if tasks else None
    if kind == "task":
        task = db.get(Task, int(ref))
        assigned = db.execute(select(TaskAssignment.id).where(
            TaskAssignment.task_id == int(ref), TaskAssignment.user_id == user_id)).first()
        if (task is None or not assigned or task.status != TaskStatus.active
                or (task.date_end is not None and task.date_end < today_local())):
            return None
        start = task.date_start.isoformat() if task.date_start else None
        return json.dumps({**_job(db, task), "start": start}, ensure_ascii=False)
    if kind == "hours":
        count, total = db.execute(
            select(func.count(WorkEntry.id), func.sum(WorkEntry.hours)).where(
                WorkEntry.user_id == user_id,
                WorkEntry.work_date == date.fromisoformat(ref))).one()
        return str(Decimal(total).quantize(CENT)) if count else None
    if kind == "advance":
        advance = db.get(Advance, int(ref))
        if advance is None or advance.cancelled_at is not None:
            return None
        return str(Decimal(advance.amount).quantize(CENT))
    payout = db.get(Payout, int(ref))
    if payout is None or payout.cancelled_at is not None or payout.status != PayoutStatus.paid:
        return None  # расчёт закрыт, а денег ещё не давали
    return str(Decimal(payout.net).quantize(CENT))


# ---------- очередь ----------

class Pending:
    """Что изменение может поменять для людей. Тому, кто меняет, о себе не пишем."""

    def __init__(self, actor_id: int):
        self.actor_id = actor_id
        self.items: dict[tuple[int, str, str], list] = {}

    def watch(self, db: Session, kind: str, user_id: int, ref, note: str | None = None) -> None:
        """Вызвать ДО изменения: запоминает, как было."""
        if user_id == self.actor_id:
            return
        key = (user_id, kind, ref.isoformat() if isinstance(ref, date) else str(ref))
        if key not in self.items:
            self.items[key] = [_state(db, *key), note]
        elif note:
            self.items[key][1] = note

    def created(self, kind: str, user_id: int, ref: int) -> None:
        """Только что созданная запись: раньше человек о ней не знал."""
        if user_id != self.actor_id:
            self.items[(user_id, kind, str(ref))] = [None, None]

    def watch_jobs(self, db: Session, task_ids) -> None:
        """ДО правки работы, поля или заказчика: все, кому с сегодняшнего дня туда ехать."""
        for user_id, day in db.execute(
                select(DayAssignment.user_id, DayAssignment.work_date).where(
                    DayAssignment.task_id.in_(task_ids),
                    DayAssignment.work_date >= today_local())).all():
            self.watch(db, "place", user_id, day)

    def queue(self) -> None:
        """Вызвать после commit: изменившееся ставит в очередь."""
        if not self.items:
            return
        try:
            with SessionLocal() as db:
                _queue(db, self.items, _now())
                db.commit()
        except Exception:
            log.exception("сообщения работнику не поставлены в очередь")


def _queue(db: Session, items: dict, now: datetime) -> None:
    users = set()
    for (user_id, kind, ref), (was, note) in items.items():
        if _state(db, user_id, kind, ref) == was:
            continue
        row = insert(WorkerNotice).values(
            user_id=user_id, kind=kind, ref=ref, was=was, note=note,
            first_at=now, due_at=now + QUIET)
        # Уже ждёт: «как было» остаётся от первой правки, причина — от последней
        # (без причины — пусто: прежняя к новым часам не относится).
        db.execute(row.on_conflict_do_update(
            index_elements=["user_id", "kind", "ref"], set_={"note": row.excluded.note}))
        users.add(user_id)
    for user_id in users:  # всё о человеке уходит вместе
        first = db.execute(select(func.min(WorkerNotice.first_at))
                           .where(WorkerNotice.user_id == user_id)).scalar_one()
        db.execute(update(WorkerNotice).where(WorkerNotice.user_id == user_id)
                   .values(due_at=min(now + QUIET, max(first + LONGEST, now + GRACE))))


# ---------- тексты ----------

def _day_jobs(state: str | None) -> list[dict]:
    """Работы человека на день. Одна работа без списка — строка, поставленная в очередь
    до доски #57."""
    jobs = json.loads(state) if state else []
    return jobs if isinstance(jobs, list) else [jobs]


def _worth_going(db: Session, user_id: int, day: date, known: bool, job: dict) -> bool:
    """Звать ли: не на уже закрытую работу и не повторно тому, у кого часы там уже записаны."""
    if db.get(Task, job["task"]).status != TaskStatus.active:
        return False
    return not known or not db.execute(select(WorkEntry.id).where(
        WorkEntry.user_id == user_id, WorkEntry.task_id == job["task"],
        WorkEntry.work_date == day, WorkEntry.hours > 0)).first()


class _Reader:
    """Тексты руководителя на языке получателя (доска #82): только из кэша перевода.
    originals — что было переведено (для кнопки «Оригинал»), missing — перевода не нашлось."""

    def __init__(self, db: Session, lang):
        self.db, self.lang = db, lang
        self.originals: list[str] = []
        self.missing = False

    def __call__(self, text: str, label: str = "") -> str:
        done = translate.lookup(self.db, text, self.lang)
        if done is None:
            self.missing = self.missing or model.available()  # без ключа перевода и не ждём
            return text
        if done != text:
            original = f"{label}:\n{text}" if label else text
            if original not in self.originals:
                self.originals.append(original)
        return done


def _places(read: _Reader, job: dict) -> list[str]:
    lang = read.lang
    lines = []
    for name, note, link in job["places"]:
        details = "\n" + html.escape(read(note, name), quote=False) if note else ""
        if link:  # словами: в ссылке поиска может быть адрес, которого работник не видит
            details += f'\n<a href="{html.escape(link)}">{t(lang, "notif_map")}</a>'
        lines.append(t(lang, "notif_location", name=name) + details)
    return lines


def _job_text(read: _Reader, key: str, job: dict, **params) -> str:
    return "\n".join([t(read.lang, key, job=job["title"], **params), *_places(read, job)])


def _place_blocks(db: Session, user: User, read: _Reader, day: date, was: list[dict],
                  now: list[dict]) -> tuple[list[str], set[int]]:
    """Куда ехать в этот день: все его поля сразу (доска #57), и куда уже не нужно: новое
    поле прибавляется к прежним, поэтому о снятом говорим отдельно. Рядом — работы, о
    которых сказали."""
    old = {job["task"]: job for job in was}
    going = [job for job in now if _worth_going(db, user.id, day, job["task"] in old, job)]
    if all(old.get(job["task"]) == job for job in going):
        going = []  # об этих полях уже сказано
    blocks = [_job_text(read, "notif_place", job, date=day) for job in going]
    left = {job["title"] for job in now}
    for job in was:
        if any(job["task"] == other["task"] for other in now):
            continue
        # Такая же работа на другом поле осталась — называем поле, а не только работу.
        fields = ", ".join(place[0] for place in job["places"]) if job["title"] in left else ""
        name = f"{job['title']}, {fields}" if fields else job["title"]
        blocks.append(t(user.lang, "notif_place_off", date=day, job=name))
    return blocks, {job["task"] for job in going}


def _hours_text(read: _Reader, day: date, was: str | None, now: str | None,
                note: str | None) -> str:
    lang = read.lang
    hours = Decimal(now or 0)
    if was is None:
        return t(lang, "notif_hours", date=day, hours=hours) if hours else ""
    if hours == Decimal(was):
        return ""
    text = t(lang, "notif_hours_changed", date=day, hours=hours, old=Decimal(was))
    return text + ("\n" + t(lang, "notif_reason", reason=read(note)) if note else "")


def _money_lines(db: Session, lang, rows: list[tuple[str, str, str | None, str | None]]) -> list[str]:
    """rows — (kind, ref, was, now). Выплаты одной отправки — одной суммой."""
    lines = []
    given = sum((Decimal(now) for kind, _, was, now in rows
                 if kind == "payout" and was is None and now), Decimal(0))
    taken = sum((Decimal(was) for kind, _, was, now in rows
                 if kind == "payout" and was and now is None), Decimal(0))
    if given > 0:
        lines.append(t(lang, "notif_paid", amount=fmt_money(lang, given)))
    if taken > 0:
        lines.append(t(lang, "notif_paid_cancelled", amount=fmt_money(lang, taken)))
    for kind, ref, was, now in rows:
        if kind != "advance":
            continue
        if now is None:
            lines.append(t(lang, "notif_advance_cancelled", amount=fmt_money(lang, was)))
        elif was is None:
            day = db.get(Advance, int(ref)).date
            lines.append(t(lang, "notif_advance", amount=fmt_money(lang, now), date=day))
        else:
            lines.append(t(lang, "notif_advance_changed",
                           old=fmt_money(lang, was), amount=fmt_money(lang, now)))
    return lines


def _compose(db: Session, user: User, rows: list[WorkerNotice], read: _Reader) -> list[str]:
    """Тексты сообщений человеку (обычно один) или пусто, если всё осталось как было."""
    lang, today = user.lang, today_local()
    changed = []
    for row in rows:
        now = _state(db, user.id, row.kind, row.ref)
        if now != row.was:
            changed.append((row, now))
    changed.sort(key=lambda c: (c[0].kind, c[0].ref))

    blocks, placed_jobs = [], set()
    for row, now in changed:
        if row.kind != "place":
            continue
        day = date.fromisoformat(row.ref)
        if day < today:
            continue  # ехать уже незачем
        texts, told = _place_blocks(db, user, read, day, _day_jobs(row.was), _day_jobs(now))
        blocks += texts
        placed_jobs |= told
    for row, now in changed:
        if row.kind == "task" and row.was is None:
            job = json.loads(now)
            if job["task"] in placed_jobs:
                continue
            start = date.fromisoformat(job["start"]) if job["start"] else None
            key = "notif_new_task_from" if start and start > today else "notif_new_task"
            blocks.append(_job_text(read, key, job, date=start))
    hours = [_hours_text(read, date.fromisoformat(row.ref), row.was, now, row.note)
             for row, now in changed if row.kind == "hours"]
    money = _money_lines(db, lang, [(row.kind, row.ref, row.was, now)
                                    for row, now in changed
                                    if row.kind in ("advance", "payout")])
    blocks += ["\n".join(x for x in hours if x), "\n".join(money)]

    messages: list[str] = []
    for block in (b for b in blocks if b):
        if messages and len(messages[-1]) + len(block) + 2 <= TEXT_LIMIT:
            messages[-1] += "\n\n" + block
            continue
        messages.append("")
        for line in block.split("\n"):  # длинный блок делим по строкам
            if messages[-1] and len(messages[-1]) + len(line) + 1 > TEXT_LIMIT:
                messages.append("")
            messages[-1] += ("\n" if messages[-1] else "") + line
    return messages


def _flush_user(user_id: int, now: datetime) -> bool:
    """True — человеку ушёл текст без перевода."""
    with SessionLocal() as db:
        # Пустой UPDATE занимает запись до чтения: два отправителя не возьмут одно и то же,
        # а правка, пришедшая сейчас, дождётся и встанет в очередь заново.
        db.execute(update(WorkerNotice).where(WorkerNotice.id == 0).values(user_id=user_id))
        rows = db.execute(select(WorkerNotice).where(
            WorkerNotice.user_id == user_id, WorkerNotice.due_at <= now)).scalars().all()
        if not rows:
            return False
        db.execute(delete(WorkerNotice).where(WorkerNotice.id.in_([r.id for r in rows])))
        user = db.get(User, user_id)
        chat_id, lang, texts, original, missing = None, None, [], None, False
        if user is not None and user.is_active and user.tg_id is not None:  # уволенным не пишем
            chat_id, lang, read = user.tg_id, user.lang, _Reader(db, user.lang)
            texts = _compose(db, user, rows, read)
            missing = read.missing
            if texts and read.originals:
                original = SentOriginal(recipients=str(user.id), text="\n\n".join(read.originals))
                db.add(original)
                db.flush()
                original = original.id
        db.commit()
    for n, text in enumerate(texts):
        keyboard = open_app_keyboard(lang, mini_app_url())
        if original and n == len(texts) - 1:  # кнопка «Оригинал» — под последним
            keyboard = {"inline_keyboard": [*(keyboard or {}).get("inline_keyboard", []),
                                            [original_button(lang, original)]]}
        send_message(chat_id, text, reply_markup=keyboard)
    return missing


def _translate_due(now: datetime) -> None:
    """Заказать переводы для того, что сейчас будет отправлено, — пока очередь не занята:
    модель отвечает секунды, а запись часов ждать её не должна."""
    if not model.available():
        return
    texts: dict[str, None] = {}
    with SessionLocal() as db:
        rows = db.execute(select(WorkerNotice).join(User, User.id == WorkerNotice.user_id).where(
            WorkerNotice.due_at <= now, User.is_active.is_(True), User.tg_id.is_not(None),
        )).scalars().all()
        for row in rows:
            state = _state(db, row.user_id, row.kind, row.ref)
            if state == row.was:
                continue
            if row.note:
                texts[row.note] = None
            if row.kind in ("place", "task"):
                for job in _day_jobs(state):
                    texts.update({note: None for _, note, _ in job["places"] if note})
    for text in texts:
        try:
            translate.translate(text)
        except AppError:  # модель не отвечает: остальные не мучаем, уйдут оригиналы
            return


# Кому из руководителей и в какой день уже сказали, что перевод не получился.
UNTRANSLATED_KEY = "translate_told:"


def _tell_untranslated() -> None:
    """Одно короткое сообщение руководителю в день, сколько бы людей ни получили оригинал."""
    day = today_local().isoformat()
    with SessionLocal() as db:
        done = set(db.execute(select(Setting.key).where(
            Setting.key.startswith(UNTRANSLATED_KEY, autoescape=True),
            Setting.value == day)).scalars())
        todo = [(u.id, u.tg_id, u.lang) for u in db.execute(select(User).where(
            User.is_manager.is_(True), User.is_active.is_(True), User.tg_id.is_not(None),
        )).scalars() if f"{UNTRANSLATED_KEY}{u.id}" not in done]
        for user_id, _, _ in todo:
            row = insert(Setting).values(key=f"{UNTRANSLATED_KEY}{user_id}", value=day)
            db.execute(row.on_conflict_do_update(
                index_elements=["key"], set_={"value": row.excluded.value}))
        db.commit()
    for _, chat_id, lang in todo:
        send_message(chat_id, t(lang, "translate_failed"))


def flush_due(now: datetime | None = None) -> None:
    """Отправить всё, что отлежалось."""
    now = now or _now()
    with SessionLocal() as db:
        users = db.execute(select(WorkerNotice.user_id).distinct()
                           .where(WorkerNotice.due_at <= now)).scalars().all()
    if not users:
        return
    try:
        _translate_due(now)
    except Exception:
        log.exception("переводы для сообщений не получены")
    missing = False
    for user_id in users:
        try:
            missing = _flush_user(user_id, now) or missing
        except Exception:
            log.exception("сообщение работнику %s не отправлено", user_id)
    if missing:
        try:
            _tell_untranslated()
        except Exception:
            log.exception("руководителю не сказано, что перевода нет")


# ---------- вечером: итог дня (доска #80) ----------

# (руководитель, день) — отправлено в этом процессе: если отметка в базу не записалась,
# сообщение всё равно не повторяем.
_reminded: set[tuple[int, date]] = set()


# + id руководителя; значение — день последнего сообщения. Имя осталось от напоминания
# о часах (доска #61): в день выкладки два сообщения не уйдут.
REMINDER_KEY = "hours_reminder:"


def _mark_reminded(user_id: int, day: date) -> None:
    with SessionLocal() as db:
        row = insert(Setting).values(key=f"{REMINDER_KEY}{user_id}", value=day.isoformat())
        db.execute(row.on_conflict_do_update(
            index_elements=["key"], set_={"value": row.excluded.value}))
        db.commit()


def _short(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit - 1] + "…"


def _names(lang, names: list[str]) -> str:
    """Имена через запятую, длинный список свёрнут. Уже экранировано."""
    text = html.escape(", ".join(_short(n, NAME_CHARS) for n in names[:NAMES_SHOWN]), quote=False)
    rest = len(names) - NAMES_SHOWN
    return f"{text} {t(lang, 'summary_more', n=rest)}" if rest > 0 else text


def _summary_text(lang, day: date, summary: dict) -> str:
    """Сообщение из services/day.day_summary; пусто — в этот день никто не работал."""
    jobs = summary["jobs"]
    if not jobs:
        return ""
    lines = [t(lang, "summary_title", date=day), ""]
    for job in jobs[:JOBS_SHOWN]:
        label = _short(", ".join([job["title"], *job["fields"]]), JOB_CHARS)
        key = "summary_job" if job["hours"] else "summary_job_no_hours"
        lines.append(t(lang, key, job=label, n=job["people"], hours=job["hours"]))
    if len(jobs) > JOBS_SHOWN:
        lines.append(t(lang, "summary_more_jobs", n=len(jobs) - JOBS_SHOWN))
    lines += [t(lang, "summary_total", n=summary["people"], hours=summary["hours"]), ""]
    missing = summary["missing"]
    if missing:
        lines += [t(lang, "summary_missing", n=len(missing)), _names(lang, missing)]
    else:
        lines.append(t(lang, "summary_all_recorded"))
    long, no_rate = summary["long"], summary["no_rate"]
    if long or no_rate:
        lines += ["", t(lang, "summary_check")]
        lines += [t(lang, "summary_long_day", name=_short(name, NAME_CHARS), hours=hours)
                  for name, hours in long[:NAMES_SHOWN]]
        if len(long) > NAMES_SHOWN:
            lines.append("• " + t(lang, "summary_more", n=len(long) - NAMES_SHOWN))
        if no_rate:
            lines.append(f"{t(lang, 'summary_no_rate')} {_names(lang, no_rate)}")
    return "\n".join(lines)


def remind_managers(now: datetime | None = None) -> None:
    """Раз за вечер на руководителя. Отметка пишется после отправки: сервер перезапустили
    или Telegram не ответил — отправим, как только сможем, пока не кончился день. Никто не
    работал — тоже отметка: записанное позже в этот вечер не дёргает."""
    # Здесь, а не наверху: services/day сам берёт отсюда Pending.
    from app.services.day import day_summary

    now = now or datetime.now(TZ)
    day = now.date()
    if now.time() < REMIND_AT:
        return
    with SessionLocal() as db:
        done = set(db.execute(select(Setting.key).where(
            Setting.key.startswith(REMINDER_KEY, autoescape=True),
            Setting.value == day.isoformat())).scalars())
        managers = [u for u in db.execute(select(User).where(
            User.is_manager.is_(True), User.is_active.is_(True), User.tg_id.is_not(None),
        ).order_by(User.id)).scalars() if f"{REMINDER_KEY}{u.id}" not in done]
        if not managers:
            return
        summary = day_summary(db, day)
        todo = [(u.id, u.tg_id, u.lang, _summary_text(u.lang, day, summary)) for u in managers]
    for user_id, chat_id, lang, text in todo:
        try:
            if text and (user_id, day) not in _reminded:
                if not deliver(chat_id, text, open_app_keyboard(lang, mini_app_url())):
                    continue
                _reminded.add((user_id, day))
            _mark_reminded(user_id, day)
        except Exception:
            log.exception("итог дня руководителю %s не отправлен", user_id)


class Sender(threading.Thread):
    """Фоновый поток: очередь сообщений и вечерний итог дня."""

    def __init__(self):
        super().__init__(daemon=True, name="notices")
        self._stopping = threading.Event()

    def run(self) -> None:
        while not self._stopping.wait(SEND_EVERY):
            for job in (flush_due, remind_managers):
                try:
                    job()
                except Exception:
                    log.exception("сообщения не отправлены: %s", job.__name__)

    def set(self) -> None:
        """Остановить. То, что отправляется сейчас, дожидаемся: иначе после перезапуска
        сообщение, которое дошло, ушло бы второй раз."""
        self._stopping.set()
        self.join(timeout=STOP_WAIT)


def start_sender() -> Sender:
    """Запустить фоновый поток; .set() его останавливает."""
    sender = Sender()
    sender.start()
    return sender
