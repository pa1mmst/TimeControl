"""
API заданий: создание, назначение людей, группы с учётчиком.
Ключевые правила из SPEC:
- задание <-> локации many-to-many (п.2, п.18);
- группа — механизм ввода, не бизнес-сущность (п.1, п.26);
- одиночки на задании = assignment с group_id = NULL (п.3, п.11);
- учётчик — назначаемая роль внутри задания, не тип сотрудника (п.13).
"""
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.bot.notifications import Pending
from app.db import get_db
from app.deps import require_actor, require_manager_dep
from app.errors import AppError
from app.models import (
    Client,
    Location,
    Task,
    TaskAssignment,
    TaskGroup,
    TaskLocation,
    TaskStatus,
    User,
    WorkEntry,
)
from app.schemas import (
    AssignmentCreate,
    AssignmentOut,
    AssignmentUpdate,
    GroupCreate,
    GroupOut,
    TaskCreate,
    TaskOut,
    TaskShortOut,
    TaskUpdate,
)
from app.services import finished as finished_jobs
from app.services import once, removal
from app.services.access import lock_writes
from app.services.audit import log_change
from app.services.ended import ENTITY_TASK, live_task
from app.services.fields import keep_fields, map_link
from app.tz import today_local

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

# Права доступа (аудит, п.1–3):
# - GET "" и GET /{task_id} — любой аутентифицированный (require_actor), но
#   работник получает только свои работы, без чужих имён и часов (доска #48);
# - всё остальное (создание/правка/назначения/группы) — руководитель
#   (require_manager_dep) — ставится параметром actor в каждой функции.


# ---------- Вспомогательные ----------

def _is_assigned(user: User):
    return Task.assignments.any(TaskAssignment.user_id == user.id)


def _set_locations(task: Task, location_ids: list[int], db: Session):
    """Полностью заменяет набор локаций задания.
    Проверяем, что локации принадлежат заказчику задания."""
    for loc_id in location_ids:
        loc = db.get(Location, loc_id)
        if not loc or loc.client_id != task.client_id:
            raise AppError(400, "err_location_foreign", id=loc_id)
    db.query(TaskLocation).filter(TaskLocation.task_id == task.id).delete()
    for loc_id in location_ids:
        db.add(TaskLocation(task_id=task.id, location_id=loc_id))


def _check_dates(date_start, date_end) -> None:
    if date_start and date_end and date_end < date_start:
        raise AppError(400, "err_date_end_before_start")


def _watch_job(db: Session, actor: User, task: Task) -> Pending:
    """Что правка задания может поменять для людей (доска #49).

    Кто сегодня или позже расставлен на это задание — «куда ехать»; черновик ещё
    никому не объявляли — всех назначенных.
    """
    pending = Pending(actor.id)
    pending.watch_jobs(db, [task.id])
    if task.status == TaskStatus.draft:
        for a in task.assignments:
            pending.watch(db, "task", a.user_id, task.id)
    return pending


def _log_task(db: Session, actor: User, task: Task, field: str, old, new) -> None:
    log_change(db, actor_id=actor.id, entity=ENTITY_TASK, entity_id=task.id,
               field=field, old_value=old, new_value=new)


def _field_ids(db: Session, task: Task) -> set[int]:
    return set(db.scalars(
        select(TaskLocation.location_id).where(TaskLocation.task_id == task.id)))


def _field_names(db: Session, ids) -> str | None:
    """Поля для журнала — названиями: снятое поле потом могут удалить."""
    names = db.scalars(select(Location.name).where(Location.id.in_(ids)).order_by(Location.id))
    return ", ".join(names) or None


# ---------- Задания ----------

@router.post("", response_model=TaskOut)
def create_task(
    data: TaskCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    # created_by из подписанного initData; поле из тела игнорируем.
    created_by = actor.id
    if not db.get(Client, data.client_id):
        raise AppError(404, "err_client_not_found")
    if not db.get(User, created_by):
        raise AppError(404, "err_author_not_found")
    _check_dates(data.date_start, data.date_end)
    if task := once.sent_before(db, data, Task):
        live_task(db, task.id)  # созданную тогда с тех пор могли удалить (доска #65)
        return TaskOut.model_validate(task).model_copy(update={"repeated": True})

    task = Task(
        title=data.title,
        description=data.description,
        client_id=data.client_id,
        date_start=data.date_start,
        date_end=data.date_end,
        status=data.status or TaskStatus.draft,
        created_by=created_by,
    )
    db.add(task)
    db.flush()  # получаем task.id до коммита, чтобы привязать локации
    _set_locations(task, data.location_ids, db)
    for user_id in dict.fromkeys(data.user_ids):
        user = db.get(User, user_id)
        if not user or not user.is_active:
            raise AppError(404, "err_worker_not_found_or_inactive")
        db.add(TaskAssignment(task_id=task.id, user_id=user_id))
    log_change(db, actor_id=actor.id, entity=ENTITY_TASK, entity_id=task.id,
               field="created", old_value=None, new_value=task.title)
    once.remember(db, data, Task, task.id)
    pending = Pending(actor.id)
    for user_id in data.user_ids:
        pending.created("task", user_id, task.id)
    if done := once.commit(db, data, Task):
        return TaskOut.model_validate(done).model_copy(update={"repeated": True})
    pending.queue()  # «новая работа» тем, кого назначили (доска #49)
    db.refresh(task)
    return task


@router.get("", response_model=list[TaskShortOut])
def list_tasks(
    status: str | None = None,
    db: Session = Depends(get_db),
    actor: User = Depends(require_actor),
):
    """Список заданий, можно фильтровать: ?status=active"""
    q = db.query(Task).filter(Task.deleted_at.is_(None)).options(
        # Без N+1: локации, назначения с user и client грузим заранее
        selectinload(Task.locations),
        selectinload(Task.assignments).selectinload(TaskAssignment.user),
        selectinload(Task.client),
    )
    if status:
        q = q.filter(Task.status == status)
    if not actor.is_manager:
        q = q.filter(_is_assigned(actor))
    tasks = q.order_by(Task.id.desc()).all()

    # hours_today: один агрегатный запрос по всем заданиям сразу
    today = today_local()
    todays = (
        db.query(WorkEntry.task_id, func.coalesce(func.sum(WorkEntry.hours), 0))
        .filter(WorkEntry.task_id.in_([t.id for t in tasks] or [0]))
        .filter(WorkEntry.work_date == today)
    )
    if not actor.is_manager:
        todays = todays.filter(WorkEntry.user_id == actor.id)
    hours_map: dict[int, Decimal] = dict(todays.group_by(WorkEntry.task_id).all())

    # Собираем dict'ы явно: from_attributes тянул бы ORM-объекты
    # (locations/assignments) в pydantic и вызвал ленивые загрузки.
    out = []
    for t in tasks:
        out.append(TaskShortOut.model_validate({
            **{c.name: getattr(t, c.name) for c in Task.__table__.columns},
            # заказчика работнику не называем (доска #55)
            "client_name": t.client.name if t.client and actor.is_manager else None,
            "location_names": [loc.name for loc in t.locations],
            "workers": [
                {
                    "user_id": a.user_id,
                    "name": a.user.name if a.user else f"#{a.user_id}",
                    # учётчик = репортер группы, в которую входит назначение
                    "is_reporter": bool(
                        a.group_id is not None
                        and any(g.reporter_id == a.user_id for g in t.groups)
                    ),
                }
                for a in t.assignments
                if actor.is_manager or a.user_id == actor.id
            ],
            "hours_today": hours_map.get(t.id, Decimal(0)),
        }))
    return out


@router.get("/finished")
def finished(
    q: str = Query("", max_length=200),
    limit: int = Query(finished_jobs.PAGE, ge=1, le=10_000),
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """«Завершённые»: новые сверху, поиск по работе, полю и заказчику, порциями."""
    return finished_jobs.finished(db, query=q, limit=limit)


@router.get("/{task_id}", response_model=TaskOut)
def get_task(
    task_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_actor),
):
    task = live_task(db, task_id)
    if actor.is_manager:
        out = TaskOut.model_validate(task)
        out.has_hours = removal.has_hours(db, task)
        out.delete_seen = removal.seen(db, task)
        return out
    out = TaskOut.model_validate(task)
    out.assignments = [a for a in out.assignments if a.user.id == actor.id]
    if not out.assignments:
        # чужая работа для работника всё равно что несуществующая
        raise AppError(404, "err_task_not_found")
    out.groups = [g for g in out.groups if g.reporter.id == actor.id]
    # От поля работнику — название, пометка и куда ехать (доска #55).
    out.locations = [
        shown.model_copy(update={
            "address": None, "place": None, "crop": None, "map_url": map_link(loc)})
        for shown, loc in zip(out.locations, task.locations, strict=True)
    ]
    return out


@router.patch("/{task_id}", response_model=TaskOut)
def update_task(
    task_id: int,
    data: TaskUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    # Руководительское действие: actor обязан быть is_manager.
    lock_writes(db)
    task = live_task(db, task_id)
    old_status = task.status
    pending = _watch_job(db, actor, task)
    payload = data.model_dump(exclude_unset=True)
    location_ids = payload.pop("location_ids", None)
    client_id = payload.get("client_id")
    moved = client_id is not None and client_id != task.client_id
    if moved:
        if not db.get(Client, client_id):
            raise AppError(404, "err_client_not_found")
        _log_task(db, actor, task, "client_id", task.client_id, client_id)
        # Поля прежнего заказчика у задания остаться не могут.
        if location_ids is None:
            location_ids = []
    if "date_start" in payload or "date_end" in payload:
        _check_dates(payload.get("date_start", task.date_start),
                     payload.get("date_end", task.date_end))
    for field, value in payload.items():
        if field in ("title", "description", "date_start", "date_end"):
            old = getattr(task, field)
            if old != value:
                _log_task(db, actor, task, field, old, value)
        setattr(task, field, value)
    if location_ids is not None:
        old = _field_ids(db, task)
        if moved or set(location_ids) != old:  # у нового заказчика прежние поля — ошибка
            keep_fields(db, task)  # записанные часы остаются на прежнем поле
            was = _field_names(db, old)
            _set_locations(task, location_ids, db)
            if set(location_ids) != old:
                _log_task(db, actor, task, "locations", was, _field_names(db, location_ids))
    reopened = old_status == TaskStatus.done and task.status == TaskStatus.active
    # Вернули в активные работу, чей конец уже прошёл: иначе в утреннем списке её нет.
    if reopened and "date_end" not in payload and task.date_end and task.date_end < today_local():
        _log_task(db, actor, task, "date_end", task.date_end, None)
        task.date_end = None
    if task.status != old_status:
        # По этому дню потом видно, за какие дни ещё пишутся часы (доска #45).
        _log_task(db, actor, task, "status", old_status.value, task.status.value)
    db.commit()
    db.refresh(task)
    if reopened:
        return task  # люди те же и задание то же: это не новое назначение
    pending.queue()  # SPEC п.21: поменялось название или поле — или задание только что открыли
    return task


@router.delete("/{task_id}")
def delete_task(
    task_id: int, seen: str | None = None,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Удалить работу, созданную по ошибке: пока в ней нет ни одной записи часов."""
    return removal.delete(db, actor=actor, task_id=task_id, shown=seen)


# ---------- Назначения людей ----------

@router.post("/{task_id}/assignments", response_model=AssignmentOut)
def assign_user(
    task_id: int,
    data: AssignmentCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    lock_writes(db)  # работу тем временем могли удалить (доска #65)
    task = live_task(db, task_id)
    user = db.get(User, data.user_id)
    if not user or not user.is_active:
        raise AppError(404, "err_worker_not_found_or_inactive")
    exists = (
        db.query(TaskAssignment)
        .filter_by(task_id=task.id, user_id=user.id)
        .first()
    )
    if exists:
        raise AppError(400, "err_worker_already_assigned")
    a = TaskAssignment(task_id=task.id, user_id=user.id)  # group_id=NULL = одиночка
    db.add(a)
    db.commit()
    db.refresh(a)
    return a


@router.patch("/{task_id}/assignments/{user_id}", response_model=AssignmentOut)
def move_assignment(
    task_id: int, user_id: int, data: AssignmentUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Переместить человека в группу (group_id) или сделать одиночкой (null)."""
    a = (
        db.query(TaskAssignment)
        .filter_by(task_id=task_id, user_id=user_id)
        .first()
    )
    if not a:
        raise AppError(404, "err_assignment_not_found")
    if data.group_id is not None:
        group = db.get(TaskGroup, data.group_id)
        if not group or group.task_id != task_id:
            raise AppError(400, "err_group_not_in_task")
    a.group_id = data.group_id
    db.commit()
    db.refresh(a)
    return a


@router.delete("/{task_id}/assignments/{user_id}")
def unassign_user(
    task_id: int, user_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    a = (
        db.query(TaskAssignment)
        .filter_by(task_id=task_id, user_id=user_id)
        .first()
    )
    if not a:
        raise AppError(404, "err_assignment_not_found")
    # Нельзя снять человека, если у него уже есть часы по заданию:
    # иначе отчёты покажут часы "ничьего" участника
    has_hours = (
        db.query(WorkEntry)
        .filter_by(task_id=task_id, user_id=user_id)
        .first()
    )
    if has_hours:
        raise AppError(400, "err_unassign_has_hours")
    # Учётчика сначала нужно заменить или распустить его группу
    is_reporter = (
        db.query(TaskGroup)
        .filter_by(task_id=task_id, reporter_id=user_id)
        .first()
    )
    if is_reporter:
        raise AppError(400, "err_unassign_is_reporter")
    db.delete(a)
    db.commit()
    return {"ok": True}


# ---------- Группы ----------

@router.post("/{task_id}/groups", response_model=GroupOut)
def create_group(
    task_id: int,
    data: GroupCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    lock_writes(db)
    task = live_task(db, task_id)
    # Учётчик автоматически считается участником группы
    member_ids = set(data.member_ids) | {data.reporter_id}
    # Все участники должны быть уже назначены на задание
    assignments = (
        db.query(TaskAssignment)
        .filter(
            TaskAssignment.task_id == task.id,
            TaskAssignment.user_id.in_(member_ids),
        )
        .all()
    )
    found_ids = {a.user_id for a in assignments}
    missing = member_ids - found_ids
    if missing:
        raise AppError(400, "err_assign_first", ids=sorted(missing))
    group = TaskGroup(task_id=task.id, reporter_id=data.reporter_id)
    db.add(group)
    db.flush()
    for a in assignments:
        a.group_id = group.id
    db.commit()
    db.refresh(group)
    return group


@router.delete("/{task_id}/groups/{group_id}")
def delete_group(
    task_id: int, group_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Распустить группу: участники остаются на задании как одиночки."""
    live_task(db, task_id)  # группу удалённой работы не трогаем: её номер не освобождаем
    group = db.get(TaskGroup, group_id)
    if not group or group.task_id != task_id:
        raise AppError(404, "err_group_not_found")
    for a in group.members:
        a.group_id = None
    db.delete(group)
    db.commit()
    return {"ok": True}
