"""
Расчёт зарплаты (SPEC п.17).
Правила:
- начислено = сумма hours * rate_snapshot из work_entries —
  история ставок не плывёт при смене ставки (SPEC п.16);
- все деньги — Decimal, никакого float;
- закрытие расчёта ФИКСИРУЕТ числа в payouts: строки payouts не меняются;
- «должны сейчас» — счёт (ledger), а не окно дат: все начисления − все авансы −
  то, что уже закрыли прошлые расчёты. Поэтому часы и авансы, записанные или
  исправленные задним числом внутри уже закрытого расчёта, попадают в следующий
  расчёт (решение владельца 10.12.2026, доска #11, разбор п. 9). Схема не меняется.
- «нижняя граница» счёта — начало самого первого закрытого расчёта: записи до неё
  в счёт не входят, как и раньше (их никогда не рассчитывали). Если первой в истории
  была выплата по человеку, а не расчёт, границы нет: считается всё;
- платить можно каждому по отдельности, в том числе часть суммы (доска #27): выплата —
  это payout «отдано N», остаток остаётся долгом. Открытый период у каждого свой.
"""
import threading
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models import (
    Advance,
    AuditLog,
    Payout,
    PayoutStatus,
    User,
    WorkEntry,
)
from app.tz import TZ, today_local

CENT = Decimal("0.01")
ZERO = Decimal("0.00")
# Метка в журнале: payout записан выплатой по человеку, а не общим расчётом.
PAYMENT_FIELD = "payment"


def _q(x) -> Decimal:
    """Приводит любое число к Decimal с 2 знаками."""
    return Decimal(x or 0).quantize(CENT)


def preview_period(db: Session, start: date, end: date) -> list[dict]:
    """Отчёт за даты [start, end] БЕЗ сохранения: часы, начислено, авансы в эти даты."""
    work = (
        db.query(
            WorkEntry.user_id,
            func.sum(WorkEntry.hours).label("hours"),
            func.sum(WorkEntry.hours * WorkEntry.rate_snapshot).label("gross"),
        )
        .filter(WorkEntry.work_date >= start, WorkEntry.work_date <= end)
        .group_by(WorkEntry.user_id)
        .all()
    )
    advances = dict(
        db.query(Advance.user_id, func.sum(Advance.amount))
        .filter(Advance.date >= start, Advance.date <= end)
        .group_by(Advance.user_id)
        .all()
    )
    work_map = {w.user_id: w for w in work}
    user_ids = set(work_map) | set(advances)
    users = {
        u.id: u for u in db.query(User).filter(User.id.in_(user_ids)).all()
    }

    rows = []
    for uid in sorted(user_ids):
        w = work_map.get(uid)
        gross = _q(w.gross if w else 0)
        adv = _q(advances.get(uid, 0))
        rows.append({
            "user_id": uid,
            "name": users[uid].name if uid in users else "?",
            "hours": _q(w.hours if w else 0),
            "gross": gross,
            "advances_total": adv,
            "net": _q(gross - adv),
        })
    return rows


# ---------- Счёт «должны сейчас» ----------

def last_close_end(db: Session) -> date | None:
    """Конец последнего закрытого расчёта (по всем людям)."""
    return db.query(func.max(Payout.period_end)).scalar()


def ledger_floor(db: Session) -> date | None:
    """Начало самого первого закрытого расчёта: раньше этой даты счёт не ведётся.

    None — расчётов не было или счёт открыла выплата по человеку (доска #27): тогда
    ничего «уже посчитанного» нет, и часы задним числом не должны пропадать.
    """
    first_id = db.query(func.min(Payout.id)).scalar()
    opened_by_payment = db.query(AuditLog.id).filter(
        AuditLog.entity == "payouts", AuditLog.field == PAYMENT_FIELD,
        AuditLog.entity_id == first_id,
    ).first()
    if opened_by_payment:
        return None
    return db.query(func.min(Payout.period_start)).scalar()


def open_starts(db: Session) -> dict[int, date]:
    """Начало открытого периода каждого: день после его последнего расчёта или выплаты."""
    rows = (db.query(Payout.user_id, func.max(Payout.period_end))
            .group_by(Payout.user_id).all())
    return {uid: end + timedelta(days=1) for uid, end in rows}


def owed_by_user(
    db: Session, through: date, user_ids: list[int] | None = None
) -> dict[int, dict]:
    """Сколько должны каждому по дату through включительно.

    gross/advances_total/net — всё, что ещё не закрыто ни одним расчётом,
    в том числе поправки задним числом внутри закрытых расчётов;
    hours — часы открытого периода (после последнего расчёта);
    carried — часть net, которая пришла из уже закрытых расчётов (поправки).
    """
    floor = ledger_floor(db)

    def scoped(q, col_user, col_date):
        q = q.filter(col_date <= through)
        if floor is not None:
            q = q.filter(col_date >= floor)
        if user_ids is not None:
            q = q.filter(col_user.in_(user_ids))
        return q

    gross_all = dict(
        scoped(db.query(
            WorkEntry.user_id, func.sum(WorkEntry.hours * WorkEntry.rate_snapshot)),
            WorkEntry.user_id, WorkEntry.work_date)
        .group_by(WorkEntry.user_id).all()
    )
    adv_all = dict(
        scoped(db.query(Advance.user_id, func.sum(Advance.amount)),
               Advance.user_id, Advance.date)
        .group_by(Advance.user_id).all()
    )
    # Открытый период: только даты после последнего расчёта этого человека.
    last = (db.query(Payout.user_id.label("uid"), func.max(Payout.period_end).label("end"))
            .group_by(Payout.user_id).subquery())

    def opened(q, col_user, col_date):
        return q.outerjoin(last, last.c.uid == col_user).filter(
            or_(last.c.end.is_(None), col_date > last.c.end))

    oq = db.query(
        WorkEntry.user_id,
        func.sum(WorkEntry.hours).label("hours"),
        func.sum(WorkEntry.hours * WorkEntry.rate_snapshot).label("gross"),
    )
    oq = scoped(oq, WorkEntry.user_id, WorkEntry.work_date)
    aq = scoped(db.query(Advance.user_id, func.sum(Advance.amount)),
                Advance.user_id, Advance.date)
    oq = opened(oq, WorkEntry.user_id, WorkEntry.work_date)
    aq = opened(aq, Advance.user_id, Advance.date)
    open_work = {r.user_id: r for r in oq.group_by(WorkEntry.user_id).all()}
    open_adv = dict(aq.group_by(Advance.user_id).all())

    pq = db.query(
        Payout.user_id,
        func.sum(Payout.gross).label("gross"),
        func.sum(Payout.advances_total).label("adv"),
    )
    if user_ids is not None:
        pq = pq.filter(Payout.user_id.in_(user_ids))
    paid = {r.user_id: r for r in pq.group_by(Payout.user_id).all()}

    result = {}
    for uid in set(gross_all) | set(adv_all) | set(paid):
        p = paid.get(uid)
        gross = _q(gross_all.get(uid)) - _q(p.gross if p else 0)
        adv = _q(adv_all.get(uid)) - _q(p.adv if p else 0)
        ow = open_work.get(uid)
        open_net = _q(ow.gross if ow else 0) - _q(open_adv.get(uid))
        net = gross - adv
        result[uid] = {
            "hours": _q(ow.hours if ow else 0),
            "gross": _q(gross),
            "advances_total": _q(adv),
            "net": _q(net),
            "carried": _q(net - open_net),
            "has_hours": bool(ow and ow.hours),
        }
    return result


def _empty_owed() -> dict:
    return {"hours": ZERO, "gross": ZERO, "advances_total": ZERO, "net": ZERO,
            "carried": ZERO, "has_hours": False}


def owed_for_user(db: Session, user_id: int, through: date | None = None) -> dict:
    through = through or today_local()
    return owed_by_user(db, through, [user_id]).get(user_id, _empty_owed())


def _is_open(row: dict) -> bool:
    """Есть что закрывать: деньги или часы (часы при ставке 0 тоже закрываются)."""
    return bool(row["gross"] or row["advances_total"] or row["has_hours"])


def owed_overview(db: Session) -> dict:
    """Экран «Деньги» руководителя: кому сколько должны сейчас + последний расчёт."""
    today = today_local()
    owed = owed_by_user(db, today)
    # Активные люди — всегда в списке (аванс можно выдать и без часов);
    # неактивные — только если им что-то должны.
    users = db.query(User).order_by(User.name).all()
    rows = []
    for u in users:
        r = owed.get(u.id)
        if r is None and not u.is_active:
            continue
        r = r or _empty_owed()
        if not u.is_active and not _is_open(r) and not r["net"]:
            continue
        rows.append({
            "user_id": u.id,
            "name": u.name,
            "is_active": u.is_active,
            "rate": _q(u.hourly_rate),
            **{k: r[k] for k in ("hours", "gross", "advances_total", "net", "carried")},
            "open": _is_open(r),
        })
    totals = {
        k: _q(sum((r[k] for r in rows), ZERO))
        for k in ("hours", "gross", "advances_total", "net", "carried")
    }
    last_end = last_close_end(db)
    day, same_day = last_payout_day(db)
    last_close = None
    if day is not None:
        net = sum((Decimal(p.net) for p in same_day), ZERO)
        last_close = {"date": day, "count": len(same_day), "net": _q(net)}
    # Подпись периода: самый ранний открытый среди тех, кому что-то должны.
    period_start = None
    if last_end is not None:
        floor = ledger_floor(db) or _earliest_date(db) or last_end
        starts = open_starts(db)
        owing = [starts.get(r["user_id"], floor) for r in rows if r["open"]]
        period_start = min(owing) if owing else last_end + timedelta(days=1)
    return {
        "period_start": period_start,
        "today": today,
        "rows": rows,
        "totals": totals,
        "last_close": last_close,
        "unpaid": unpaid_payouts(db),
    }


def last_payout_day(db: Session, user_id: int | None = None) -> tuple[date | None, list[Payout]]:
    """Последняя выдача или расчёт и все payouts того же дня.

    День выплаты — когда отдали деньги (её period_end бывает раньше), день общего
    расчёта — его period_end. Группировать по period_end нельзя: выданное за один
    раз разошлось бы по разным дням (доска #27).
    """
    payments = set(db.scalars(
        select(AuditLog.entity_id)
        .where(AuditLog.entity == "payouts", AuditLog.field == PAYMENT_FIELD)
    ))
    q = db.query(Payout)
    if user_id is not None:
        q = q.filter(Payout.user_id == user_id)
    days = [(p.paid_at.date() if p.id in payments and p.paid_at else p.period_end, p)
            for p in q.order_by(Payout.id)]
    if not days:
        return None, []
    last = max(day for day, _ in days)
    return last, [p for day, p in days if day == last]


def unpaid_payouts(db: Session) -> list[dict]:
    """Расчёт закрыт, а деньги ещё не отданы: по человеку и дню расчёта.

    Два расчёта в один день (второй — поправки) — одна сумма, как на экране
    работника. Ноль и минус отдавать нечего.

    До доски #27 отметить выплату было нечем, и все старые расчёты числятся
    невыплаченными. Чтобы по ним не заплатили второй раз, показываем последний
    расчёт и всё, начиная с самого раннего, где «Выплачено» уже нажимали.
    """
    # Выплаты по человеку сюда не считаются: иначе первая же из них спрятала бы
    # неотданные деньги прошлого общего расчёта.
    closes = Payout.id.notin_(
        db.query(AuditLog.entity_id)
        .filter(AuditLog.entity == "payouts", AuditLog.field == PAYMENT_FIELD)
    )
    last_end = db.query(func.max(Payout.period_end)).filter(closes).scalar()
    if last_end is None:
        return []
    first_marked = (
        db.query(func.min(Payout.period_end))
        .filter(Payout.status == PayoutStatus.paid, closes)
        .scalar()
    )
    found = (
        db.query(Payout, User.name)
        .join(User, User.id == Payout.user_id)
        .filter(
            Payout.status != PayoutStatus.paid,
            Payout.period_end >= min(first_marked or last_end, last_end),
        )
        .order_by(Payout.period_end.desc(), User.name, Payout.id)
        .all()
    )
    groups: dict[tuple[int, date], dict] = {}
    for p, name in found:
        g = groups.setdefault((p.user_id, p.period_end), {
            "user_id": p.user_id, "name": name, "date": p.period_end, "net": ZERO, "ids": [],
        })
        g["net"] += Decimal(p.net)
        g["ids"].append(p.id)
    return [{**g, "net": _q(g["net"])} for g in groups.values() if g["net"] > 0]


# Закрытие расчёта — одно за раз: проверка «что закрывать» и запись payouts
# не должны перемежаться с другим закрытием (двойное нажатие, два телефона).
_CLOSE_LOCK = threading.Lock()


def close_period(
    db: Session, start: date | None, end: date,
    expected: dict[int, Decimal] | None = None,
) -> list[Payout]:
    """Закрывает расчёт по дату end: каждому, у кого что-то не закрыто, — payout.

    В payout попадает всё, что должны по end включительно, в том числе поправки
    задним числом внутри прошлых расчётов. end позже сегодняшнего дня обрезается
    до сегодня: будущие дни не закрываем.

    expected — {user_id: должны сейчас}, что руководитель видел и подтвердил.
    Если суммы или люди успели измениться (записали часы, пришла офлайн-очередь,
    закрыли с другого телефона), — 409, а не молча другой расчёт.
    """
    with _CLOSE_LOCK:
        return _close_period_locked(db, start, end, expected)


def _close_period_locked(
    db: Session, start: date | None, end: date, expected: dict[int, Decimal] | None
) -> list[Payout]:
    end = min(end, today_local())
    if start is not None and start > end:
        raise AppError(400, "err_date_end_before_start")

    # Защита от двойного закрытия: явный период не должен пересекаться
    # с закрытыми, а конец — быть раньше уже закрытого расчёта.
    flt = Payout.period_end > end
    if start is not None:
        flt = flt | ((Payout.period_start <= end) & (Payout.period_end >= start))
    overlapping = db.query(Payout).filter(flt).all()
    if overlapping:
        busy = sorted({p.user_id for p in overlapping})
        names = [u.name for u in
                 db.query(User).filter(User.id.in_(busy)).order_by(User.name)]
        raise AppError(400, "err_period_overlap", names=", ".join(names))

    # Явный period_start (так закрывал прежний экран «Деньги»): закрыть можно, только
    # если раньше него ничего не осталось открытым. Иначе расчёт забрал бы и то,
    # чего руководитель на экране не видел.
    if start is not None and start > date.min and any(
        _is_open(r) for r in owed_by_user(db, start - timedelta(days=1)).values()
    ):
        raise AppError(409, "err_close_stale")

    owed = {uid: r for uid, r in owed_by_user(db, end).items() if _is_open(r)}
    if expected is not None and (
        {uid: _q(v) for uid, v in expected.items()}
        != {uid: r["net"] for uid, r in owed.items()}
    ):
        raise AppError(409, "err_close_stale")
    if not owed:
        raise AppError(400, "err_nothing_to_close")

    starts = open_starts(db)
    floor = ledger_floor(db)
    payouts = []
    for uid in sorted(owed):
        r = owed[uid]
        p_start = start or starts.get(uid) or floor or _first_date(db, uid, end)
        p = Payout(
            user_id=uid,
            period_start=min(p_start, end),
            period_end=end,
            gross=r["gross"],
            advances_total=r["advances_total"],
            net=r["net"],
            status=PayoutStatus.accrued,
        )
        db.add(p)
        payouts.append(p)
    db.commit()
    for p in payouts:
        db.refresh(p)
    return payouts


def pay(
    db: Session, amounts: dict[int, Decimal], expected: dict[int, Decimal], actor_id: int
) -> list[Payout]:
    """Отдали деньги: каждому из amounts записывается выплата, остаток остаётся долгом.

    expected — {user_id: «должны сейчас»}, что руководитель видел. Если сумма уже
    другая (двойное нажатие, второй телефон, новые часы) — 409 и ничего не пишется.
    Отдать можно не больше долга и больше нуля.
    """
    with _CLOSE_LOCK:
        today = today_local()
        if not amounts or set(amounts) != set(expected):
            raise AppError(400, "err_nothing_to_close")
        owed = owed_by_user(db, today, list(amounts))
        if any(uid not in owed or owed[uid]["net"] != _q(expected[uid]) for uid in amounts):
            raise AppError(409, "err_close_stale")
        if any(not ZERO < _q(v) <= owed[uid]["net"] for uid, v in amounts.items()):
            raise AppError(400, "err_pay_amount")

        # Начало периода первой выплаты — с самой ранней записи вообще: это только
        # подпись, границу счёта выплата не задаёт (см. ledger_floor).
        floor = ledger_floor(db) or _earliest_date(db) or today
        starts = open_starts(db)
        paid_at = datetime.now(TZ).replace(tzinfo=None)
        payouts = []
        for uid in sorted(amounts):
            amount = _q(amounts[uid])
            advances = owed[uid]["advances_total"]
            end = _payment_end(db, uid, today, starts.get(uid))
            p = Payout(
                user_id=uid,
                period_start=min(starts.get(uid, floor), end),
                period_end=end,
                # Авансы учтены целиком, из заработка — столько, чтобы net был «отдано».
                gross=advances + amount,
                advances_total=advances,
                net=amount,
                status=PayoutStatus.paid,
                paid_at=paid_at,
            )
            db.add(p)
            payouts.append(p)
        db.flush()
        for p in payouts:
            db.add(AuditLog(
                actor_id=actor_id, entity="payouts", entity_id=p.id, field=PAYMENT_FIELD,
                old_value=str(owed[p.user_id]["net"]), new_value=str(p.net),
            ))
        db.commit()
        for p in payouts:
            db.refresh(p)
        return payouts


def _payment_end(db: Session, user_id: int, today: date, open_start: date | None) -> date:
    """По какой день выплата закрывает период человека.

    Сегодня — только если за сегодня уже есть его часы или аванс. Иначе вчера: часы,
    которые руководитель запишет вечером, после выплаты, должны остаться часами
    нового периода, а не «поправкой с прошлого». Назад период не двигается.
    """
    for model, day in ((WorkEntry, WorkEntry.work_date), (Advance, Advance.date)):
        if db.query(model.id).filter(model.user_id == user_id, day == today).first():
            return today
    yesterday = today - timedelta(days=1)
    return max(yesterday, open_start - timedelta(days=1)) if open_start else yesterday


def _earliest_date(db: Session) -> date | None:
    """Самая ранняя дата часов или аванса вообще."""
    dates = [d for d in (db.query(func.min(WorkEntry.work_date)).scalar(),
                         db.query(func.min(Advance.date)).scalar()) if d is not None]
    return min(dates) if dates else None


def _first_date(db: Session, user_id: int, end: date) -> date:
    """Первая дата часов или аванса человека — начало его первого расчёта."""
    w = (db.query(func.min(WorkEntry.work_date))
         .filter(WorkEntry.user_id == user_id).scalar())
    a = db.query(func.min(Advance.date)).filter(Advance.user_id == user_id).scalar()
    dates = [d for d in (w, a) if d is not None]
    return min(dates) if dates else end


def set_payout_status(
    db: Session, payout: Payout, new_status: PayoutStatus, actor_id: int
) -> Payout:
    """Смена статуса выплаты — всегда через аудит (SPEC п.25).

    Повторное нажатие или второй телефон ничего не меняют: статус переводится
    условным UPDATE, и в журнал пишет только тот, кто его перевёл.
    """
    old = payout.status
    if old == new_status:
        return payout
    changed = (
        db.query(Payout)
        .filter(Payout.id == payout.id, Payout.status == old)
        .update({
            Payout.status: new_status,
            Payout.paid_at: datetime.now() if new_status == PayoutStatus.paid else None,
        }, synchronize_session=False)
    )
    if changed:
        db.add(AuditLog(
            actor_id=actor_id,
            entity="payouts",
            entity_id=payout.id,
            field="status",
            old_value=old.value,
            new_value=new_status.value,
        ))
    db.commit()
    db.refresh(payout)
    return payout
