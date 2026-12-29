"""Ставка по дням (доска #44, аудит #41, находка 6).

Новые часы получают ставку того дня, за который они записаны (rate_on), а не ту, что
действует в момент ввода. Уже записанные часы смена ставки не трогает (SPEC п.16).
"""
import threading
from datetime import date
from decimal import Decimal

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.limits import check_rate_date
from app.models import User, UserRate
from app.services.audit import log_change
from app.tz import today_local

# Ставка, действовавшая до появления истории: «с начала времён».
RATE_EPOCH = date(1970, 1, 1)
# Смена ставки читает историю и пишет в неё: два телефона — по очереди, до commit.
LOCK = threading.Lock()


def history(db: Session, user_id: int) -> list[UserRate]:
    return list(db.execute(
        select(UserRate).where(UserRate.user_id == user_id).order_by(UserRate.from_date)
    ).scalars())


def pick(rows: list[UserRate], user: User, day: date) -> Decimal:
    """Ставка человека за день по уже прочитанной истории."""
    if not rows:
        return Decimal(user.hourly_rate or 0)
    earlier = [r.rate for r in rows if r.from_date <= day]
    return Decimal(earlier[-1] if earlier else rows[0].rate)


def rate_on(db: Session, user: User, day: date) -> Decimal:
    """Ставка человека за день; 0 — ставки нет."""
    return pick(history(db, user.id), user, day)


def entered_today_from(db: Session, user_id: int) -> date | None:
    """С какого дня действует ставка, введённая сегодня (RATE_EPOCH — на все дни).

    Форма ставки показывает этот день: опечатку исправляют с той же даты. None — ставку
    сегодня не вводили.
    """
    rows = history(db, user_id)
    return rows[-1].from_date if rows and rows[-1].entered_on == today_local() else None


def _already(rows: list[UserRate], user: User, rate: Decimal, since: date) -> bool:
    """С since и так действует эта ставка: менять нечего."""
    return pick(rows, user, since) == rate and all(r.rate == rate for r in rows if r.from_date > since)


def _moves(rows: list[UserRate], user: User, rate: Decimal, since: date) -> bool:
    """«Не с того дня»: та же ставка начнётся позже."""
    return rate == Decimal(user.hourly_rate or 0) and len(rows) > 1 and rows[-1].from_date < since


def changes(db: Session, user: User, rate: Decimal, since: date) -> bool:
    """Изменит ли что-нибудь ставка с названного дня (голосовой ввод говорит «уже так»)."""
    rows = history(db, user.id)
    return _moves(rows, user, rate, since) or not _already(rows, user, rate, since)


def record_first(db: Session, user: User) -> None:
    """Ставка, с которой человека добавили: запоминаем, что её ввели сегодня. Без commit."""
    if user.hourly_rate:
        db.add(UserRate(user_id=user.id, from_date=RATE_EPOCH, rate=user.hourly_rate,
                        entered_on=today_local()))


def _log(db: Session, actor: User, user: User, rate: Decimal, since: date) -> None:
    log_change(
        db, actor_id=actor.id, entity="users", entity_id=user.id, field="hourly_rate",
        old_value=user.hourly_rate, new_value=rate,
        reason=None if since == RATE_EPOCH else f"from {since.isoformat()}",
    )
    user.hourly_rate = rate


def set_rate(db: Session, *, actor: User, user: User, rate: Decimal,
             since: date | None = None) -> None:
    """С дня since (по умолчанию — сегодня) ставка rate. Без commit; звать под LOCK.

    Первая ставка действует на все дни: часы, записанные за прошлые дни, когда ставки
    ещё не было, другой взять неоткуда. Дату не назвали, а ставку ввели сегодня же —
    это исправление опечатки: меняется число, а день, с которого ставка действует,
    остаётся. Названная дата исполняется всегда, иначе экран показывал бы одно, а
    часы считались по другому. Ставку нельзя стереть в 0 (находка 29).
    """
    today = today_local()
    moved = since is not None  # дату назвали: можно перенести начало той же ставки
    since = since or today
    check_rate_date(since)
    current = Decimal(user.hourly_rate or 0)
    rows = history(db, user.id)
    if not rate:
        if current:
            raise AppError(400, "err_rate_required")
        return
    last = rows[-1] if rows else None
    if not moved and rate != current and last is not None and last.entered_on == today:
        last.rate = rate
        _log(db, actor, user, rate, last.from_date)
        return
    if moved and _moves(rows, user, rate, since):
        # «не с того дня»: до since снова действует предыдущая ставка
        rows[-1].from_date, rows[-1].entered_on = since, today
        _log(db, actor, user, rate, since)
        return
    if _already(rows, user, rate, since):
        return
    if not rows:
        if current:
            db.add(UserRate(user_id=user.id, from_date=RATE_EPOCH, rate=current))
        else:
            since = RATE_EPOCH
    db.execute(delete(UserRate).where(
        UserRate.user_id == user.id, UserRate.from_date >= since))
    db.add(UserRate(user_id=user.id, from_date=since, rate=rate, entered_on=today))
    _log(db, actor, user, rate, since)
