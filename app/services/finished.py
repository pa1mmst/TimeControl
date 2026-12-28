"""
«Завершённые работы» (доска #65): когда там работали, на каком поле, новые сверху, с
поиском и порциями.

Дата карточки — дни, когда на работе записаны часы (больше 0). Часов нет — дни, на
которые туда расставляли людей; не расставляли — начало работы, а без него день, когда
её завели. Поле и заказчик — те, где записаны часы (доска #50): у работы их могли потом
сменить. Только чтение.
"""
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models import Client, DayAssignment, Task, TaskAssignment, TaskStatus, User, WorkEntry
from app.services.ended import local_date
from app.services.fields import field_clients, field_names, fields_of

PAGE = 30


def _done(column):
    return column.in_(select(Task.id).where(
        Task.status == TaskStatus.done, Task.deleted_at.is_(None)))


def finished(db: Session, *, query: str = "", limit: int = PAGE) -> dict:
    """{items, total}: первые limit работ из подходящих под поиск (все слова, без учёта
    регистра, в названии, поле или заказчике) и сколько их всего."""
    tasks = db.scalars(select(Task).options(selectinload(Task.locations))
                       .where(_done(Task.id))).all()
    by_id = {t.id: t for t in tasks}
    names, owners = field_names(db), field_clients(db)
    clients = dict(db.execute(select(Client.id, Client.name)).all())

    # По строке на (работа, поле записи): этого хватает и для дат, и для поля.
    worked: dict[int, list] = {}
    for row in db.execute(
            select(WorkEntry.task_id, WorkEntry.location_id, WorkEntry.job_fields,
                   func.min(WorkEntry.work_date).label("first"),
                   func.max(WorkEntry.work_date).label("last"))
            .where(_done(WorkEntry.task_id), WorkEntry.hours > 0)
            .group_by(WorkEntry.task_id, WorkEntry.location_id, WorkEntry.job_fields)):
        worked.setdefault(row.task_id, []).append(row)
    placed = {task_id: (first, last) for task_id, first, last in db.execute(
        select(DayAssignment.task_id, func.min(DayAssignment.work_date),
               func.max(DayAssignment.work_date))
        .where(_done(DayAssignment.task_id)).group_by(DayAssignment.task_id))}

    words = query.casefold().split()
    found: list[tuple[date, date, int, dict]] = []
    for task in by_id.values():
        rows = worked.get(task.id)
        if rows:
            kind, first, last = "worked", min(r.first for r in rows), max(r.last for r in rows)
        elif task.id in placed:
            kind, (first, last) = "placed", placed[task.id]
        else:
            kind = "created"
            first = last = task.date_start or local_date(task.created_at)

        field_ids: set[int] = set()
        client_ids: set[int] = set()
        for r in rows or ():
            ids = fields_of(r.location_id, r.job_fields, task)
            field_ids.update(ids)
            of_fields = {owners[i] for i in ids if i in owners}
            client_ids.update(of_fields or {task.client_id})
        if not rows:
            field_ids = {loc.id for loc in task.locations}
            client_ids = {task.client_id}
        fields = [names[i] for i in sorted(field_ids) if i in names]
        client = ", ".join(clients[i] for i in sorted(client_ids) if i in clients)

        text = " ".join([task.title, client, *fields]).casefold()
        if all(w in text for w in words):
            found.append((last, first, task.id, {
                "id": task.id, "title": task.title, "status": task.status.value,
                "client_name": client or None, "location_names": fields,
                "date_from": first, "date_to": last, "date_kind": kind,
            }))

    found.sort(key=lambda x: x[:3], reverse=True)
    items = [x[3] for x in found[:limit]]
    people: dict[int, list] = {}
    for task_id, user_id, name in db.execute(
            select(TaskAssignment.task_id, User.id, User.name)
            .join(User, User.id == TaskAssignment.user_id)
            .where(TaskAssignment.task_id.in_([i["id"] for i in items]))
            .order_by(TaskAssignment.id)):
        people.setdefault(task_id, []).append({"user_id": user_id, "name": name})
    for item in items:
        item["workers"] = people.get(item["id"], [])
    return {"items": items, "total": len(found)}
