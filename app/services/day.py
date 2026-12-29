"""
День руководителя (доска #16): утром расставить людей по работам, вечером
записать часы, на первом экране — кто сегодня где и кто сколько вчера.

Правила:
- расстановка на день — таблица day_assignments: за день у человека может быть
  несколько работ (два-три поля, доска #57); новая прибавляется к прежним, снимают с
  каждой отдельно, каждое изменение пишется в audit_log;
- выезд на поле — обычное задание с одним полем: send_crew находит его или создаёт;
- расстановка заодно создаёт TaskAssignment: без него часы не записать
  (services/work_entries) и работник не увидит задание у себя;
- часы — только work_entries; записи не удаляются. «Не работал(а)» при уже
  записанных часах = часы 0 (UPDATE + audit_log), как любая правка;
- руководитель пишет часы сам; ввод работником и учётчиком не тронут.
"""
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.bot.notifications import Pending
from app.errors import AppError
from app.limits import MAX_BACKDATE_DAYS, MAX_DAY_HOURS, check_hours_date, check_not_too_old
from app.models import (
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
from app.schemas import CrewIn
from app.services.access import lock_writes
from app.services.audit import log_change
from app.services.ended import (
    ENTITY_TASK,
    check_takes_hours,
    check_worked_on,
    last_changes,
    live_task,
    local_date,
    worked_on,
)
from app.services.forgotten import without_hours
from app.services.rates import rate_on
from app.services.work_entries import check_day_limit
from app.tz import today_local

ENTITY_DAY = "day_assignments"
ENTITY_HOURS = "work_entries"
ZERO = Decimal("0.00")
NOT_SENT = object()  # «что было на экране» не прислали — не сверяем
# Сколько полных дней на работе никого не было, чтобы спросить «Закрыть?» (доска #52).
QUIET_DAYS = 2
RECENT = timedelta(days=60)  # из какого срока предлагать названия работ, поля и людей
RECENT_TITLES = 6
KEEP_OPEN = "keep_open"  # «Нет, ещё продолжим» в журнале изменений задания


# ---------- проверки ----------

def runs_on(task: Task, d: date) -> bool:
    """Активное задание, идущее в этот день (date_end NULL = бессрочное)."""
    if task.status != TaskStatus.active:
        return False
    if task.date_start is not None and task.date_start > d:
        return False
    return task.date_end is None or task.date_end >= d


def _job(db: Session, task_id: int, d: date) -> Task:
    task = live_task(db, task_id)
    if not runs_on(task, d):
        raise AppError(409, "err_job_not_on_date")
    return task


def _people(db: Session, user_ids: list[int], *, active: bool = True) -> list[User]:
    ids = list(dict.fromkeys(user_ids))
    users = db.execute(select(User).where(User.id.in_(ids))).scalars().all() if ids else []
    found = {u.id: u for u in users}
    for uid in ids:
        u = found.get(uid)
        if u is None or (active and not u.is_active):
            raise AppError(404, "err_worker_not_found_or_inactive")
    return [found[uid] for uid in ids]


def _no_future_hours(d: date) -> None:
    if d > today_local():
        raise AppError(409, "err_hours_future")


def _ensure_task_assignment(db: Session, task_id: int, user_id: int) -> None:
    exists = db.execute(
        select(TaskAssignment.id).where(
            TaskAssignment.task_id == task_id, TaskAssignment.user_id == user_id)
    ).first()
    if not exists:
        db.add(TaskAssignment(task_id=task_id, user_id=user_id))


Placements = dict[tuple[int, int], DayAssignment]


def _placements(db: Session, d: date) -> Placements:
    """(user_id, task_id) -> расстановка на день."""
    rows = db.execute(
        select(DayAssignment).where(DayAssignment.work_date == d).order_by(DayAssignment.id)
    ).scalars().all()
    return {(r.user_id, r.task_id): r for r in rows}


def place_reason(user_id: int, d: date) -> str:
    """Кто и какой день — в журнале расстановки: снятую строку уже не прочитать."""
    return f"user={user_id} date={d.isoformat()}"


def _log_place(db: Session, actor: User, rec: DayAssignment, old, new) -> None:
    log_change(db, actor_id=actor.id, entity=ENTITY_DAY, entity_id=rec.id,
               field="task_id", old_value=old, new_value=new,
               reason=place_reason(rec.user_id, rec.work_date))


def _place(db: Session, actor: User, d: date, task_id: int, user_id: int,
           current: Placements) -> bool:
    """Поставить человека на работу в этот день (к другим его работам). True — его там не было."""
    _ensure_task_assignment(db, task_id, user_id)
    if (user_id, task_id) in current:
        return False
    rec = DayAssignment(work_date=d, user_id=user_id, task_id=task_id, created_by=actor.id)
    db.add(rec)
    try:
        db.flush()  # нужен id для журнала
    except IntegrityError:
        db.rollback()
        raise AppError(409, "err_day_conflict") from None
    current[(user_id, task_id)] = rec
    _log_place(db, actor, rec, None, task_id)
    return True


def _unplace(db: Session, actor: User, rec: DayAssignment, current: Placements) -> None:
    _log_place(db, actor, rec, rec.task_id, None)
    current.pop((rec.user_id, rec.task_id), None)
    db.delete(rec)


def unplace(db: Session, actor: User, rec: DayAssignment) -> None:
    """Снять расстановку с записью в журнал. Без commit."""
    _unplace(db, actor, rec, {})


def unplace_idle(db: Session, actor: User, entry: WorkEntry) -> None:
    """Часы стали 0 — «не работал(а)»: человек снимается с этой работы в этот день,
    иначе «Всем по N» вернёт часы. Без commit."""
    current = _placements(db, entry.work_date)
    rec = current.get((entry.user_id, entry.task_id))
    if rec is not None:
        _unplace(db, actor, rec, current)


def _commit(db: Session, grown: list[User] | None = None, d: date | None = None) -> None:
    """grown — у кого часы за день d выросли: им проверяется предел в 24 ч."""
    try:
        if grown:
            db.flush()
            for user in grown:
                check_day_limit(db, user, d)
        db.commit()
    except IntegrityError:
        # Двойное нажатие: параллельный запрос успел раньше (uq_day_user_task,
        # uq_we_user_task_date). Повторить — и экран покажет то, что есть.
        db.rollback()
        raise AppError(409, "err_day_conflict") from None


def _separate(managers: set[int], rec: DayAssignment | None, e: WorkEntry) -> bool:
    """Часы записаны отдельно (не прошлой «Всем по») — «Всем по N» их не меняет."""
    if e.entered_by not in managers:
        return True  # записал сам работник или учётчик
    return rec is None or rec.all_hours is None or _hours(rec.all_hours) != _hours(e.hours)


def _managers(db: Session) -> set[int]:
    return set(db.execute(select(User.id).where(User.is_manager.is_(True))).scalars())


def _last_there(db: Session, tasks: list[Task]) -> dict[int, date]:
    """task_id -> последний день, когда на работе кто-то был (расстановка или часы); без
    людей — когда она началась, появилась или вернулась в активные."""
    ids = [t.id for t in tasks]
    seen: dict[int, date] = {}

    def note(task_id: int, day: date | None) -> None:
        if day is not None and (task_id not in seen or day > seen[task_id]):
            seen[task_id] = day

    for task in tasks:
        note(task.id, task.date_start)
        note(task.id, local_date(task.created_at))
    for task_id, day in db.execute(
            select(DayAssignment.task_id, func.max(DayAssignment.work_date))
            .where(DayAssignment.task_id.in_(ids)).group_by(DayAssignment.task_id)):
        note(task_id, day)
    for task_id, day in db.execute(
            select(WorkEntry.task_id, func.max(WorkEntry.work_date))
            .where(WorkEntry.task_id.in_(ids), WorkEntry.hours > 0)
            .group_by(WorkEntry.task_id)):
        note(task_id, day)
    for task_id, day in last_changes(
            db, ENTITY_TASK, ids, "status", TaskStatus.active.value).items():
        note(task_id, day)
    return seen


def _kept_open(db: Session, ids: list[int]) -> dict[int, date]:
    """task_id -> день последнего «Нет, ещё продолжим»."""
    return last_changes(db, ENTITY_TASK, ids, KEEP_OPEN, str(True))


def _quiet_jobs(db: Session, tasks: list[Task], d: date) -> list[tuple[Task, int]]:
    """О каких работах спросить «Закрыть?»: QUIET_DAYS полных дней никого не было, сегодня
    тоже пусто, и после «Нет» прошло столько же. Рядом — сколько дней пусто. Только вопрос:
    ни статус, ни часы не меняются. Ещё не начавшаяся работа сюда не попадает."""
    seen = _last_there(db, tasks)
    kept = _kept_open(db, [t.id for t in tasks])
    since = d - timedelta(days=QUIET_DAYS)
    quiet = [t for t in tasks if max(seen[t.id], kept.get(t.id, seen[t.id])) < since]
    quiet.sort(key=lambda t: (seen[t.id], t.title.lower(), t.id))
    return [(t, (d - seen[t.id]).days - 1) for t in quiet]


# ---------- чтение: экран «Сегодня» ----------

def _hours(v) -> Decimal:
    return Decimal(v).quantize(Decimal("0.01"))


def _job_card(t: Task) -> dict:
    return {
        "task_id": t.id,
        "title": t.title,
        "client_name": t.client.name if t.client else None,
        "location_names": [loc.name for loc in t.locations],
    }


def _late_days(db: Session, d: date) -> list[dict]:
    """Прошлые дни, за которые часы записаны не всем (доска #61): день, работы и у кого
    часов нет; свежие первыми. Смотрим, пока часы за день ещё принимаются."""
    first = today_local() - timedelta(days=MAX_BACKDATE_DAYS)
    days: dict[date, dict[int, dict]] = {}
    for r in without_hours(db, first, d - timedelta(days=1)):
        job = days.setdefault(r.work_date, {}).setdefault(
            r.task_id, {**_job_card(r.task), "people": []})
        job["people"].append({"user_id": r.user_id, "name": r.user.name, "hours": None})
    return [{"date": day, "jobs": list(jobs.values())} for day, jobs in days.items()]


def _day(db: Session, d: date) -> dict:
    task_opts = (selectinload(Task.client), selectinload(Task.locations))
    placements = db.execute(
        select(DayAssignment)
        .options(selectinload(DayAssignment.user),
                 selectinload(DayAssignment.task).options(*task_opts))
        .where(DayAssignment.work_date == d).order_by(DayAssignment.id)
    ).scalars().all()
    entries = db.execute(
        select(WorkEntry)
        .options(selectinload(WorkEntry.user),
                 selectinload(WorkEntry.task).options(*task_opts))
        .where(WorkEntry.work_date == d)
    ).scalars().all()

    jobs: dict[int, dict] = {}
    managers = _managers(db)
    placed = {(p.user_id, p.task_id): p for p in placements}

    def job_of(task: Task) -> dict:
        if task.id not in jobs:
            jobs[task.id] = {
                "task_id": task.id,
                "title": task.title,
                "client_name": task.client.name if task.client else None,
                "location_names": [loc.name for loc in task.locations],
                # Закончена: на экране вместо кнопок — так и написано (доска #71).
                "done": task.status == TaskStatus.done,
                "people": {},
            }
        return jobs[task.id]

    for p in placements:
        job_of(p.task)["people"][p.user_id] = {
            "user_id": p.user_id, "name": p.user.name,
            "hours": None, "entry_id": None, "placed": True, "own": False,
            # и у отключённого: в crew его нет, а часы ему ещё записывают (доска #45)
            "no_rate": not p.user.hourly_rate,
        }
    # Часы, записанные без расстановки (сам работник, учётчик, старые данные),
    # тоже видны на своей работе; «не работал(а)» (0 ч) без расстановки — нет.
    for e in entries:
        row = jobs.get(e.task_id, {}).get("people", {}).get(e.user_id)
        if row is None:
            if not e.hours or Decimal(e.hours) <= 0:
                continue
            row = {"user_id": e.user_id, "name": e.user.name,
                   "hours": None, "entry_id": None, "placed": False, "own": False,
                   "no_rate": not e.user.hourly_rate}
            job_of(e.task)["people"][e.user_id] = row
        row["hours"] = _hours(e.hours)
        row["entry_id"] = e.id
        # «Всем по N» эти часы не тронет — приложению, пока оно без связи (доска #46).
        row["own"] = bool(e.hours and Decimal(e.hours) > 0) and _separate(
            managers, placed.get((e.user_id, e.task_id)), e)

    out_jobs = []
    at_work: set[int] = set()
    no_hours: set[int] = set()  # хотя бы на одной своей работе
    total = Decimal(0)
    # По порядку назначения: первое поле, второе; без расстановки (только часы) — в конце.
    order = {task_id: n for n, task_id in enumerate(dict.fromkeys(p.task_id for p in placements))}
    for j in sorted(jobs.values(), key=lambda x: (
            order.get(x["task_id"], len(order)), x["title"].lower(), x["task_id"])):
        people = sorted(j["people"].values(), key=lambda r: r["name"].lower())
        for r in people:
            at_work.add(r["user_id"])
            if r["hours"] is not None and r["hours"] > 0:
                total += r["hours"]
            else:
                no_hours.add(r["user_id"])
        out_jobs.append({**j, "people": people})
    return {
        "date": d,
        "people_count": len(at_work),
        "with_hours": len(at_work - no_hours),
        "hours_total": _hours(total),
        "jobs": out_jobs,
    }


def day_jobs(db: Session, d: date) -> dict:
    """Один день, как на «Сегодня»: его читает и голосовой ввод (доска #78)."""
    return _day(db, d)


def _recent(db: Session, d: date) -> tuple[list[str], list[int]]:
    """Названия работ и id полей, свежие первыми: из чего выбирают утром (доска #57)."""
    since = d - RECENT
    last: dict[int, tuple[date, int]] = {}
    for model, live in ((DayAssignment, True), (WorkEntry, WorkEntry.hours > 0)):
        for task_id, day in db.execute(
                select(model.task_id, func.max(model.work_date))
                .where(model.work_date.between(since, d), live).group_by(model.task_id)):
            last[task_id] = max(last.get(task_id, (day, task_id)), (day, task_id))
    tasks = db.execute(
        select(Task).options(selectinload(Task.locations))
        .where(Task.id.in_(last) | (Task.status == TaskStatus.active))).scalars().all()
    # Ещё никем не начатые — после всех, где уже работали.
    tasks = sorted(tasks, key=lambda t: last.get(t.id, (date.min, t.id)), reverse=True)
    titles: dict[str, str] = {}
    for t in tasks:
        titles.setdefault(title_key(t.title), t.title)
    fields = dict.fromkeys(loc.id for t in tasks if t.id in last for loc in t.locations)
    return list(titles.values())[:RECENT_TITLES], list(fields)


def _last_work_day(db: Session, d: date, task_id: int | None = None) -> date | None:
    """Последний день до d, когда кто-то работал (на этой работе): вчера был выходной —
    берём день до него."""
    days = [db.execute(select(func.max(model.work_date)).where(
        model.work_date.between(d - RECENT, d - timedelta(days=1)), live,
        model.task_id == task_id if task_id is not None else True)).scalar_one()
        for model, live in ((DayAssignment, True), (WorkEntry, WorkEntry.hours > 0))]
    return max((x for x in days if x is not None), default=None)


def _last_crew(db: Session, day: date | None) -> dict:
    """Кто был на работе в последний рабочий день: их и отмечаем утром."""
    if day is None:
        return {"date": None, "user_ids": []}
    ids = set(db.execute(
        select(DayAssignment.user_id).where(DayAssignment.work_date == day)).scalars())
    ids |= set(db.execute(select(WorkEntry.user_id).where(
        WorkEntry.work_date == day, WorkEntry.hours > 0)).scalars())
    return {"date": day, "user_ids": sorted(ids)}


def day_view(db: Session, d: date | None = None) -> dict:
    """«Сегодня» руководителя: день, вчера, все люди и работы, открытые в этот день.
    last_day — последний рабочий день целиком, когда вчера никто не работал (иначе None):
    на экране все работы этого дня, а не только те, что можно продолжить (доска #71)."""
    d = d or today_local()
    prev = d - timedelta(days=1)
    today = _day(db, d)
    yesterday = _day(db, prev)
    y_count = {j["task_id"]: len(j["people"]) for j in yesterday["jobs"]}
    active = db.execute(
        select(Task)
        .options(selectinload(Task.client), selectinload(Task.locations))
        .where(Task.status == TaskStatus.active)
    ).scalars().all()
    open_jobs = sorted(
        (t for t in active if runs_on(t, d)),
        key=lambda t: (-y_count.get(t.id, 0), t.title.lower(), t.id),
    )
    crew = db.execute(
        select(User).where(User.is_active.is_(True))
    ).scalars().all()
    titles, fields = _recent(db, d)
    last = _last_work_day(db, d)
    last_day = None if last is None or last == prev else _day(db, last)
    last_jobs = [] if last is None else (last_day or yesterday)["jobs"]
    open_ids = {t.id for t in open_jobs} - {j["task_id"] for j in today["jobs"]}
    late = _late_days(db, d)
    late_ids = {j["task_id"] for day in late for j in day["jobs"]}

    return {
        "date": d,
        "prev_date": prev,
        "recent_titles": titles,
        "recent_fields": fields,
        "last_crew": _last_crew(db, last),
        # «Сегодня туда же»: поля последнего рабочего дня, на которых сегодня никого
        "again": {"date": last, "jobs": [j for j in last_jobs if j["task_id"] in open_ids]},
        "crew": [
            {"user_id": u.id, "name": u.name, "is_manager": bool(u.is_manager),
             "no_rate": not u.hourly_rate}
            for u in sorted(crew, key=lambda u: u.name.lower())
        ],
        "open_jobs": [{**_job_card(t), "yesterday_count": y_count.get(t.id, 0)}
                      for t in open_jobs],
        "late": late,
        # и с прошедшим концом: активная, а в утреннем списке её уже нет. Где были люди без
        # часов, «никого не было» — неправда: сначала часы (доска #61).
        "quiet_jobs": [{**_job_card(t), "quiet_days": days}
                       for t, days in _quiet_jobs(db, active, d) if t.id not in late_ids],
        "today": today,
        "yesterday": yesterday,
        "last_day": last_day,
    }


# ---------- вечерний итог дня для бота (доска #80) ----------

LONG_DAY = Decimal(12)  # больше часов за день у одного человека — «проверьте»


def day_summary(db: Session, d: date) -> dict:
    """Работы дня (сколько людей и часов), у кого часов нет и что проверить. Люди и часы — как
    на «Сегодня», «часов нет» — forgotten.without_hours. Кто «не работал(а)» (0 ч) и кому часы
    уже не записать, на работе не считается; работы без таких людей в итоге нет."""
    missing = {(r.user_id, r.task_id): r.user.name for r in without_hours(db, d, d)}
    jobs: list[dict] = []
    at_work: set[int] = set()
    worked: dict[int, tuple[str, Decimal]] = {}  # все работы человека за день вместе
    for job in _day(db, d)["jobs"]:
        there, hours = 0, ZERO
        for p in job["people"]:
            h = p["hours"] or ZERO
            if h <= 0 and (p["user_id"], job["task_id"]) not in missing:
                continue
            there += 1
            at_work.add(p["user_id"])
            if h > 0:
                hours += h
                worked[p["user_id"]] = (p["name"], worked.get(p["user_id"], ("", ZERO))[1] + h)
        if there:
            jobs.append({"title": job["title"], "fields": job["location_names"],
                         "people": there, "hours": hours})
    # Ставка — как на «Деньгах»: записано по 0 €; руководителю она не нужна.
    no_rate = db.execute(
        select(User.name).join(WorkEntry, WorkEntry.user_id == User.id)
        .where(WorkEntry.work_date == d, WorkEntry.hours > 0, WorkEntry.rate_snapshot == 0,
               User.is_manager.is_(False))
        .group_by(User.id)
    ).scalars().all()
    return {
        "jobs": jobs,
        "people": len(at_work),
        "hours": sum((j["hours"] for j in jobs), ZERO),
        "missing": sorted({uid: name for (uid, _), name in missing.items()}.values(),
                          key=str.lower),
        "long": sorted((x for x in worked.values() if x[1] > LONG_DAY),
                       key=lambda x: x[0].lower()),
        "no_rate": sorted(no_rate, key=str.lower),
    }


# ---------- «Работу закончили?» (доска #52) ----------

def ask_finished(db: Session, written: list[tuple[int, date]]) -> dict:
    """О каких из только что записанных работ спросить «Закончили?». written — (работа, день).

    Не спрашиваем: часы не за сегодня и не за вчера; работа уже не активна; на ней
    расставлены люди на более поздний день; часов за этот день на ней нет («не работал(а)»);
    сегодня уже ответили «Нет». missing — у кого из назначенных часов нет (доска #61): за
    последний день работы, где такие есть, пусть и давний; None — часы у всех.
    """
    today = today_local()
    kept = _kept_open(db, [task_id for task_id, _ in written])
    jobs: dict[int, Task] = {}
    for task_id, d in written:
        if d not in (today, today - timedelta(days=1)) or kept.get(task_id) == today:
            continue
        task = db.get(Task, task_id)
        if task is None or task.status != TaskStatus.active:
            continue
        later = db.execute(select(DayAssignment.id).where(
            DayAssignment.task_id == task_id, DayAssignment.work_date > d)).first()
        worked = db.execute(select(WorkEntry.id).where(
            WorkEntry.task_id == task_id, WorkEntry.work_date == d, WorkEntry.hours > 0)).first()
        if later is None and worked is not None:
            jobs[task_id] = task
    missing: dict[int, dict] = {}
    first = today - timedelta(days=MAX_BACKDATE_DAYS)
    for r in without_hours(db, first, today) if jobs else ():  # свежие дни первыми
        day = missing.setdefault(r.task_id, {"date": r.work_date, "people": []})
        if day["date"] == r.work_date:
            day["people"].append({"user_id": r.user_id, "name": r.user.name})
    return {"jobs": [{**_job_card(t), "missing": missing.get(t.id)} for t in
                     sorted(jobs.values(), key=lambda t: (t.title.lower(), t.id))]}


def keep_open(db: Session, *, actor: User, task_ids: list[int]) -> dict:
    """«Нет, ещё продолжим»: работа остаётся как была, в журнале — отметка. По ней в этот
    день больше не спрашиваем, а о пустых днях — только ещё через QUIET_DAYS."""
    lock_writes(db)  # двойное нажатие и два телефона — одна отметка в день
    ids = list(dict.fromkeys(task_ids))
    kept = _kept_open(db, ids)
    today = today_local()
    done = 0
    for task_id in ids:
        task = db.get(Task, task_id)
        if task is None or task.status != TaskStatus.active or kept.get(task_id) == today:
            continue
        log_change(db, actor_id=actor.id, entity=ENTITY_TASK, entity_id=task_id,
                   field=KEEP_OPEN, old_value=False, new_value=True)
        done += 1
    db.commit()
    return {"kept": done}


# ---------- утро: расставить людей ----------

def _queue_places(pending: Pending, d: date) -> None:
    """«Куда ехать» (доска #49). Расстановка за прошлые дни — запись задним числом."""
    if d >= today_local():
        pending.queue()


def assign(db: Session, *, actor: User, d: date, task_id: int,
           user_ids: list[int], mode: str = "set") -> dict:
    """
    Поставить людей на работу в этот день одним действием.
    mode="set": на этой работе ровно эти люди (кого сняли галочкой — сняты);
    mode="add": добавить к тем, кто уже есть.
    Другие работы этих людей в этот день остаются: полей бывает несколько (доска #57).
    """
    lock_writes(db)  # работу тем временем могли удалить (доска #65)
    _job(db, task_id, d)
    current = _placements(db, d)
    # Отключённого, уже стоящего на этой работе, не трогаем: экран его не показывает
    # в галочках, и из-за него нельзя было поменять остальную бригаду (доска #45).
    people = _people(db, user_ids, active=False)
    for u in people:
        if not u.is_active and (u.id, task_id) not in current:
            raise AppError(404, "err_worker_not_found_or_inactive")
    picked = {u.id for u in people}
    pending = Pending(actor.id)
    for uid in picked | {uid for uid, tid in current if tid == task_id}:
        pending.watch(db, "place", uid, d)
    changed = 0
    for u in people:
        changed += _place(db, actor, d, task_id, u.id, current)
    removed = 0
    if mode == "set":
        gone = set(db.execute(select(User.id).where(User.is_active.is_(False))).scalars())
        for rec in [r for r in current.values() if r.task_id == task_id]:
            if rec.user_id not in picked and rec.user_id not in gone:
                _unplace(db, actor, rec, current)
                removed += 1
    _commit(db)
    _queue_places(pending, d)
    return {"placed": len(people), "changed": changed, "removed": removed}


def unassign(db: Session, *, actor: User, d: date, task_id: int, user_id: int) -> dict:
    """Снять человека с работы на этот день (часы не трогает)."""
    current = _placements(db, d)
    rec = current.get((user_id, task_id))
    if rec is None:
        return {"removed": 0}
    pending = Pending(actor.id)
    pending.watch(db, "place", user_id, d)
    _unplace(db, actor, rec, current)
    _commit(db)
    _queue_places(pending, d)
    return {"removed": 1}


def title_key(text: str) -> str:
    """Для сравнения названий: без учёта регистра и лишних пробелов."""
    return " ".join(text.split()).casefold()


def field_job(db: Session, data: CrewIn, d: date) -> Task | None:
    """Идущая в этот день работа с тем же названием ровно на этом поле (или без поля у
    этого заказчика): второй день на поле продолжает её, а не заводит новую."""
    tasks = db.execute(
        select(Task).options(selectinload(Task.locations))
        .where(Task.status == TaskStatus.active, Task.client_id == data.client_id)
        .order_by(Task.id.desc())).scalars()
    fields = [data.location_id] if data.location_id is not None else []
    return next((t for t in tasks if runs_on(t, d) and title_key(t.title) == title_key(data.title)
                 and [loc.id for loc in t.locations] == fields), None)


def send_crew(db: Session, *, actor: User, d: date, data: CrewIn) -> dict:
    """«Назначить работу» (доска #57): что, где и кто — одним запросом. Работа находится
    или создаётся вместе с расстановкой; люди прибавляются к тем, кто там уже есть."""
    lock_writes(db)  # два телефона не заведут одну работу дважды
    if db.get(Client, data.client_id) is None:
        raise AppError(404, "err_client_not_found")
    if data.location_id is not None:
        loc = db.get(Location, data.location_id)
        if loc is None or loc.client_id != data.client_id:
            raise AppError(404, "err_location_not_found")
    people = _people(db, data.user_ids)
    task = field_job(db, data, d)
    created = task is None
    if created:
        task = Task(title=" ".join(data.title.split()), client_id=data.client_id, date_start=d,
                    status=TaskStatus.active, created_by=actor.id)
        db.add(task)
        db.flush()
        if data.location_id is not None:
            db.add(TaskLocation(task_id=task.id, location_id=data.location_id))
        log_change(db, actor_id=actor.id, entity=ENTITY_TASK, entity_id=task.id,
                   field="created", old_value=None, new_value=task.title)
    pending = Pending(actor.id)
    current = _placements(db, d)
    for u in people:
        pending.watch(db, "place", u.id, d)
        _place(db, actor, d, task.id, u.id, current)
    _commit(db)
    _queue_places(pending, d)
    return {"task_id": task.id, "created": created}


def last_people(db: Session, d: date, task_id: int) -> list[User]:
    """Кто был на этой работе в её последний день до d, отключённые тоже; никого — []."""
    src = _last_work_day(db, d, task_id)
    if src is None:
        return []
    ids = {uid for uid, tid in _placements(db, src) if tid == task_id}
    ids |= set(db.execute(select(WorkEntry.user_id).where(
        WorkEntry.work_date == src, WorkEntry.task_id == task_id, WorkEntry.hours > 0)).scalars())
    return sorted(_people(db, sorted(ids), active=False), key=lambda u: u.name.lower())


def copy_job(db: Session, *, actor: User, d: date, task_id: int) -> dict:
    """«Сегодня туда же»: кто был на этой работе в её последний день — снова на неё, задание то же.

    Отключённых с тех пор не ставим и называем (skipped).
    """
    lock_writes(db)
    _job(db, task_id, d)
    people = last_people(db, d, task_id)
    if not people:
        raise AppError(409, "err_nothing_to_copy")
    current = _placements(db, d)
    pending = Pending(actor.id)
    going = [u for u in people if u.is_active]
    for u in going:
        pending.watch(db, "place", u.id, d)
        _place(db, actor, d, task_id, u.id, current)
    _commit(db)
    _queue_places(pending, d)
    return {"placed": len(going), "skipped": [u.name for u in people if not u.is_active]}


# ---------- вечер: часы ----------

def _write_hours(db: Session, *, actor: User, user: User, task_id: int, d: date,
                 hours: Decimal, pending: Pending) -> str:
    """Создать запись или поменять часы (UPDATE + audit_log). Возвращает что сделано."""
    entry = db.execute(
        select(WorkEntry).where(
            WorkEntry.user_id == user.id, WorkEntry.task_id == task_id,
            WorkEntry.work_date == d)
    ).scalar_one_or_none()
    if entry is None:
        if hours <= 0:
            return "same"
        pending.watch(db, "hours", user.id, d)
        _ensure_task_assignment(db, task_id, user.id)
        db.add(WorkEntry(
            user_id=user.id, task_id=task_id, work_date=d, hours=hours,
            # Снимок ставки дня работы (SPEC п.16, доска #44)
            rate_snapshot=rate_on(db, user, d), entered_by=actor.id,
        ))
        return "created"
    old = Decimal(entry.hours)
    if old == hours:
        return "same"
    pending.watch(db, "hours", user.id, d)
    entry.hours = hours
    log_change(db, actor_id=actor.id, entity=ENTITY_HOURS, entity_id=entry.id,
               field="hours", old_value=old, new_value=hours)
    return "changed"


def job_hours(db: Session, *, actor: User, d: date, task_id: int, hours: Decimal,
              seen: dict[int, Decimal | None] | None = None,
              seen_other: dict[int, Decimal] | None = None, whole_day: bool = False) -> dict:
    """
    «Записать всем по N ч»: всем, кто в этот день на этой работе.

    Не трогает то, что записано отдельно, — такие люди возвращаются в «kept»:
    - часы, записанные самим работником или учётчиком;
    - исключения руководителя: часы, которые записала не прошлая «Всем по»
      (нажал на человека, поправил в задании, записал до расстановки на эту работу);
    - у кого в этот день уже есть часы на другой работе.
    Остальные (часы от «Всем по», 0 = «не работал(а)», пустые) получают N.
    Кому вышло бы больше 24 ч в сутки, не меняются и возвращаются в «over».

    whole_day — окошко «Часы по полям» (доска #57): на экране были все работы человека за
    день и сумма, поэтому часы на другой работе (те же, что в seen_other) не мешают.

    seen — что руководитель видел, когда нажал (отправка из телефона доходит позже,
    доска #46): пишем только этим людям; у кого часы с тех пор поменяли — в «kept».
    """
    check_hours_date(d)
    lock_writes(db)
    task = live_task(db, task_id)
    check_takes_hours(db, task, d)
    placed = {uid: rec for (uid, tid), rec in _placements(db, d).items() if tid == task_id}
    ids = set(placed)
    day_entries = db.execute(select(WorkEntry).where(WorkEntry.work_date == d)).scalars().all()
    here = {e.user_id: e for e in day_entries if e.task_id == task_id}
    ids |= {uid for uid, e in here.items() if e.hours and Decimal(e.hours) > 0}
    gone: list[dict] = []
    if seen is not None:
        # Кого на экране не было — не пишем; кого с тех пор сняли с работы — называем.
        missing = set(seen) - ids
        if missing:
            gone = [{"user_id": u.id, "name": u.name, "hours": None} for u in db.execute(
                select(User).where(User.id.in_(missing)).order_by(User.name)).scalars()]
        ids &= set(seen)
    elsewhere: dict[int, Decimal] = {}
    for e in day_entries:
        if e.task_id != task_id and e.hours and Decimal(e.hours) > 0:
            elsewhere[e.user_id] = elsewhere.get(e.user_id, ZERO) + Decimal(e.hours)
    users = db.execute(select(User).where(User.id.in_(ids))).scalars().all() if ids else []
    users = sorted((u for u in users if worked_on(db, u, d)), key=lambda u: u.name.lower())
    if not users:
        raise AppError(409, "err_job_nobody")
    managers = _managers(db)

    pending = Pending(actor.id)
    done = {"created": 0, "changed": 0, "same": 0}
    kept: list[dict] = []
    over: list[dict] = []
    grown: list[User] = []
    for u in users:
        e = here.get(u.id)
        has = e is not None and e.hours and Decimal(e.hours) > 0
        now = _hours(e.hours) if has else ZERO
        changed = seen is not None and now != hours and now != _hours(seen.get(u.id) or 0)
        # Пока отправка ждала, на другой работе появились часы: день не удваиваем.
        changed = changed or (seen_other is not None and now < hours
                              and elsewhere.get(u.id, ZERO) > seen_other.get(u.id, ZERO))
        if changed or (has and _separate(managers, placed.get(u.id), e)):
            kept.append({"user_id": u.id, "name": u.name, "hours": now if has else None})
            continue
        if not has and u.id in elsewhere and not (whole_day and seen_other is not None):
            kept.append({"user_id": u.id, "name": u.name, "hours": None})
            continue
        if hours > (Decimal(e.hours) if has else ZERO):
            if elsewhere.get(u.id, ZERO) + hours > MAX_DAY_HOURS:
                over.append({"user_id": u.id, "name": u.name})
                continue
            grown.append(u)
        done[_write_hours(db, actor=actor, user=u, task_id=task_id, d=d,
                          hours=hours, pending=pending)] += 1
        if u.id in placed:
            placed[u.id].all_hours = hours
    _commit(db, grown, d)
    pending.queue()
    return {"people": len(users) - len(kept) - len(over), **done,
            "kept": kept + gone, "over": over}


def person_hours(db: Session, *, actor: User, d: date, task_id: int,
                 user_id: int, hours: Decimal, seen=NOT_SENT,
                 seen_other: Decimal | None = None) -> dict:
    """
    Часы одного человека за день на этой работе. 0 = «не работал(а)»:
    запись (если есть) получает 0 ч, человек снимается с работы на этот день.
    Человек, которого в этот день никуда не ставили, ставится на эту работу.
    """
    _no_future_hours(d)
    lock_writes(db)
    task = live_task(db, task_id)
    (user,) = _people(db, [user_id], active=False)
    entry_hours = db.execute(
        select(WorkEntry.hours).where(
            WorkEntry.user_id == user_id, WorkEntry.task_id == task_id,
            WorkEntry.work_date == d)
    ).scalar_one_or_none()
    has_entry = entry_hours is not None
    if seen is not NOT_SENT:
        # Пока отправка ждала связи, часы поменяли с другого телефона: не переписываем.
        now = _hours(entry_hours or 0)
        if now != _hours(hours) and now != _hours(seen or 0):
            raise AppError(409, "err_hours_changed", name=user.name, h=now)
        # То же про другие работы: человека тем временем записали там — день не удваиваем.
        if seen_other is not None and hours > 0 and now != _hours(hours):
            other = _hours(db.execute(
                select(func.coalesce(func.sum(WorkEntry.hours), 0)).where(
                    WorkEntry.user_id == user_id, WorkEntry.task_id != task_id,
                    WorkEntry.work_date == d)
            ).scalar_one())
            if other > seen_other:
                raise AppError(409, "err_hours_elsewhere", name=user.name, h=other)
    has_entry_hours = has_entry and Decimal(entry_hours) > 0
    if not has_entry and hours > 0:
        check_not_too_old(d)  # новые часы; записанные раньше можно исправить
    # Уже записанные часы поправить можно всегда (как update_hours); новые — только за
    # дни, когда человек ещё работал и работа шла (доска #45).
    if not has_entry_hours:
        check_worked_on(db, user, d)
    if not has_entry:
        check_takes_hours(db, task, d)
    active = task.status == TaskStatus.active
    current = _placements(db, d)
    rec = current.get((user_id, task_id))
    placed = any(uid == user_id for uid, _ in current)
    pending = Pending(actor.id)
    if hours > 0 and not placed and active and worked_on(db, user, d):
        _place(db, actor, d, task_id, user_id, current)
    if hours <= 0 and rec is not None:
        # «Не работал(а)» — это запись часов, а не новая расстановка: «не ехать» не шлём.
        _unplace(db, actor, rec, current)
    result = _write_hours(db, actor=actor, user=user, task_id=task_id, d=d,
                          hours=hours, pending=pending)
    grew = hours > (Decimal(entry_hours) if has_entry else ZERO)
    _commit(db, [user] if grew else None, d)
    pending.queue()
    return {"result": result}
