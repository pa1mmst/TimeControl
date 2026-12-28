"""
Отключённые люди и завершённые работы (доска #45): до какого дня им ещё пишут часы.

День отключения и завершения берётся из журнала изменений (users.is_active,
tasks.status): часы за дни до него включительно записать можно.
"""
from datetime import UTC, date, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models import (
    AuditLog,
    DayAssignment,
    Task,
    TaskStatus,
    User,
    WorkEntry,
)
from app.tz import TZ, today_local

ENTITY_TASK = "tasks"


def live_task(db: Session, task_id: int) -> Task:
    """Работа по id. Удалённую (доска #65) называем удалённой, а не пропавшей: часы по
    ней могли ждать отправки в другом телефоне."""
    task = db.get(Task, task_id)
    if task is None:
        raise AppError(404, "err_task_not_found")
    if task.deleted_at is not None:
        raise AppError(404, "err_task_deleted")
    return task


def local_date(stamp: datetime) -> date:
    """created_at из базы (UTC без зоны) — в день хозяйства."""
    return stamp.replace(tzinfo=UTC).astimezone(TZ).date()


def last_changes(db: Session, entity: str, ids: list[int], field: str,
                 new_value: str) -> dict[int, date]:
    """entity_id -> день, когда поле в последний раз стало таким (повтор того же
    значения, False → False, не в счёт)."""
    if not ids:
        return {}
    rows = db.execute(
        select(AuditLog.entity_id, func.max(AuditLog.created_at))
        .where(AuditLog.entity == entity, AuditLog.entity_id.in_(ids),
               AuditLog.field == field, AuditLog.new_value == new_value,
               AuditLog.old_value != new_value)
        .group_by(AuditLog.entity_id)
    ).all()
    return {entity_id: local_date(stamp) for entity_id, stamp in rows}


def left_days(db: Session, users: list[User]) -> dict[int, date]:
    """user_id -> день отключения; только у отключённых, про кого он известен."""
    ids = [u.id for u in users if not u.is_active]
    return last_changes(db, "users", ids, "is_active", str(False))


def worked_on(db: Session, user: User, d: date) -> bool:
    """Писать ли человеку новые часы за этот день: работает сейчас или ещё работал тогда."""
    if user.is_active:
        return True
    left = left_days(db, [user]).get(user.id)
    return left is not None and d <= left


def check_worked_on(db: Session, user: User, d: date) -> None:
    if user.is_active:
        return
    left = left_days(db, [user]).get(user.id)
    if left is None:
        raise AppError(404, "err_worker_not_found_or_inactive")
    if d > left:
        raise AppError(404, "err_worker_left", name=user.name, date=left)


def done_day(db: Session, task: Task) -> date | None:
    """Последний день, за который по завершённой работе можно записать часы.

    Работы, завершённые до того, как день стали записывать в журнал: последние часы
    или расстановка на ней; следов нет — прошедший конец работы. Конец впереди или
    позже следов ничего не говорит о дне завершения. Ничего нет — None.
    """
    logged = last_changes(db, ENTITY_TASK, [task.id], "status", TaskStatus.done.value)
    if task.id in logged:
        return logged[task.id]
    traces = [
        db.execute(select(func.max(WorkEntry.work_date)).where(
            WorkEntry.task_id == task.id, WorkEntry.hours > 0)).scalar_one(),
        db.execute(select(func.max(DayAssignment.work_date)).where(
            DayAssignment.task_id == task.id)).scalar_one(),
    ]
    last = max((d for d in traces if d is not None), default=None)
    if last is None and task.date_end is not None and task.date_end < today_local():
        return task.date_end
    return last


def takes_hours(db: Session, task: Task, d: date) -> bool:
    """Писать ли новые часы по этой работе за этот день (руководителю)."""
    if task.status == TaskStatus.active:
        return True
    if task.status != TaskStatus.done:
        return False
    last = done_day(db, task)
    return last is not None and d <= last


def check_takes_hours(db: Session, task: Task, d: date) -> None:
    if takes_hours(db, task, d):
        return
    last = done_day(db, task) if task.status == TaskStatus.done else None
    if last is None:
        raise AppError(409, "err_hours_active_task_only")
    raise AppError(409, "err_job_done_before", date=last)
