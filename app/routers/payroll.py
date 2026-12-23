"""API денег: авансы, расчёт периода, выплаты.

Все эндпоинты — только для руководителя (аудит, п.1–3):
router-level dependency require_manager_dep; actor берётся из подписанного
initData, actor_id из тела запроса игнорируется (схемы не менялись,
чтобы не ломать фронтенд).
"""
from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.bot.notifications import Pending
from app.db import get_db
from app.deps import require_manager_dep
from app.errors import AppError
from app.limits import check_advance_date
from app.models import Advance, AuditLog, Payout, User
from app.schemas import (
    AdvanceCreate,
    AdvanceOut,
    AdvanceUpdate,
    OwedOut,
    PayoutOut,
    PayoutStatusUpdate,
    PayrollClose,
    PayrollPay,
    PayrollRow,
    WeekStartIn,
)
from app.services import payroll as payroll_service

router = APIRouter(
    prefix="/api/payroll",
    tags=["payroll"],
    dependencies=[Depends(require_manager_dep)],
)


# ---------- Авансы ----------

def _sent_before(db: Session, data: AdvanceCreate) -> AdvanceOut | None:
    """Аванс, уже записанный этой отправкой формы (ответ мог не дойти)."""
    if not data.request_id:
        return None
    a = db.query(Advance).filter(Advance.request_id == data.request_id).first()
    if a is None:
        return None
    if a.cancelled_at is not None:
        raise AppError(409, "err_advance_cancelled")
    if (a.user_id, a.amount, a.date) != (data.user_id, data.amount, data.date):
        raise AppError(409, "err_advance_resend")
    return AdvanceOut.model_validate(a).model_copy(update={"repeated": True})


@router.post("/advances", response_model=AdvanceOut)
def create_advance(
    data: AdvanceCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    if not db.get(User, data.user_id):
        raise AppError(404, "err_worker_not_found")
    if done := _sent_before(db, data):
        return done
    check_advance_date(data.date)
    payload = data.model_dump()
    # Actor из подписанного initData; поле created_by из тела игнорируем.
    payload["created_by"] = actor.id
    a = Advance(**payload)
    db.add(a)
    try:
        db.flush()
        db.add(AuditLog(
            actor_id=actor.id, entity="advances", entity_id=a.id, field="created",
            new_value=str(a.amount.quantize(payroll_service.CENT)),
        ))
        pending = Pending(actor.id)
        pending.created("advance", a.user_id, a.id)
        db.commit()
    except IntegrityError:
        # Тот же запрос пришёл дважды одновременно: второй отдаёт уже записанный.
        db.rollback()
        if done := _sent_before(db, data):
            return done
        raise
    pending.queue()
    db.refresh(a)
    return a


@router.get("/advances", response_model=list[AdvanceOut])
def list_advances(
    user_id: int | None = None,
    start: date | None = None,
    end: date | None = None,
    db: Session = Depends(get_db),
):
    q = db.query(Advance)
    if user_id:
        q = q.filter(Advance.user_id == user_id)
    if start:
        q = q.filter(Advance.date >= start)
    if end:
        q = q.filter(Advance.date <= end)
    return q.order_by(Advance.date.desc()).all()


@router.patch("/advances/{advance_id}", response_model=AdvanceOut)
def update_advance(
    advance_id: int,
    data: AdvanceUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    a = db.get(Advance, advance_id)
    if not a:
        raise AppError(404, "err_advance_not_found")
    if a.cancelled_at is not None:
        raise AppError(409, "err_advance_cancelled")
    # Аванс, уже учтённый в закрытом периоде, менять нельзя —
    # иначе payout и реальность разойдутся
    locked = (
        db.query(Payout)
        .filter(
            payroll_service.LIVE_PAYOUT,
            Payout.user_id == a.user_id,
            Payout.period_start <= a.date,
            Payout.period_end >= a.date,
        )
        .first()
    )
    if locked:
        raise AppError(400, "err_advance_in_closed")

    payload = data.model_dump(exclude_unset=True)
    payload.pop("actor_id", None)  # actor_id из тела игнорируем
    reason = payload.pop("reason", None)
    actor_id = actor.id  # actor из подписанного initData
    if payload.get("amount") is not None:  # «30» и «30.00» — в журнале одинаково
        payload["amount"] = payload["amount"].quantize(payroll_service.CENT)
    pending = Pending(actor_id)
    pending.watch(db, "advance", a.user_id, a.id)
    for field, value in payload.items():
        old = getattr(a, field)
        if str(old) != str(value):
            db.add(AuditLog(
                actor_id=actor_id, entity="advances", entity_id=a.id,
                field=field, old_value=str(old), new_value=str(value),
                reason=reason,
            ))
            setattr(a, field, value)
    db.commit()
    pending.queue()
    db.refresh(a)
    return a


@router.post("/advances/{advance_id}/cancel", response_model=AdvanceOut)
def cancel_advance(
    advance_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Отменить ошибочный аванс; повторный вызов ничего не меняет."""
    return payroll_service.cancel_advance(db, advance_id, actor.id)


@router.get("/history")
def history(
    user_id: int | None = None,
    limit: int = Query(payroll_service.HISTORY_LIMIT, ge=1, le=1000),
    db: Session = Depends(get_db),
):
    """Кому, когда и сколько отдали: выплаты и авансы, отменённые тоже."""
    return payroll_service.money_json(payroll_service.given_history(db, user_id, limit))


# ---------- Расчёт периода ----------

@router.get("/preview", response_model=list[PayrollRow])
def preview(start: date, end: date, db: Session = Depends(get_db)):
    """Таблица 'Сотрудник|Часы|Начислено|Аванс|К выплате' без сохранения."""
    return payroll_service.preview_period(db, start, end)


@router.get("/owed", response_model=OwedOut)
def owed(db: Session = Depends(get_db)):
    """Сколько должны каждому сейчас (с поправками задним числом) + последний расчёт."""
    return payroll_service.owed_overview(db)


@router.get("/weeks")
def weeks(week: date | None = None, db: Session = Depends(get_db)):
    """«Деньги» за неделю (любая дата внутри неё; по умолчанию текущая) + долг за прошлые."""
    return payroll_service.money_json(payroll_service.weekly_overview(db, week))


@router.put("/week-start")
def set_week_start(
    data: WeekStartIn,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """С какого дня недели считаем (0 — понедельник … 6 — воскресенье)."""
    return {"start_day": payroll_service.set_week_start(db, data.week_start, actor.id)}


@router.post("/close", response_model=list[PayoutOut])
def close_period(
    data: PayrollClose,
    db: Session = Depends(get_db),
):
    """Закрыть расчёт по period_end: payout каждому, кому что-то должны."""
    if data.period_start is not None and data.period_end < data.period_start:
        raise AppError(400, "err_date_end_before_start")
    return payroll_service.close_period(
        db, data.period_start, data.period_end, data.expected
    )


# ---------- Выплаты ----------

@router.post("/pay", response_model=list[PayoutOut])
def pay(
    data: PayrollPay,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Отдали деньги одному или нескольким; можно часть, остаток остаётся долгом."""
    return payroll_service.pay(db, data.amounts, data.expected, actor.id, data.week)


@router.get("/payouts", response_model=list[PayoutOut])
def list_payouts(
    user_id: int | None = None,
    status: str | None = None,
    db: Session = Depends(get_db),
):
    q = db.query(Payout)
    if user_id:
        q = q.filter(Payout.user_id == user_id)
    if status:
        q = q.filter(Payout.status == status)
    return q.order_by(Payout.id.desc()).all()


@router.post("/payouts/{payout_id}/cancel", response_model=PayoutOut)
def cancel_payout(
    payout_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Отменить ошибочную выплату; повторный вызов ничего не меняет."""
    return payroll_service.cancel_payout(db, payout_id, actor.id)


@router.patch("/payouts/{payout_id}", response_model=PayoutOut)
def update_payout_status(
    payout_id: int,
    data: PayoutStatusUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    p = db.get(Payout, payout_id)
    if not p:
        raise AppError(404, "err_payout_not_found")
    # Actor из подписанного initData; actor_id из тела игнорируем.
    effective_actor_id = actor.id
    return payroll_service.set_payout_status(db, p, data.status, effective_actor_id)
