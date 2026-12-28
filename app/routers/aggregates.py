"""
Агрегатные read-only эндпоинты для Mini App v4.

Правила:
- только GET, ничего не пишет (даже аудит);
- деньги — Decimal (как в services/payroll.py);
- actor: подписанный initData (require_actor / require_manager_dep),
  fallback на X-Actor-Id удалён (аудит, п.1–3);
- без N+1: selectinload и агрегатные запросы.
"""
from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from app.db import get_db
from app.deps import require_actor, require_manager_dep
from app.errors import AppError
from app.models import (
    AuditLog,
    DayAssignment,
    Lang,
    PayoutStatus,
    Task,
    TaskAssignment,
    TaskGroup,
    TaskStatus,
    User,
    WorkEntry,
)
from app.services import inventory as inventory_svc
from app.services import invites as invites_svc
from app.services import payroll as payroll_service
from app.services import rates
from app.services.ended import done_day, left_days
from app.services.fields import field_names, map_link, place
from app.tz import today_local

router = APIRouter(tags=["aggregates"])

EPOCH = date(1970, 1, 1)  # "начало времён" для открытого периода
MY_PAYMENTS = 10  # сколько последних выплат и авансов видит работник


# ---------- Общий актор ----------

# Actor берётся из подписанного initData: require_actor (любой
# аутентифицированный) и require_manager_dep (руководитель) — см. app/deps.py.

# ---------- Общие помощники ----------

def _active_today_filter(q, today: date):
    """Активные задания, идущие сегодня (date_start NULL — уже идёт, date_end NULL —
    бессрочное; то же правило, что у дня руководителя, services/day._runs_on)."""
    return q.filter(
        Task.status == TaskStatus.active,
        (Task.date_start <= today) | (Task.date_start.is_(None)),
        (Task.date_end >= today) | (Task.date_end.is_(None)),
    )


def _open_period_start(db: Session, user_id: int) -> date:
    """Начало открытого периода человека: после его последнего расчёта (не было — EPOCH)."""
    return payroll_service.open_starts(db).get(user_id) or EPOCH


def _money_for(db: Session, user: User, start: date) -> dict:
    """Сколько должны человеку сейчас — тот же счёт, что «Деньги» руководителя.

    earned/advances/to_pay включают поправки задним числом внутри закрытых
    расчётов (carried — их доля в to_pay); hours — часы открытого периода.
    """
    owed = payroll_service.owed_for_user(db, user.id)
    # Всё, что отдали (или рассчитали) в последний такой день, — одной суммой;
    # «выплачено» — только если выплачено всё.
    last_day, same_day = payroll_service.last_payout_day(db, user.id)
    last_amount = sum((Decimal(p.net) for p in same_day), Decimal(0))
    unpaid = [p for p in same_day if p.status != PayoutStatus.paid]
    # Деньги уже отданы, а осталась только поправка в ноль или минус — выплаты не ждут.
    nothing_left = len(unpaid) < len(same_day) and sum(Decimal(p.net) for p in unpaid) <= 0
    last_status = PayoutStatus.paid if not unpaid or nothing_left else unpaid[0].status
    return {
        "period_start": start,
        "hours": owed["hours"],
        "earned": owed["gross"],
        "advances": owed["advances_total"],
        "to_pay": owed["net"],
        "carried": owed["carried"],
        "rate": Decimal(user.hourly_rate).quantize(Decimal("0.01")),
        "last_payout": (
            {
                "date": last_day,
                "amount": Decimal(last_amount).quantize(Decimal("0.01")),
                "status": last_status,
            }
            if same_day
            else None
        ),
    }


def _inventory(db: Session, user_id: int) -> list[dict]:
    """Что на руках: [{id, name, qty}] (доска #19: с количеством)."""
    return inventory_svc.held_by(db, user_id)


def _reporter_ids_by_task(task_ids: list[int], db: Session) -> dict[int, set[int]]:
    """task_id -> {user_id учётчиков}. Один запрос."""
    if not task_ids:
        return {}
    rows = (
        db.query(TaskGroup.task_id, TaskGroup.reporter_id)
        .filter(TaskGroup.task_id.in_(task_ids))
        .all()
    )
    result: dict[int, set[int]] = {}
    for task_id, reporter_id in rows:
        result.setdefault(task_id, set()).add(reporter_id)
    return result


def _hours_per_user_day(
    db: Session, task_ids: list[int], day: date
) -> dict[tuple[int, int], Decimal]:
    """(task_id, user_id) -> часы за указанный день. Один запрос."""
    if not task_ids:
        return {}
    rows = (
        db.query(
            WorkEntry.task_id,
            WorkEntry.user_id,
            func.coalesce(func.sum(WorkEntry.hours), 0),
        )
        .filter(WorkEntry.task_id.in_(task_ids), WorkEntry.work_date == day)
        .group_by(WorkEntry.task_id, WorkEntry.user_id)
        .all()
    )
    return {(r[0], r[1]): Decimal(r[2]) for r in rows}


# ---------- 1. Мои задания на сегодня ----------

def today_tasks(db: Session, me: User, today: date) -> list[Task]:
    """Работы на экране «Сегодня» у этого человека (и по ним же — чьё голосовое он слышит)."""
    tasks = _active_today_filter(
        db.query(Task)
        .options(
            selectinload(Task.locations),
            selectinload(Task.client),
        )
        .join(TaskAssignment, TaskAssignment.task_id == Task.id)
        .filter(TaskAssignment.user_id == me.id)
        .order_by(Task.id),
        today,
    ).all()

    # Часы за сегодня видны всегда, даже если работа уже не «идёт сегодня»
    # (закрыта, срок вышел) — иначе записанное руководителем пропадает с экрана (доска #30).
    my_task_ids = [
        tid for (tid,) in db.query(WorkEntry.task_id)
        .filter(WorkEntry.user_id == me.id, WorkEntry.work_date == today, WorkEntry.hours > 0)
        .all()
    ]
    shown = {t.id for t in tasks}
    extra_ids = [tid for tid in my_task_ids if tid not in shown]
    if extra_ids:
        tasks = sorted(
            tasks + db.query(Task)
            .options(selectinload(Task.locations))
            .filter(Task.id.in_(extra_ids))
            .all(),
            key=lambda t: t.id,
        )
    task_ids = [t.id for t in tasks]
    hours_map = _hours_per_user_day(db, task_ids, today)
    # Руководитель поставил человека на работу сегодня (доска #16): показываем
    # её (и работы, где у него уже есть часы), а не все задания, где он числится.
    # Полей за день бывает несколько (доска #57) — по порядку назначения.
    placed = [
        tid for (tid,) in db.query(DayAssignment.task_id)
        .filter(DayAssignment.work_date == today, DayAssignment.user_id == me.id)
        .order_by(DayAssignment.id)
    ]
    # Работы нет в списке (не идёт сегодня, сняли с задания) — показываем всё, как раньше,
    # чтобы экран не остался пустым.
    if placed:
        if any(t.id in placed for t in tasks):
            tasks = [t for t in tasks if t.id in placed or hours_map.get((t.id, me.id))]
            tasks.sort(key=lambda t: placed.index(t.id) if t.id in placed else len(placed))
    elif db.query(DayAssignment.id).filter(DayAssignment.work_date == today).first():
        # День уже расставлен, а этого человека не ставили (доска #27):
        # «Сегодня работы нет» (кроме работ, где часы за сегодня уже есть).
        tasks = [t for t in tasks if hours_map.get((t.id, me.id))]
    return tasks


@router.get("/api/me/today")
def me_today(
    db: Session = Depends(get_db),
    me: User = Depends(require_actor),
):
    today = today_local()
    tasks = today_tasks(db, me, today)
    task_ids = [t.id for t in tasks]
    hours_map = _hours_per_user_day(db, task_ids, today)
    reporters = _reporter_ids_by_task(task_ids, db)

    # Коллег и их часы работнику не отдаём (доска #27, владелец: «работнику не нужна
    # эта информация»; чужие данные он не видит). Заказчика, адрес и культуру тоже не
    # отдаём: только название поля, пометку и точку (доска #55).
    out = []
    for t in tasks:
        out.append({
            "id": t.id,
            "title": t.title,
            "location_names": [loc.name for loc in t.locations],
            "locations": [
                {"id": loc.id, "name": loc.name, "note": loc.note, "map_url": map_link(loc),
                 "voice": {"rev": loc.voice.rev, "seconds": loc.voice.seconds}
                 if loc.voice else None}
                for loc in t.locations
            ],
            "my_hours_today": hours_map.get((t.id, me.id), Decimal(0)),
            "is_reporter": me.id in reporters.get(t.id, set()),
        })
    return {
        "date": today,
        "tasks": out,
        "hours_today": sum((o["my_hours_today"] for o in out), Decimal(0)),
    }


# ---------- 2. Моя история ----------

@router.get("/api/me/history")
def me_history(
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    me: User = Depends(require_actor),
):
    q = (
        db.query(WorkEntry)
        .options(selectinload(WorkEntry.task).selectinload(Task.locations))
        .filter(WorkEntry.user_id == me.id)
    )
    if date_from:
        q = q.filter(WorkEntry.work_date >= date_from)
    if date_to:
        q = q.filter(WorkEntry.work_date <= date_to)
    entries = q.order_by(WorkEntry.work_date.desc(), WorkEntry.id.desc()).all()

    # corrected: есть ли audit_log по записи. Один запрос на все записи.
    ids = [e.id for e in entries]
    audit_map: dict[int, str] = {}
    first_hours: dict[int, str | None] = {}
    if ids:
        logs = (
            db.query(AuditLog)
            .filter(
                AuditLog.entity == "work_entries",
                AuditLog.entity_id.in_(ids),
                AuditLog.field == "hours",
            )
            .order_by(AuditLog.id.desc())
            .all()
        )
        for log in logs:  # первый (свежий) лог по записи — его reason
            audit_map.setdefault(log.entity_id, log.reason or "")
            first_hours[log.entity_id] = log.old_value  # последним придёт самый старый

    def _hours_was(e: WorkEntry) -> Decimal | None:
        """Сколько было записано сначала — только если сейчас не столько же."""
        old = first_hours.get(e.id)
        if old is None or Decimal(old) == Decimal(e.hours):
            return None
        return Decimal(old).quantize(Decimal("0.01"))

    names = field_names(db)
    return [
        {
            "id": e.id,
            "date": e.work_date,
            "task_id": e.task_id,
            "task_title": e.task.title if e.task else None,
            "location": place(e, names),
            "hours": Decimal(e.hours).quantize(Decimal("0.01")),
            "hours_was": _hours_was(e),
            "corrected": e.id in audit_map,
            "corrected_reason": audit_map.get(e.id),
        }
        for e in entries
    ]


# ---------- 3. Мои деньги ----------

@router.get("/api/me/money")
def me_money(
    week: date | None = None,
    db: Session = Depends(get_db),
    me: User = Depends(require_actor),
):
    start = _open_period_start(db, me.id)
    money = _money_for(db, me, start)
    # Доска #29: деньги по неделям — показанная неделя и календарь (доска #60).
    money["week"] = payroll_service.money_json(payroll_service.worker_weeks(db, me.id, week))
    money["inventory"] = _inventory(db, me.id)
    money["payments"] = _my_payments(db, me.id)
    return money


def _my_payments(db: Session, user_id: int) -> list[dict]:
    """Что отдали этому человеку (доска #43). Кто отменял, работнику не говорим."""
    items = payroll_service.given_history(db, user_id, MY_PAYMENTS)["items"]
    return payroll_service.money_json([
        {k: i[k] for k in ("kind", "amount", "date", "week", "cancelled_at")} for i in items
    ])


# ---------- 3a. Мой язык интерфейса ----------

class LangIn(BaseModel):
    lang: Lang


@router.patch("/api/me/lang")
def me_set_lang(
    body: LangIn,
    db: Session = Depends(get_db),
    me: User = Depends(require_actor),
):
    """Сохраняет язык интерфейса текущего пользователя (любой активный)."""
    me.lang = body.lang
    db.commit()
    return {"lang": body.lang.value}


# ---------- 4. Дашборд руководителя ----------

@router.get("/api/dashboard/today")
def dashboard_today(
    db: Session = Depends(get_db),
    manager: User = Depends(require_manager_dep),
):
    today = today_local()
    tasks = _active_today_filter(
        db.query(Task)
        .options(
            selectinload(Task.locations),
            selectinload(Task.assignments).selectinload(TaskAssignment.user),
            selectinload(Task.client),
        )
        .order_by(Task.id),
        today,
    ).all()

    task_ids = [t.id for t in tasks]
    hours_map = _hours_per_user_day(db, task_ids, today)
    reporters = _reporter_ids_by_task(task_ids, db)

    out_tasks = []
    workers_with_hours: set[int] = set()
    tasks_no_hours = []
    for t in tasks:
        workers = []
        task_has_hours = False
        for a in t.assignments:
            h = hours_map.get((t.id, a.user_id))
            # Деактивированный человек остаётся назначенным, но часы ему не пишут:
            # на «Сегодня» его показываем, только если часы за сегодня уже есть.
            if a.user is not None and not a.user.is_active and not (h and h > 0):
                continue
            if h is not None and h > 0:
                task_has_hours = True
                workers_with_hours.add(a.user_id)
            workers.append({
                "user_id": a.user_id,
                "name": a.user.name if a.user else f"#{a.user_id}",
                "hours_today": h,
                "is_reporter": a.user_id in reporters.get(t.id, set()),
            })
        if not task_has_hours:
            tasks_no_hours.append(t.id)
        out_tasks.append({
            "id": t.id,
            "title": t.title,
            "client_name": t.client.name if t.client else None,
            "location_names": [loc.name for loc in t.locations],
            "workers": workers,
        })

    return {
        "date": today,
        "workers_count": len(workers_with_hours),
        "hours_today": sum(
            (h for h in hours_map.values() if h > 0), Decimal(0)
        ).quantize(Decimal("0.01")),
        "tasks_no_hours": tasks_no_hours,
        "tasks": out_tasks,
    }


# ---------- 5. Матрица задания ----------

@router.get("/api/tasks/{task_id}/matrix")
def task_matrix(
    task_id: int,
    db: Session = Depends(get_db),
    manager: User = Depends(require_manager_dep),
):
    task = db.get(Task, task_id)
    if not task:
        raise AppError(404, "err_task_not_found")

    today = today_local()
    # До какого дня принимаются новые часы; None — по этой работе не принимаются.
    until = None
    if task.status == TaskStatus.active:
        until = today
    elif task.status == TaskStatus.done:
        last = done_day(db, task)
        until = min(last, today) if last else None

    entries = (
        db.query(WorkEntry.user_id, WorkEntry.work_date, WorkEntry.hours, User.name)
        .join(User, User.id == WorkEntry.user_id)
        .filter(WorkEntry.task_id == task_id)
        .all()
    )
    days: set[date] = set()
    if task.date_start:
        # Дни работы; завершённая без даты конца кончается днём завершения.
        end = min(d for d in (task.date_end, until, today) if d is not None)
        days = {task.date_start + timedelta(days=i)
                for i in range((end - task.date_start).days + 1)}
    # И каждый день, где есть часы, даже вне дат работы: они оплачиваются (доска #45).
    days |= {work_date for _, work_date, _, _ in entries}
    dates = sorted(days)

    assignments = (
        db.query(TaskAssignment)
        .options(selectinload(TaskAssignment.user))
        .filter(TaskAssignment.task_id == task_id)
        .all()
    )
    rows_map = {
        a.user_id: {"user_id": a.user_id, "name": a.user.name, "assigned": True, "cells": {}}
        for a in assignments
    }
    for user_id, _, _, name in entries:
        rows_map.setdefault(
            user_id, {"user_id": user_id, "name": name, "assigned": False, "cells": {}})
    # Пустая ячейка отключённого нажимается только за дни до отключения, а у человека
    # без назначения (старые данные) не нажимается: часы ему не создать.
    people = db.query(User).filter(User.id.in_(list(rows_map))).all()
    left = left_days(db, people)
    for u in people:
        day = left.get(u.id)
        rows_map[u.id].update(active=u.is_active, left_on=day.isoformat() if day else None)
    for r in rows_map.values():
        r["cells"] = dict.fromkeys(d.isoformat() for d in dates)
    for user_id, work_date, hours, _ in entries:
        cells = rows_map[user_id]["cells"]
        key = work_date.isoformat()
        cells[key] = Decimal(hours) + (cells[key] or 0)

    return {
        "task_id": task.id,
        "title": task.title,
        "status": task.status.value,
        "client_name": task.client.name if task.client else None,
        "location_names": [loc.name for loc in task.locations],
        "hours_until": until.isoformat() if until else None,
        "dates": [d.isoformat() for d in dates],
        "rows": list(rows_map.values()),
    }


# ---------- 6. Сводка по сотруднику ----------

@router.get("/api/users/{user_id}/summary")
def user_summary(
    user_id: int,
    week: date | None = None,
    db: Session = Depends(get_db),
    manager: User = Depends(require_manager_dep),
):
    user = db.get(User, user_id)
    if not user:
        raise AppError(404, "err_worker_not_found")

    start = _open_period_start(db, user.id)
    money = _money_for(db, user, start)
    zero = payroll_service.zero_rate_hours(db, [user.id]).get(user.id)
    rate_from = rates.entered_today_from(db, user.id)

    names = field_names(db)
    last_entries = (
        db.query(WorkEntry)
        .options(selectinload(WorkEntry.task).selectinload(Task.locations))
        .filter(WorkEntry.user_id == user.id)
        .order_by(WorkEntry.work_date.desc(), WorkEntry.id.desc())
        .limit(5)
        .all()
    )

    return {
        "id": user.id,
        "name": user.name,
        "rate": money["rate"],
        # Доска #44: нет ставки и часы, записанные по 0 € (amount None — не по чему считать)
        "rate_missing": not user.hourly_rate,
        # Ставку ввели сегодня: с какого дня она действует ("all" — на все дни), иначе None
        "rate_today_from": "all" if rate_from == rates.RATE_EPOCH else rate_from,
        "zero_hours": payroll_service.money_json(zero["hours"]) if zero else "0.00",
        "zero_amount": payroll_service.money_json(zero["amount"]) if zero else None,
        "is_active": user.is_active,
        "is_manager": user.is_manager,
        # Для карточки (доска #19): язык человека, телефон и вошёл ли он через бота
        "lang": user.lang,
        "phone": user.phone,
        "has_telegram": user.tg_id is not None,
        "invite_state": invites_svc.states(db, [user])[user.id],
        "period_start": start,
        "hours_period": money["hours"],
        "earned_period": money["earned"],
        "advances_period": money["advances"],
        "to_pay_period": money["to_pay"],
        "carried": money["carried"],
        # Неделя человека (по умолчанию текущая) и его календарь (доска #60).
        "week": payroll_service.money_json(payroll_service.worker_weeks(db, user.id, week)),
        "inventory": _inventory(db, user.id),
        "last_entries": [
            {
                "date": e.work_date,
                "task_title": e.task.title if e.task else None,
                "location": place(e, names),
                "hours": Decimal(e.hours).quantize(Decimal("0.01")),
            }
            for e in last_entries
        ],
    }
