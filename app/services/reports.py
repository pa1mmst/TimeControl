"""
Отчёты — бизнес-логика (вынесена из роутера, аудит п.14 и п.25).

Правила:
- роутер тонкий: HTTP-коды (404) поднимает он, сервис возвращает dict/None;
- N+1 закрыт: связанные task/location/user догружаются selectinload
  в тех же запросах записей (аудит, п.25);
- все деньги — Decimal, никакого float.
"""
from datetime import date

from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from app.bot.i18n import t_plain
from app.models import (
    Client,
    DayAssignment,
    Location,
    Payout,
    Task,
    TaskStatus,
    User,
    WorkEntry,
)
from app.services import payroll
from app.services.fields import entry_fields

# Общие опции загрузки: снимки связаны с task/location/user —
# без selectinload каждый доступ e.task / e.location / e.user
# давал бы отдельный SELECT (N+1).
_ENTRY_OPTIONS = (
    selectinload(WorkEntry.task).selectinload(Task.locations),
    selectinload(WorkEntry.location),
    selectinload(WorkEntry.user),
)


def _date_filter(q, start: date | None, end: date | None):
    if start:
        q = q.filter(WorkEntry.work_date >= start)
    if end:
        q = q.filter(WorkEntry.work_date <= end)
    return q


def _field_names(db: Session) -> dict[int, str]:
    return dict(db.query(Location.id, Location.name).all())


def _place(entry: WorkEntry, names: dict[int, str]) -> str | None:
    """Где были эти часы: поле, несколько через запятую или None."""
    return ", ".join(names[i] for i in entry_fields(entry) if i in names) or None


def summary_report(db: Session, start: date, end: date) -> dict:
    """Сводка за период: работы, часы и деньги; по людям, заказчикам и полям.

    Всё складывается по id: одинаковые имена — разные люди, заказчики и поля.
    """
    entries = (
        _date_filter(db.query(WorkEntry), start, end)
        .filter(WorkEntry.hours > 0)
        .options(*_ENTRY_OPTIONS).all()
    )
    # Работы периода: где были часы или кого-то на них ставили.
    job_ids = {e.task_id for e in entries} | {
        task_id for (task_id,) in db.query(DayAssignment.task_id)
        .filter(DayAssignment.work_date >= start, DayAssignment.work_date <= end).distinct()}
    statuses = [s for (s,) in db.query(Task.status).filter(Task.id.in_(job_ids))]

    clients = {c.id: c.name for c in db.query(Client)}
    names = _field_names(db)
    people: dict[int, dict] = {}
    by_client: dict[int, dict] = {}
    by_field: dict[tuple, dict] = {}
    for e in entries:
        person = people.setdefault(e.user_id, {
            "user_id": e.user_id, "name": e.user.name, "hours": 0})
        person["hours"] += e.hours
        cid = e.task.client_id
        client = by_client.setdefault(cid, {
            "client_id": cid, "name": clients.get(cid), "hours": 0})
        client["hours"] += e.hours
        ids = tuple(i for i in entry_fields(e) if i in names)
        # «без поля» — своя строка у каждого заказчика
        place = by_field.setdefault((cid, ids), {
            "ids": list(ids), "name": _place(e, names),
            "client_name": clients.get(cid), "hours": 0})
        place["hours"] += e.hours

    def ordered(rows):
        return sorted(rows, key=lambda r: ((r["name"] or "").lower(), r.get("client_name") or ""))

    money = payroll.preview_period(db, start, end)
    return {
        "start": start, "end": end,
        "jobs": {
            "total": len(statuses),
            "active": statuses.count(TaskStatus.active),
            "done": statuses.count(TaskStatus.done),
        },
        "hours": sum((e.hours for e in entries), 0),
        "gross": sum((r["gross"] for r in money), 0),
        "people": ordered(people.values()),
        "clients": ordered(by_client.values()),
        "fields": ordered(by_field.values()),
    }


def user_report(
    db: Session, user_id: int, start: date | None, end: date | None
) -> dict | None:
    """Сколько часов, за какие дни, где, сколько заработал, статус выплат."""
    user = db.get(User, user_id)
    if not user:
        return None

    q = _date_filter(
        db.query(WorkEntry).filter(WorkEntry.user_id == user_id),
        start, end,
    )
    entries = (
        q.options(*_ENTRY_OPTIONS).order_by(WorkEntry.work_date).all()
    )

    names = _field_names(db)
    days = [{
        "date": e.work_date,
        "task_id": e.task_id,
        "task": e.task.title,
        "location": _place(e, names),
        "hours": e.hours,
        "amount": e.hours * e.rate_snapshot,
    } for e in entries]

    payouts = [{
        "period": f"{p.period_start} — {p.period_end}",
        "net": p.net,
        "status": p.status,
    } for p in db.query(Payout)
        .filter(Payout.user_id == user_id, Payout.cancelled_at.is_(None))
        .order_by(Payout.period_start).all()]

    return {
        "user": {"id": user.id, "name": user.name},
        "total_hours": sum((e.hours for e in entries), 0),
        "total_earned": sum((e.hours * e.rate_snapshot for e in entries), 0),
        "days": days,
        "payouts": payouts,
    }


def task_report(db: Session, task_id: int) -> dict | None:
    """Кто назначен, группы/учётчики, часы по людям и всего (SPEC п.11)."""
    task = db.get(Task, task_id)
    if not task:
        return None

    per_user = (
        db.query(User.id, User.name, func.sum(WorkEntry.hours).label("hours"))
        .join(WorkEntry, WorkEntry.user_id == User.id)
        .filter(WorkEntry.task_id == task_id)
        .group_by(User.id, User.name)
        .all()
    )
    return {
        "task": {"id": task.id, "title": task.title, "status": task.status},
        "client": task.client.name,
        "locations": [loc.name for loc in task.locations],
        "groups": [{
            "group_id": g.id,
            "reporter": g.reporter.name,
            "members": [m.user.name for m in g.members],
        } for g in task.groups],
        "assigned": [{
            "user_id": a.user_id,
            "name": a.user.name,
            "solo": a.group_id is None,
        } for a in task.assignments],
        "hours_by_user": [
            {"user_id": r.id, "name": r.name, "hours": r.hours}
            for r in per_user
        ],
        "total_hours": sum((r.hours for r in per_user), 0),
    }


def _hours_by_person(entries: list[WorkEntry]) -> list[dict]:
    rows: dict[int, dict] = {}
    for e in entries:
        row = rows.setdefault(e.user_id, {"user_id": e.user_id, "name": e.user.name, "hours": 0})
        row["hours"] += e.hours
    return sorted(rows.values(), key=lambda r: r["name"].lower())


def location_report(
    db: Session, location_id: int, start: date | None, end: date | None
) -> dict | None:
    """Какие задания, какие люди, сколько часов на этом месте.

    Только часы, про которые известно, что они здесь: записи с несколькими полями сюда
    не входят.
    """
    loc = db.get(Location, location_id)
    if not loc:
        return None

    q = _date_filter(
        db.query(WorkEntry).join(Task, WorkEntry.task_id == Task.id)
        .filter(Task.client_id == loc.client_id),
        start, end,
    )
    entries = [e for e in q.options(*_ENTRY_OPTIONS).all()
               if entry_fields(e) == [location_id]]

    return {
        "location": {
            "id": loc.id, "name": loc.name, "client": loc.client.name,
        },
        "tasks": sorted({e.task.title for e in entries}),
        "hours_by_user": _hours_by_person(entries),
        "total_hours": sum((e.hours for e in entries), 0),
    }


def client_report(
    db: Session, client_id: int, start: date | None, end: date | None, lang=None
) -> dict | None:
    """Все локации, задания, люди и общее число часов заказчика (SPEC п.18)."""
    client = db.get(Client, client_id)
    if not client:
        return None

    # Часы цепляем через задание: у записи может не быть локации,
    # но задание всегда принадлежит заказчику
    q = _date_filter(
        db.query(WorkEntry).join(Task, WorkEntry.task_id == Task.id)
        .filter(Task.client_id == client_id),
        start, end,
    )
    entries = q.options(*_ENTRY_OPTIONS).all()
    names = _field_names(db)
    places: dict[tuple, dict] = {}
    for e in entries:
        ids = tuple(i for i in entry_fields(e) if i in names)
        row = places.setdefault(ids, {
            "ids": list(ids), "name": _place(e, names) or t_plain(lang, "no_location"),
            "hours": 0})
        row["hours"] += e.hours

    return {
        "client": {"id": client.id, "name": client.name},
        "locations": [loc.name for loc in client.locations],
        "tasks": [
            {"id": t.id, "title": t.title, "status": t.status}
            for t in db.query(Task).filter(Task.client_id == client_id).all()
        ],
        "workers": _hours_by_person(entries),
        "hours_by_location": sorted(places.values(), key=lambda r: r["name"].lower()),
        "total_hours": sum((e.hours for e in entries), 0),
    }
