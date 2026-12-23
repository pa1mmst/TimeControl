"""
Сервисный слой учёта времени (SPEC п.6–п.11, п.25).

Инварианты, которые обязан соблюдать ЛЮБОЙ код, работающий с часами:
- work_entries никогда не удаляются;
- часы пишет и правит только руководитель (доска #48); работник их только читает;
- любое изменение часов идёт только через update_hours() ниже,
  которая одновременно меняет запись и пишет AuditLog;
- rate_snapshot — ставка того дня, за который запись (services/rates, доска #44);
- групповой ввод = N индивидуальных записей с одинаковым entered_by;
- одна запись = один человек + один день + одно задание (дубли запрещены).
"""
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.bot.notifications import Pending
from app.errors import AppError
from app.limits import MAX_DAY_HOURS, check_hours_date
from app.models import (
    Task,
    TaskAssignment,
    TaskGroup,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.services.access import lock_writes
from app.services.audit import history_for, log_change
from app.services.ended import check_takes_hours, check_worked_on, worked_on
from app.services.rates import rate_on

ENTITY = "work_entries"


class WorkEntryError(AppError):
    """Бизнес-ошибка с ключом перевода (текст — на языке пользователя)."""


# ---------- внутренние проверки ----------

def _manager_only(actor: User) -> None:
    """Ни за себя, ни «старшим» за группу работник часы не пишет (доска #48)."""
    if not actor.is_manager:
        raise WorkEntryError(403, "err_hours_manager_only")


def _get_task_for_work(db: Session, task_id: int) -> Task:
    task = db.get(Task, task_id)
    if task is None:
        raise WorkEntryError(404, "err_task_not_found")
    if task.status != TaskStatus.active:
        raise WorkEntryError(409, "err_hours_active_task_only")
    return task


def _check_assignment(db: Session, task_id: int, user_id: int) -> None:
    ok = db.execute(
        select(TaskAssignment.id).where(
            TaskAssignment.task_id == task_id,
            TaskAssignment.user_id == user_id,
        )
    ).first()
    if not ok:
        raise WorkEntryError(409, "err_not_assigned")


def _check_location(db: Session, task_id: int, location_id: int | None) -> None:
    if location_id is None:
        return
    ok = db.execute(
        select(TaskLocation.location_id).where(
            TaskLocation.task_id == task_id,
            TaskLocation.location_id == location_id,
        )
    ).first()
    if not ok:
        raise WorkEntryError(409, "err_location_not_in_task")


def _entry_exists(db: Session, user_id: int, task_id: int, work_date: date) -> bool:
    return db.execute(
        select(WorkEntry.id).where(
            WorkEntry.user_id == user_id,
            WorkEntry.task_id == task_id,
            WorkEntry.work_date == work_date,
        )
    ).first() is not None


def hours_of_day(db: Session, user_id: int, work_date: date) -> Decimal:
    """Все часы человека за день по всем работам."""
    return Decimal(db.execute(
        select(func.coalesce(func.sum(WorkEntry.hours), 0)).where(
            WorkEntry.user_id == user_id, WorkEntry.work_date == work_date)
    ).scalar_one())


def check_day_limit(db: Session, user: User, work_date: date) -> None:
    """Не больше 24 ч в сутки (доска #42). Вызывать после flush и только когда часы
    растут: записанное раньше сверх предела можно исправлять вниз. Сумма считается
    уже внутри пишущей транзакции, поэтому два телефона предел не обойдут."""
    total = hours_of_day(db, user.id, work_date)
    if total > MAX_DAY_HOURS:
        name = user.name
        db.rollback()
        raise WorkEntryError(409, "err_day_hours_limit", name=name, hours=total)


def _new_entry(
    db: Session, *, user: User, task_id: int, work_date: date,
    hours: Decimal, location_id: int | None, entered_by: int,
) -> WorkEntry:
    entry = WorkEntry(
        user_id=user.id,
        task_id=task_id,
        location_id=location_id,
        work_date=work_date,
        hours=hours,
        # Снимок ставки дня работы — смена ставки не трогает записанное (SPEC п.16)
        rate_snapshot=rate_on(db, user, work_date),
        entered_by=entered_by,
    )
    db.add(entry)
    return entry


# ---------- публичный API сервиса ----------

def create_entry(
    db: Session, *, actor: User, task_id: int, work_date: date,
    hours: Decimal, location_id: int | None = None, user_id: int | None = None,
) -> WorkEntry:
    """Индивидуальная запись: руководитель — за любого, в том числе за себя."""
    _manager_only(actor)
    target_id = user_id if user_id is not None else actor.id
    target = db.get(User, target_id)
    if target is None:
        raise WorkEntryError(404, "err_worker_not_found_or_inactive")
    # И отключённому, и по завершённой работе, за дни, когда человек ещё работал
    # и работа шла (доска #45).
    check_worked_on(db, target, work_date)
    task = db.get(Task, task_id)
    if task is None:
        raise WorkEntryError(404, "err_task_not_found")
    check_takes_hours(db, task, work_date)
    _check_assignment(db, task_id, target_id)
    _check_location(db, task_id, location_id)
    check_hours_date(work_date)
    if _entry_exists(db, target_id, task_id, work_date):
        raise WorkEntryError(409, "err_entry_exists")

    pending = Pending(actor.id)
    pending.watch(db, "hours", target_id, work_date)
    entry = _new_entry(
        db, user=target, task_id=task_id, work_date=work_date,
        hours=hours, location_id=location_id, entered_by=actor.id,
    )
    try:
        db.flush()
        check_day_limit(db, target, work_date)
        db.commit()
    except IntegrityError:
        # Гонка при двойном нажатии/офлайн-синке: уникальность БД
        # (uq_we_user_task_date) сработала раньше проверки в коде (аудит, п.27).
        db.rollback()
        raise WorkEntryError(409, "err_entry_exists") from None
    pending.queue()
    db.refresh(entry)
    return entry


def create_group_entries(
    db: Session, *, actor: User, group_id: int, work_date: date,
    hours: Decimal, location_id: int | None = None,
    exclude_user_ids: list[int] | None = None,
) -> tuple[list[WorkEntry], list[dict]]:
    """
    Групповой ввод (SPEC п.6): руководитель за всю группу.
    Одно действие -> индивидуальная запись каждому участнику группы.
    Учёт остаётся индивидуальным: бригада — только способ массового ввода.
    Возвращает (созданные записи, пропущенные участники).
    Уже существующие записи пропускаются, а не дублируются — это же
    делает повторную отправку после offline-синхронизации безопасной (SPEC п.22).
    """
    _manager_only(actor)
    exclude = set(exclude_user_ids or [])

    group = db.get(TaskGroup, group_id)
    if group is None:
        raise WorkEntryError(404, "err_group_not_found")
    _get_task_for_work(db, group.task_id)
    _check_location(db, group.task_id, location_id)
    check_hours_date(work_date)

    members = db.execute(
        select(User)
        .join(TaskAssignment, TaskAssignment.user_id == User.id)
        .where(TaskAssignment.group_id == group_id)
    ).scalars().all()
    if not members:
        raise WorkEntryError(409, "err_group_empty")

    created: list[WorkEntry] = []
    added: list[User] = []
    skipped: list[dict] = []
    pending = Pending(actor.id)
    for member in members:
        if member.id in exclude:
            skipped.append({"user_id": member.id, "reason": "excluded"})
            continue
        # Отключённому — только за дни, когда тот работал.
        if not member.is_active and not worked_on(db, member, work_date):
            skipped.append({"user_id": member.id, "reason": "inactive"})
            continue
        if _entry_exists(db, member.id, group.task_id, work_date):
            skipped.append({"user_id": member.id, "reason": "already_has_entry"})
            continue
        if hours_of_day(db, member.id, work_date) + hours > MAX_DAY_HOURS:
            skipped.append({"user_id": member.id, "reason": "day_limit"})
            continue
        pending.watch(db, "hours", member.id, work_date)
        added.append(member)
        created.append(_new_entry(
            db, user=member, task_id=group.task_id, work_date=work_date,
            hours=hours, location_id=location_id, entered_by=actor.id,
        ))

    try:
        db.flush()
        for member in added:
            check_day_limit(db, member, work_date)
        db.commit()
    except IntegrityError:
        # Гонка при офлайн-синке: часть записей уже создана параллельным
        # запросом — уникальность БД (uq_we_user_task_date) отклонила вставку.
        db.rollback()
        raise WorkEntryError(409, "err_sync_conflict") from None
    pending.queue()
    for e in created:
        db.refresh(e)
    return created, skipped


def update_hours(
    db: Session, *, actor: User, entry_id: int,
    new_hours: Decimal, reason: str | None = None, was: Decimal | None = None,
) -> WorkEntry:
    """
    Правка часов. ТОЛЬКО руководитель (SPEC п.9, п.12).
    Единственный легальный способ изменить hours: UPDATE + AuditLog
    в одной транзакции. Прямые UPDATE в обход этой функции запрещены.
    """
    if not actor.is_manager:
        raise WorkEntryError(403, "err_edit_manager_only")

    lock_writes(db)  # «было» в истории и сверка was — по тому, что записано сейчас
    entry = db.get(WorkEntry, entry_id)
    if entry is None:
        raise WorkEntryError(404, "err_entry_not_found")

    old = entry.hours
    if Decimal(old) == new_hours:
        raise WorkEntryError(409, "err_same_value")
    if was is not None and Decimal(old) != was:
        raise WorkEntryError(409, "err_hours_changed", name=db.get(User, entry.user_id).name,
                             h=Decimal(old))

    from app.services import day  # day сам берёт отсюда check_day_limit

    pending = Pending(actor.id)
    # Сотрудник должен видеть, что часы изменили (SPEC п.9), и почему.
    pending.watch(db, "hours", entry.user_id, entry.work_date, note=reason)
    entry.hours = new_hours
    log_change(
        db,
        actor_id=actor.id,
        entity=ENTITY,
        entity_id=entry.id,
        field="hours",
        old_value=old,
        new_value=new_hours,
        reason=reason,
    )
    if not new_hours:
        day.unplace_idle(db, actor, entry)
    if new_hours > Decimal(old):
        db.flush()
        check_day_limit(db, db.get(User, entry.user_id), entry.work_date)
    db.commit()  # запись и аудит фиксируются атомарно
    pending.queue()
    db.refresh(entry)
    return entry


def get_entry(db: Session, *, actor: User, entry_id: int) -> WorkEntry:
    entry = db.get(WorkEntry, entry_id)
    if entry is None:
        raise WorkEntryError(404, "err_entry_not_found")
    if entry.user_id != actor.id and not actor.is_manager:
        raise WorkEntryError(403, "err_entry_foreign")
    return entry


def get_entry_history(db: Session, *, actor: User, entry_id: int):
    """История изменений видна руководителю и владельцу записи (SPEC п.9)."""
    get_entry(db, actor=actor, entry_id=entry_id)  # заодно проверка доступа
    return history_for(db, ENTITY, entry_id)


def list_entries(
    db: Session, *, actor: User,
    user_id: int | None = None, task_id: int | None = None,
    date_from: date | None = None, date_to: date | None = None,
) -> list[WorkEntry]:
    """Работник видит только свои записи; руководитель — любые (SPEC п.12, п.14)."""
    if actor.is_manager:
        effective_user_id = user_id
    else:
        if user_id is not None and user_id != actor.id:
            raise WorkEntryError(403, "err_own_entries_only")
        effective_user_id = actor.id

    q = select(WorkEntry)
    if effective_user_id is not None:
        q = q.where(WorkEntry.user_id == effective_user_id)
    if task_id is not None:
        q = q.where(WorkEntry.task_id == task_id)
    if date_from is not None:
        q = q.where(WorkEntry.work_date >= date_from)
    if date_to is not None:
        q = q.where(WorkEntry.work_date <= date_to)
    q = q.order_by(WorkEntry.work_date.desc(), WorkEntry.id.desc())
    return list(db.execute(q).scalars().all())


def task_summary(db: Session, *, actor: User, task_id: int) -> dict:
    """
    Общая картина по заданию (SPEC п.11):
    по людям, по группам ввода и итог. Только руководитель.
    """
    if not actor.is_manager:
        raise WorkEntryError(403, "err_task_summary_manager_only")
    if db.get(Task, task_id) is None:
        raise WorkEntryError(404, "err_task_not_found")

    # по людям (+ начислено по снимку ставки)
    by_user_rows = db.execute(
        select(
            WorkEntry.user_id,
            User.name,
            func.coalesce(func.sum(WorkEntry.hours), 0),
            func.coalesce(func.sum(WorkEntry.hours * WorkEntry.rate_snapshot), 0),
        )
        .join(User, User.id == WorkEntry.user_id)
        .where(WorkEntry.task_id == task_id)
        .group_by(WorkEntry.user_id, User.name)
        .order_by(User.name)
    ).all()

    # по группам ввода: часы участников агрегируются по group_id назначения;
    # group_id IS NULL = одиночки (SPEC п.3, п.11)
    by_group_rows = db.execute(
        select(
            TaskAssignment.group_id,
            TaskGroup.reporter_id,
            func.coalesce(func.sum(WorkEntry.hours), 0),
        )
        .join(
            TaskAssignment,
            (TaskAssignment.task_id == WorkEntry.task_id)
            & (TaskAssignment.user_id == WorkEntry.user_id),
        )
        .outerjoin(TaskGroup, TaskGroup.id == TaskAssignment.group_id)
        .where(WorkEntry.task_id == task_id)
        .group_by(TaskAssignment.group_id, TaskGroup.reporter_id)
    ).all()

    total = db.execute(
        select(func.coalesce(func.sum(WorkEntry.hours), 0))
        .where(WorkEntry.task_id == task_id)
    ).scalar_one()

    return {
        "task_id": task_id,
        "by_user": [
            {"user_id": r[0], "user_name": r[1],
             "total_hours": r[2], "total_amount": r[3]}
            for r in by_user_rows
        ],
        "by_group": [
            {"group_id": r[0], "reporter_id": r[1], "total_hours": r[2]}
            for r in by_group_rows
        ],
        "total_hours": total,
    }
