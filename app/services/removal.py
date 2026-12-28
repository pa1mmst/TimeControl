"""
Удаление работы, созданной по ошибке (доска #65).

Удаляется только работа без единой записи часов (0 ч — тоже запись): часы — это деньги.
Уходят расстановка, назначения и связь с полем; само поле и заказчик остаются. Строка
работы остаётся с отметкой deleted_at: SQLite выдал бы её id следующей работе, и часы из
телефона, ждавшие отправки, попали бы в чужую. Всё, что пишет часы или людей по id работы,
занимает запись (access.lock_writes) и берёт работу через ended.live_task.
"""
import hashlib
import json
from datetime import UTC, datetime

from sqlalchemy import delete as sql_delete
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bot.notifications import Pending
from app.errors import AppError
from app.models import (
    DayAssignment,
    Task,
    TaskAssignment,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.services.access import lock_writes
from app.services.audit import log_change
from app.services.day import unplace
from app.services.ended import ENTITY_TASK
from app.tz import today_local


def has_hours(db: Session, task: Task) -> bool:
    return db.scalar(select(WorkEntry.id).where(WorkEntry.task_id == task.id).limit(1)) is not None


def seen(db: Session, task: Task) -> str:
    """Отпечаток того, что называет вопрос перед удалением: название, поля, кто назначен."""
    fields = db.scalars(select(TaskLocation.location_id)
                        .where(TaskLocation.task_id == task.id)
                        .order_by(TaskLocation.location_id)).all()
    people = db.scalars(select(TaskAssignment.user_id)
                        .where(TaskAssignment.task_id == task.id)
                        .order_by(TaskAssignment.user_id)).all()
    text = json.dumps([task.title, list(fields), list(people)], ensure_ascii=False)
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def delete(db: Session, *, actor: User, task_id: int, shown: str | None = None) -> dict:
    """shown — отпечаток (seen) того, о чём спросили человека."""
    lock_writes(db)  # часы с другого телефона ждут: после удаления они получат отказ
    task = db.get(Task, task_id)
    if task is None:
        raise AppError(404, "err_task_not_found")
    if task.deleted_at is not None:
        return {"ok": True}  # повтор после потерянного ответа или второй телефон
    if has_hours(db, task):
        raise AppError(409, "err_task_has_hours")
    if shown is not None and shown != seen(db, task):
        raise AppError(409, "err_job_use_changed")

    today = today_local()
    placed = db.scalars(select(DayAssignment).where(DayAssignment.task_id == task.id)
                        .order_by(DayAssignment.id)).all()
    pending = Pending(actor.id)
    for rec in placed:
        if rec.work_date >= today:  # «ехать не нужно»
            pending.watch(db, "place", rec.user_id, rec.work_date)
    for rec in placed:
        unplace(db, actor, rec)
    db.execute(sql_delete(TaskAssignment).where(TaskAssignment.task_id == task.id))
    db.execute(sql_delete(TaskLocation).where(TaskLocation.task_id == task.id))
    log_change(db, actor_id=actor.id, entity=ENTITY_TASK, entity_id=task.id,
               field="deleted", old_value=task.title, new_value=None)
    task.status = TaskStatus.cancelled  # все списки берут только active и done
    task.deleted_at = datetime.now(UTC).replace(tzinfo=None)
    db.commit()
    pending.queue()
    return {"ok": True}
