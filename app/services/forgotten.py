"""
Забытые часы (доска #61): кого назначили на работу в этот день, а часов нет.

Одно правило на всех: «Сегодня», вопрос «закончили?» и вечернее напоминание. Часы на
другой работе того же дня не в счёт: они нужны на каждой (доска #57). Записанные 0 ч —
тоже ответ, а «не был(а)» снимает расстановку; поставили после этого снова — ответа ещё нет.
"""
from datetime import date

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import AuditLog, DayAssignment, Task, TaskStatus, WorkEntry
from app.services.ended import ENTITY_TASK, done_day, last_changes, left_days


def without_hours(db: Session, first: date, last: date) -> list[DayAssignment]:
    """Расстановка с first по last без часов, свежие дни первыми. Только та, на которую ещё
    можно ответить: отключённому или по закрытой работе сервер часы за этот день не примет."""
    zeroed = func.coalesce(
        select(func.max(AuditLog.created_at)).where(
            AuditLog.entity == "work_entries", AuditLog.entity_id == WorkEntry.id,
            AuditLog.field == "hours").correlate(WorkEntry).scalar_subquery(),
        WorkEntry.created_at)
    rows = db.execute(
        select(DayAssignment)
        .outerjoin(WorkEntry, and_(
            WorkEntry.user_id == DayAssignment.user_id,
            WorkEntry.task_id == DayAssignment.task_id,
            WorkEntry.work_date == DayAssignment.work_date))
        .options(selectinload(DayAssignment.user),
                 selectinload(DayAssignment.task).options(
                     selectinload(Task.client), selectinload(Task.locations)))
        .where(DayAssignment.work_date.between(first, last), or_(
            WorkEntry.id.is_(None),
            and_(WorkEntry.hours == 0, DayAssignment.created_at > zeroed)))
        .order_by(DayAssignment.work_date.desc(), DayAssignment.id)
    ).scalars().all()
    left = left_days(db, list({r.user for r in rows}))
    closed = {r.task for r in rows if r.task.status == TaskStatus.done}
    logged = last_changes(db, ENTITY_TASK, [t.id for t in closed], "status", TaskStatus.done.value)
    done = {t.id: logged.get(t.id) or done_day(db, t) for t in closed}

    def answerable(r: DayAssignment) -> bool:
        if not r.user.is_active and r.work_date > left.get(r.user_id, date.min):
            return False
        return (r.task.status == TaskStatus.active
                or r.work_date <= (done.get(r.task_id) or date.min))

    return [r for r in rows if answerable(r)]
