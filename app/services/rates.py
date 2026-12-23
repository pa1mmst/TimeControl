"""Ставка по дням (доска #44, аудит #41, находка 6).

Новые часы получают ставку того дня, за который они записаны (rate_on), а не ту, что
действует в момент ввода. Уже записанные часы смена ставки не трогает (SPEC п.16).
"""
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


def set_rate(db: Session, *, actor: User, user: User, rate: Decimal,
             since: date | None = None) -> None:
    """С дня since (по умолчанию — сегодня) ставка rate. Без commit.

    Первая ставка действует на все дни: часы, записанные за прошлые дни, когда ставки
    ещё не было, другой взять неоткуда. Ставку нельзя стереть в 0 (находка 29).
    """
    today = today_local()
    since = since or today
    check_rate_date(since)
    current = Decimal(user.hourly_rate or 0)
    rows = history(db, user.id)
    if not rate:
        if current:
            raise AppError(400, "err_rate_required")
        return
    if pick(rows, user, since) == rate and all(
            r.rate == rate for r in rows if r.from_date > since):
        return
    if not rows:
        if current:
            db.add(UserRate(user_id=user.id, from_date=RATE_EPOCH, rate=current))
        else:
            since = RATE_EPOCH
    db.execute(delete(UserRate).where(
        UserRate.user_id == user.id, UserRate.from_date >= since))
    db.add(UserRate(user_id=user.id, from_date=since, rate=rate))
    log_change(
        db, actor_id=actor.id, entity="users", entity_id=user.id, field="hourly_rate",
        old_value=user.hourly_rate, new_value=rate,
        reason=None if since == RATE_EPOCH else f"from {since.isoformat()}",
    )
    user.hourly_rate = rate
