"""
Поле записанных часов (доска #50, аудит #41, находка 16).

Дневная запись часов поля не называет: работали там, где работа. Пока поля у работы не
меняли, это её сегодняшние поля. Перед тем как их поменять, прежние запоминаются на
самих часах (work_entries.job_fields), чтобы старая работа не переехала на новое поле.

Одно поле — часы его; несколько — видно, что их несколько; ни одного — «без поля».
Явно названное поле записи (location_id) главнее.
Заказчик часов — тот, чьё поле: после смены заказчика работы они остаются у прежнего.
"""
from urllib.parse import quote

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import DayAssignment, Location, Task, TaskLocation, TaskStatus, WorkEntry
from app.tz import today_local


def _parse(text: str) -> list[int]:
    return [int(x) for x in text.split(",") if x]


def _join(ids) -> str:
    return ",".join(str(i) for i in sorted(ids))


def map_link(loc: Location) -> str | None:
    """Куда ведёт «Открыть карту» (доска #55): точка; без неё — вставленная ссылка,
    а без ссылки — поиск по адресу."""
    if loc.lat is not None and loc.lon is not None:
        query = f"{loc.lat:.6f},{loc.lon:.6f}"
    elif loc.map_url:
        return loc.map_url
    elif loc.address:
        query = quote(loc.address, safe="")
    else:
        return None
    return f"https://www.google.com/maps/search/?api=1&query={query}"


def entry_fields(entry: WorkEntry) -> list[int]:
    """id полей этих часов. Задание и его поля грузит вызывающий (selectinload)."""
    return fields_of(entry.location_id, entry.job_fields, entry.task)


def fields_of(location_id: int | None, job_fields: str | None, task: Task) -> list[int]:
    """То же по значениям колонок — для сводных запросов без самих записей."""
    if location_id is not None:
        return [location_id]
    if job_fields is not None:
        return _parse(job_fields)
    return sorted(loc.id for loc in task.locations)


def field_names(db: Session) -> dict[int, str]:
    return dict(db.execute(select(Location.id, Location.name)).all())


def field_clients(db: Session) -> dict[int, int]:
    return dict(db.execute(select(Location.id, Location.client_id)).all())


def place(entry: WorkEntry, names: dict[int, str]) -> str | None:
    """Где были эти часы: поле, несколько через запятую или None."""
    return ", ".join(names[i] for i in entry_fields(entry) if i in names) or None


def client_of(entry: WorkEntry, owners: dict[int, int]) -> int:
    """id заказчика этих часов: по их полям, без полей — нынешний заказчик работы."""
    found = {owners[i] for i in entry_fields(entry) if i in owners}
    return found.pop() if len(found) == 1 else entry.task.client_id


def keep_fields(db: Session, task: Task) -> None:
    """ДО смены полей работы: записанные часы остаются на прежних. Без commit.

    Полей у работы не было — ничего не запоминаем: добавленное потом относится и к ним.
    """
    ids = db.scalars(select(TaskLocation.location_id).where(TaskLocation.task_id == task.id)).all()
    if not ids:
        return
    db.execute(update(WorkEntry).where(
        WorkEntry.task_id == task.id, WorkEntry.location_id.is_(None),
        WorkEntry.job_fields.is_(None),
    ).values(job_fields=_join(ids)))


def _remembered(db: Session, location_id: int) -> list[WorkEntry] | None:
    """Пустые записи (0 ч), которые помнят это поле; None — на поле есть часы."""
    linked = set(db.scalars(
        select(TaskLocation.task_id).where(TaskLocation.location_id == location_id)))
    found = []
    for entry in db.scalars(select(WorkEntry).where(
            (WorkEntry.location_id == location_id)
            | WorkEntry.task_id.in_(linked) | WorkEntry.job_fields.is_not(None))):
        if entry.location_id == location_id:
            return None
        if entry.location_id is not None:
            continue
        if entry.job_fields is None:
            if entry.task_id in linked and entry.hours > 0:
                return None
        elif location_id in _parse(entry.job_fields):
            if entry.hours > 0:
                return None
            found.append(entry)
    return found


def can_delete(db: Session, location_id: int) -> bool:
    """Удалить поле можно, только пока на нём нет часов."""
    return _remembered(db, location_id) is not None


def release_field(db: Session, location_id: int) -> bool:
    """Можно ли удалить поле: False — на нём есть часы.

    Если можно, убирает его из запомненных на пустых записях (0 ч): SQLite выдаёт id
    удалённых строк заново, и они не должны переехать на новое поле. Без commit.
    """
    remembered = _remembered(db, location_id)
    if remembered is None:
        return False
    for entry in remembered:
        entry.job_fields = _join(i for i in _parse(entry.job_fields) if i != location_id)
    return True


def field_use(db: Session, location_id: int) -> dict:
    """Что затронет удаление поля: активные работы на нём и сколько людей туда назначено
    сегодня. seen — отпечаток этого: с ним клиент удаляет то, о чём спросил человека."""
    jobs = db.execute(
        select(Task.id, Task.title).join(TaskLocation, TaskLocation.task_id == Task.id)
        .where(TaskLocation.location_id == location_id, Task.status == TaskStatus.active)
        .order_by(Task.title, Task.id)
    ).all()
    placed = db.execute(
        select(DayAssignment.task_id, DayAssignment.user_id).where(
            DayAssignment.work_date == today_local(),
            DayAssignment.task_id.in_([j.id for j in jobs]))
        .order_by(DayAssignment.task_id, DayAssignment.user_id)
    ).all()
    return {
        "jobs": [j.title for j in jobs],
        "people_today": len({p.user_id for p in placed}),
        "seen": ",".join([str(j.id) for j in jobs] + [f"{p.task_id}:{p.user_id}" for p in placed]),
    }
