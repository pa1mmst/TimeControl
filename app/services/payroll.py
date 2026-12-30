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
- расчёт по неделям (доска #29): неделя — не запись в базе, а разбивка этого же счёта.
  Итог недели = заработано − авансы; выданное закрывает недели от старых к новым;
  сумма остатков по неделям (минус «выдано вперёд») равна «должны сейчас» из счёта;
- выплата за выбранную неделю (доска #32) помнит её начало (payouts.for_week) и сначала
  гасит эту неделю; лишнее и выплаты без недели идут по-прежнему от старых к новым;
- платить можно каждому по отдельности, в том числе часть суммы (доска #27): выплата —
  это payout «отдано N», остаток остаётся долгом. Открытый период у каждого свой;
- ошибочную выплату или аванс отменяют (доска #43): строка остаётся с cancelled_at и
  cancelled_by, но не входит ни в одну сумму (LIVE_PAYOUT, LIVE_ADVANCE).
"""
import threading
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import Numeric, case, func, or_, select, type_coerce
from sqlalchemy.orm import Session, joinedload

from app.bot.notifications import Pending
from app.errors import AppError
from app.models import (
    Advance,
    AuditLog,
    Payout,
    PayoutStatus,
    Setting,
    Task,
    User,
    WorkEntry,
)
from app.schemas import PayrollPay
from app.services import once, rates
from app.services.audit import log_change
from app.services.fields import field_names, place
from app.services.forgotten import without_hours
from app.tz import TZ, today_local

CENT = Decimal("0.01")
ZERO = Decimal("0.00")
# Копейки округления у оплаченной недели: счёт округляет общий итог, а не каждую неделю,
# и после новых часов в других неделях её доля может сдвинуться на 1–2 копейки.
ROUNDING_DUST = Decimal("0.02")
# Метка в журнале: payout записан выплатой по человеку, а не общим расчётом.
PAYMENT_FIELD = "payment"
# Неотменённые записи: только они участвуют в суммах (доска #43).
LIVE_PAYOUT = Payout.cancelled_at.is_(None)
LIVE_ADVANCE = Advance.cancelled_at.is_(None)


def _q(x) -> Decimal:
    """Приводит любое число к Decimal с 2 знаками."""
    return Decimal(x or 0).quantize(CENT)


def preview_period(db: Session, start: date, end: date) -> list[dict]:
    """Отчёт за даты [start, end]: часы, начислено, авансы и отданное в эти даты и долг.

    «Должны сейчас» — тот же счёт, что «Деньги», а не «начислено − авансы» за даты:
    то, что уже отдано, не должно выглядеть неоплаченным (доска #43). Кому должны,
    виден в отчёте и без записей за эти даты.
    """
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
        .filter(LIVE_ADVANCE, Advance.date >= start, Advance.date <= end)
        .group_by(Advance.user_id)
        .all()
    )
    paid: dict[int, Decimal] = {}
    for given, amount in _given(db):
        if given[0].cancelled_at is None and start <= _given_day(given) <= end:
            paid[given[0].user_id] = paid.get(given[0].user_id, ZERO) + amount
    owed = {uid: r["net"] for uid, r in owed_by_user(db, today_local()).items() if r["net"]}
    work_map = {w.user_id: w for w in work}
    user_ids = set(work_map) | set(advances) | set(paid) | set(owed)
    users = {
        u.id: u for u in db.query(User).filter(User.id.in_(user_ids)).all()
    }

    rows = []
    for uid in sorted(user_ids):
        w = work_map.get(uid)
        rows.append({
            "user_id": uid,
            "name": users[uid].name if uid in users else "?",
            "hours": _q(w.hours if w else 0),
            "gross": _q(w.gross if w else 0),
            "advances_total": _q(advances.get(uid)),
            "paid": _q(paid.get(uid)),
            "owed_now": _q(owed.get(uid)),
        })
    return rows


# ---------- Счёт «должны сейчас» ----------

def last_close_end(db: Session) -> date | None:
    """Конец последнего закрытого расчёта (по всем людям)."""
    return db.query(func.max(Payout.period_end)).filter(LIVE_PAYOUT).scalar()


def ledger_floor(db: Session) -> date | None:
    """Начало самого первого закрытого расчёта: раньше этой даты счёт не ведётся.

    None — расчётов не было или счёт открыла выплата по человеку (доска #27): тогда
    ничего «уже посчитанного» нет, и часы задним числом не должны пропадать.
    Отменённые выплаты здесь учитываются: отмена не должна сдвигать границу счёта,
    иначе вместе с ней из долга пропали бы или появились старые часы.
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
            .filter(LIVE_PAYOUT).group_by(Payout.user_id).all())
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
        scoped(db.query(Advance.user_id, func.sum(Advance.amount)).filter(LIVE_ADVANCE),
               Advance.user_id, Advance.date)
        .group_by(Advance.user_id).all()
    )
    # Открытый период: только даты после последнего расчёта этого человека.
    last = (db.query(Payout.user_id.label("uid"), func.max(Payout.period_end).label("end"))
            .filter(LIVE_PAYOUT).group_by(Payout.user_id).subquery())

    def opened(q, col_user, col_date):
        return q.outerjoin(last, last.c.uid == col_user).filter(
            or_(last.c.end.is_(None), col_date > last.c.end))

    oq = db.query(
        WorkEntry.user_id,
        func.sum(WorkEntry.hours).label("hours"),
        func.sum(WorkEntry.hours * WorkEntry.rate_snapshot).label("gross"),
    )
    oq = scoped(oq, WorkEntry.user_id, WorkEntry.work_date)
    aq = scoped(db.query(Advance.user_id, func.sum(Advance.amount)).filter(LIVE_ADVANCE),
                Advance.user_id, Advance.date)
    oq = opened(oq, WorkEntry.user_id, WorkEntry.work_date)
    aq = opened(aq, Advance.user_id, Advance.date)
    open_work = {r.user_id: r for r in oq.group_by(WorkEntry.user_id).all()}
    open_adv = dict(aq.group_by(Advance.user_id).all())

    pq = db.query(
        Payout.user_id,
        func.sum(Payout.gross).label("gross"),
        func.sum(Payout.advances_total).label("adv"),
    ).filter(LIVE_PAYOUT)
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
    q = db.query(Payout).filter(LIVE_PAYOUT)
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
            LIVE_PAYOUT,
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
    overlapping = db.query(Payout).filter(LIVE_PAYOUT, flt).all()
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
    db: Session, amounts: dict[int, Decimal], expected: dict[int, Decimal], actor_id: int,
    week: date | None = None, sent: PayrollPay | None = None,
) -> list[Payout]:
    """Отдали деньги: каждому из amounts записывается выплата, остаток остаётся долгом.

    expected — {user_id: «должны сейчас»}, что руководитель видел. Если сумма уже
    другая (двойное нажатие, второй телефон, новые часы) — 409 и ничего не пишется.
    Отдать можно не больше долга и больше нуля.

    week — первый день недели, за которую платят (доска #32): тогда не больше остатка
    этой недели. Если это уже не первый день недели (сменили начало недели) — 409.
    None — весь долг, деньги закрывают недели от старых к новым.

    sent — отправка с ключом: повтор отдаёт записанное. Одного expected мало: к позднему
    повтору долг мог снова стать таким же (ещё один такой же рабочий день, доска #78).
    """
    with _CLOSE_LOCK:
        if sent and (first := once.sent_before(db, sent, Payout)):
            return db.query(Payout).filter(
                Payout.paid_at == first.paid_at, Payout.user_id.in_(amounts)).all()
        today = today_local()
        if not amounts or set(amounts) != set(expected):
            raise AppError(400, "err_nothing_to_close")
        owed = owed_by_user(db, today, list(amounts))
        if any(uid not in owed or owed[uid]["net"] != _q(expected[uid]) for uid in amounts):
            raise AppError(409, "err_close_stale")
        limits = {uid: owed[uid]["net"] for uid in amounts}
        if week is not None:
            ws = get_week_start(db)
            if week_start_of(week, ws) != week:
                raise AppError(409, "err_close_stale")
            weekly = weekly_by_user(db, today, ws, list(amounts))
            limits = {uid: person_week(weekly[uid], week)["week_pay"] for uid in amounts}
        if any(not ZERO < _q(v) <= limits[uid] for uid, v in amounts.items()):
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
                for_week=week,
            )
            db.add(p)
            payouts.append(p)
        db.flush()
        for p in payouts:
            db.add(AuditLog(
                actor_id=actor_id, entity="payouts", entity_id=p.id, field=PAYMENT_FIELD,
                old_value=str(owed[p.user_id]["net"]), new_value=str(p.net),
                reason=f"week {week.isoformat()}" if week else None,
            ))
        if sent:
            once.remember(db, sent, Payout, payouts[0].id)
        pending = Pending(actor_id)
        for p in payouts:
            pending.created("payout", p.user_id, p.id)
        db.commit()
        pending.queue()
        for p in payouts:
            db.refresh(p)
        return payouts


def _payment_end(db: Session, user_id: int, today: date, open_start: date | None) -> date:
    """По какой день выплата закрывает период человека.

    Сегодня — только если за сегодня уже есть его часы или аванс. Иначе вчера: часы,
    которые руководитель запишет вечером, после выплаты, должны остаться часами
    нового периода, а не «поправкой с прошлого». Назад период не двигается.
    """
    if (db.query(WorkEntry.id)
            .filter(WorkEntry.user_id == user_id, WorkEntry.work_date == today).first()
            or db.query(Advance.id)
            .filter(LIVE_ADVANCE, Advance.user_id == user_id, Advance.date == today).first()):
        return today
    yesterday = today - timedelta(days=1)
    return max(yesterday, open_start - timedelta(days=1)) if open_start else yesterday


def _earliest_date(db: Session) -> date | None:
    """Самая ранняя дата часов или аванса вообще."""
    dates = [d for d in (db.query(func.min(WorkEntry.work_date)).scalar(),
                         db.query(func.min(Advance.date)).filter(LIVE_ADVANCE).scalar())
             if d is not None]
    return min(dates) if dates else None


def _first_date(db: Session, user_id: int, end: date) -> date:
    """Первая дата часов или аванса человека — начало его первого расчёта."""
    w = (db.query(func.min(WorkEntry.work_date))
         .filter(WorkEntry.user_id == user_id).scalar())
    a = (db.query(func.min(Advance.date))
         .filter(LIVE_ADVANCE, Advance.user_id == user_id).scalar())
    dates = [d for d in (w, a) if d is not None]
    return min(dates) if dates else end


def set_payout_status(
    db: Session, payout: Payout, new_status: PayoutStatus, actor_id: int
) -> Payout:
    """Смена статуса выплаты — всегда через аудит (SPEC п.25).

    Повторное нажатие или второй телефон ничего не меняют: статус переводится
    условным UPDATE, и в журнал пишет только тот, кто его перевёл.
    """
    if payout.cancelled_at is not None:
        raise AppError(409, "err_payout_cancelled")
    old = payout.status
    if old == new_status:
        return payout
    pending = Pending(actor_id)
    pending.watch(db, "payout", payout.user_id, payout.id)
    changed = (
        db.query(Payout)
        .filter(Payout.id == payout.id, Payout.status == old, LIVE_PAYOUT)
        .update({
            Payout.status: new_status,
            Payout.paid_at: (datetime.now(TZ).replace(tzinfo=None)
                             if new_status == PayoutStatus.paid else None),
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
    pending.queue()
    db.refresh(payout)
    return payout


# ---------- Отмена и «что отдали» (доска #43) ----------

HISTORY_LIMIT = 30


def _payment_ids(db: Session) -> set[int]:
    """id выплат по человеку (не общих расчётов)."""
    return set(db.scalars(
        select(AuditLog.entity_id)
        .where(AuditLog.entity == "payouts", AuditLog.field == PAYMENT_FIELD)
    ))


def _given(db: Session, user_id: int | None = None) -> list[tuple[list[Payout], Decimal]]:
    """Выдачи денег по выплатам: (строки payouts одной выдачи, сумма), с отменёнными.

    Выдача — выплата по человеку или расчёты одного дня, отмеченные «Выплачено»: их
    отдавали одной суммой, как на «Деньгах» (второй расчёт дня — поправки, бывает с
    минусом). Расчёт без отметки — ещё не отданные деньги (или записи до доски #27,
    о которых ничего не известно).
    """
    payments = _payment_ids(db)
    q = db.query(Payout)
    if user_id is not None:
        q = q.filter(Payout.user_id == user_id)
    groups: dict[tuple, list[Payout]] = {}
    for p in q.order_by(Payout.id):
        if p.id in payments:
            key = (p.id,)
        elif p.status == PayoutStatus.paid:
            day = p.paid_at.date() if p.paid_at else None
            key = (p.user_id, p.period_end, day, p.cancelled_at)
        else:
            continue
        groups.setdefault(key, []).append(p)
    sums = [(rows, sum((Decimal(p.net) for p in rows), ZERO)) for rows in groups.values()]
    return [(rows, amount) for rows, amount in sums if amount > 0]


def _given_day(rows: list[Payout]) -> date:
    """День, когда отдали деньги (конец периода выплаты бывает раньше)."""
    return max(p.paid_at.date() if p.paid_at else p.period_end for p in rows)


def given_history(db: Session, user_id: int | None = None, limit: int = HISTORY_LIMIT) -> dict:
    """«Кому, когда, сколько отдали»: выплаты и авансы, новые сверху, отменённые тоже."""
    advances = db.query(Advance)
    if user_id is not None:
        advances = advances.filter(Advance.user_id == user_id)
    items = [{
        "kind": "payout", "id": rows[0].id, "user_id": rows[0].user_id, "amount": amount,
        "date": _given_day(rows), "week": rows[0].for_week,
        "cancelled_at": rows[0].cancelled_at, "cancelled_by": rows[0].cancelled_by,
    } for rows, amount in _given(db, user_id)] + [{
        "kind": "advance", "id": a.id, "user_id": a.user_id, "amount": a.amount,
        "date": a.date, "week": None,
        "cancelled_at": a.cancelled_at, "cancelled_by": a.cancelled_by,
    } for a in advances]
    items.sort(key=lambda i: (i["date"], i["kind"] == "payout", i["id"]), reverse=True)
    shown = items[:limit]
    ids = {i["user_id"] for i in shown} | {i["cancelled_by"] for i in shown}
    names = dict(db.query(User.id, User.name).filter(User.id.in_(ids - {None})).all())
    for i in shown:
        i["name"] = names.get(i["user_id"], "?")
        i["cancelled_by"] = names.get(i["cancelled_by"])
        i["amount"] = _q(i["amount"])
    return {"items": shown, "more": len(items) > limit}


def _mark_cancelled(
    db: Session, model, record, amount: Decimal, actor_id: int, when: datetime | None = None
) -> bool:
    """Ставит отметку отмены, если её ещё нет: второй телефон ничего не меняет и в
    журнал не пишет."""
    changed = (
        db.query(model)
        .filter(model.id == record.id, model.cancelled_at.is_(None))
        .update({
            model.cancelled_at: when or datetime.now(TZ).replace(tzinfo=None),
            model.cancelled_by: actor_id,
        }, synchronize_session=False)
    )
    if changed:
        db.add(AuditLog(
            actor_id=actor_id, entity=model.__tablename__, entity_id=record.id,
            field="cancelled", old_value=str(_q(amount)),
        ))
    return bool(changed)


def cancel_payout(db: Session, payout_id: int, actor_id: int) -> Payout:
    """Деньги на самом деле не отдавали: долг возвращается, запись остаётся в списке.

    Расчёты, отданные одной суммой, отменяются вместе (см. _given).
    """
    with _CLOSE_LOCK:
        p = db.get(Payout, payout_id)
        if not p:
            raise AppError(404, "err_payout_not_found")
        if p.cancelled_at is None:
            rows = next((rows for rows, _ in _given(db, p.user_id) if p in rows), None)
            if rows is None:
                raise AppError(409, "err_payout_not_given")
            when = datetime.now(TZ).replace(tzinfo=None)  # одна отметка — одна выдача в списке
            pending = Pending(actor_id)
            for r in rows:
                pending.watch(db, "payout", r.user_id, r.id)
                _mark_cancelled(db, Payout, r, r.net, actor_id, when)
            db.commit()
            pending.queue()
            db.refresh(p)
        return p


def cancel_advance(db: Session, advance_id: int, actor_id: int) -> Advance:
    """Аванс не выдавали: он больше не вычитается, в том числе учтённый в выплате."""
    with _CLOSE_LOCK:
        a = db.get(Advance, advance_id)
        if not a:
            raise AppError(404, "err_advance_not_found")
        if a.cancelled_at is None:
            pending = Pending(actor_id)
            pending.watch(db, "advance", a.user_id, a.id)
            if _mark_cancelled(db, Advance, a, a.amount, actor_id):
                _return_written_off(db, a, actor_id)
            db.commit()
            pending.queue()
            db.refresh(a)
        return a


def _return_written_off(db: Session, advance: Advance, actor_id: int) -> None:
    """Общий расчёт с минусом (аванс больше заработка) «списывал» этот минус. Если аванса
    не было, списывать было нечего: иначе после отмены минус стал бы долгом человеку.

    Какой расчёт зачёл именно этот аванс, видно повтором зачётов: расчёты и выплаты по
    порядку забирают свою advances_total из авансов в порядке записи, не позже своего
    конца периода. Отменённые участвуют: тогда они были. Минус расчёта, вошедшего в
    отданную сумму (второй расчёт того же дня), никто не списывал — его не трогаем.
    Поправляется gross, а не advances_total: по ней повторяется следующая отмена.
    """
    floor = ledger_floor(db)
    q = db.query(Advance.id, Advance.amount, Advance.date).filter(
        Advance.user_id == advance.user_id, Advance.amount > 0)
    if floor is not None:
        q = q.filter(Advance.date >= floor)
    pool = [[aid, _q(amount), day] for aid, amount, day in q.order_by(Advance.id)]
    given = {r.id for rows, _ in _given(db, advance.user_id) for r in rows}
    for p in db.query(Payout).filter(Payout.user_id == advance.user_id).order_by(Payout.id):
        need, mine = _q(p.advances_total), ZERO
        for entry in pool:
            aid, left, day = entry
            take = min(left, need) if day <= p.period_end else ZERO
            if take > 0:
                entry[1] -= take
                need -= take
                if aid == advance.id:
                    mine += take
        if p.cancelled_at is not None or p.id in given:
            continue
        back = min(mine, -_q(p.net))
        if back <= 0:
            continue
        db.add(AuditLog(
            actor_id=actor_id, entity="payouts", entity_id=p.id, field="written_off",
            old_value=str(_q(p.net)), new_value=str(_q(p.net) + back),
            reason=f"advance {advance.id} cancelled",
        ))
        p.net = _q(p.net) + back
        p.gross = _q(p.gross) + back


# ---------- Часы по 0 € (доска #44) ----------

def zero_rate_hours(db: Session, user_ids: list[int] | None = None) -> dict[int, dict]:
    """Часы, записанные по 0 € и входящие в счёт: {user_id: {hours, amount, entries}}.

    entries — [(запись, ставка её дня)], amount — на сколько вырастет долг после
    пересчёта. Ставки нет — amount None: считать не по чему. Границы те же, что у
    owed_by_user: ≤ today и ≥ ledger_floor, иначе показанная сумма не попала бы в долг.
    """
    floor = ledger_floor(db)

    def scoped(q):
        q = q.filter(WorkEntry.work_date <= today_local())
        if floor is not None:
            q = q.filter(WorkEntry.work_date >= floor)
        return q

    q = scoped(db.query(WorkEntry)).filter(WorkEntry.rate_snapshot == 0, WorkEntry.hours > 0)
    if user_ids is not None:
        q = q.filter(WorkEntry.user_id.in_(user_ids))
    by_user: dict[int, list[WorkEntry]] = {}
    for e in q.order_by(WorkEntry.work_date, WorkEntry.id):
        by_user.setdefault(e.user_id, []).append(e)

    result = {}
    for uid, entries in by_user.items():
        user, rows = db.get(User, uid), rates.history(db, uid)
        priced = [(e, rate) for e in entries if (rate := rates.pick(rows, user, e.work_date))]
        if not priced:
            hours = sum((Decimal(e.hours) for e in entries), ZERO)
            result[uid] = {"hours": _q(hours), "amount": None, "entries": []}
            continue
        # «Долг после − долг до» тем же запросом и с тем же округлением, что в
        # owed_by_user: иначе показанная сумма расходится с долгом на копейку.
        # type_coerce: иначе сумма с CASE округляется не так, как сумма по колонке.
        repriced = type_coerce(
            case({e.id: rate for e, rate in priced}, value=WorkEntry.id,
                 else_=WorkEntry.rate_snapshot),
            WorkEntry.rate_snapshot.type)

        def gross(rate_column, uid=uid):
            return _q(scoped(db.query(func.sum(WorkEntry.hours * rate_column)))
                      .filter(WorkEntry.user_id == uid).scalar())

        result[uid] = {
            "hours": _q(sum((Decimal(e.hours) for e, _ in priced), ZERO)),
            "amount": gross(repriced) - gross(WorkEntry.rate_snapshot),
            "entries": priced,
        }
    return result


def recalc_zero_hours(
    db: Session, user_id: int, *, actor_id: int, hours: Decimal, amount: Decimal
) -> dict:
    """Ставит часам по 0 € ставку их дней. Только по нажатию руководителя, с журналом.

    hours и amount — что он видел; разошлось — 409, ничего не пишется.
    """
    with _CLOSE_LOCK:
        found = zero_rate_hours(db, [user_id]).get(user_id)
        if found is None or found["amount"] is None:
            raise AppError(409, "err_nothing_to_recalc")
        if found["hours"] != _q(hours) or found["amount"] != _q(amount):
            raise AppError(409, "err_close_stale")
        for entry, rate in found["entries"]:
            log_change(db, actor_id=actor_id, entity="work_entries", entity_id=entry.id,
                       field="rate_snapshot", old_value=entry.rate_snapshot, new_value=rate)
            entry.rate_snapshot = rate
        db.commit()
        return {"hours": found["hours"], "amount": found["amount"]}


# ---------- Расчёт по неделям (доска #29) ----------

WEEK_START_KEY = "week_start"


def get_week_start(db: Session) -> int:
    """С какого дня недели считаем: 0 — понедельник … 6 — воскресенье."""
    row = db.get(Setting, WEEK_START_KEY)
    try:
        v = int(row.value) if row else 0
    except ValueError:
        return 0
    return v if 0 <= v <= 6 else 0


def set_week_start(db: Session, value: int, actor_id: int) -> int:
    """Меняет начало недели; суммы не меняются, только разбивка. Пишется в журнал."""
    if not 0 <= value <= 6:
        raise AppError(400, "err_week_start")
    old = get_week_start(db)
    if old != value:
        row = db.get(Setting, WEEK_START_KEY)
        if row:
            row.value = str(value)
        else:
            db.add(Setting(key=WEEK_START_KEY, value=str(value)))
        db.add(AuditLog(
            actor_id=actor_id, entity="settings", entity_id=0, field=WEEK_START_KEY,
            old_value=str(old), new_value=str(value),
        ))
        db.commit()
    return value


def week_start_of(day: date, week_start: int = 0) -> date:
    """Первый день недели, в которую попадает day."""
    return day - timedelta(days=(day.weekday() - week_start) % 7)


def current_week(db: Session) -> dict:
    """Начало недели и текущая неделя — без расчёта денег."""
    day = get_week_start(db)
    start = week_start_of(today_local(), day)
    return {"start_day": day, "week_start": start, "week_end": start + timedelta(days=6)}


def _new_week(start: date) -> dict:
    return {
        "start": start, "end": start + timedelta(days=6),
        "hours": ZERO, "gross": ZERO, "advances": ZERO, "net": ZERO,
        "remaining": ZERO, "status": "none", "paid_on": None,
        # Только для слов (доска #72): сколько из заработка недели закрыто авансом и на
        # сколько аванс недели больше заработанного за неё.
        "by_advance": ZERO, "over": ZERO,
        # Для строки «Аванс» под крупной суммой (доска #77): сколько авансы взяли из
        # заработка дней этой недели. advances бывает больше: туда показан и остаток
        # аванса, деньги которого ушли на другие дни.
        "advance_netted": ZERO,
    }


def _cover(need: dict, used: dict, day: date, week: date, seg: list) -> None:
    """Зачитывает отрезок денег seg в долг дня day (он в неделе week), сколько влезает."""
    take = min(need.get(day, ZERO), seg[1])
    if take > 0:
        need[day] -= take
        seg[1] -= take
        used.setdefault(week, []).append(seg)


def _week_start_log(db: Session) -> list[tuple[int, datetime]]:
    """Смены первого дня недели по порядку: (каким он был до смены, когда сменили)."""
    rows = (db.query(AuditLog.old_value, AuditLog.created_at)
            .filter(AuditLog.entity == "settings", AuditLog.field == WEEK_START_KEY)
            .order_by(AuditLog.id))
    return [(int(old), at) for old, at in rows]


def _switch_after(switches, when: datetime | None) -> tuple[int, datetime] | None:
    """Первая смена после записи, сделанной в when."""
    if when is None:
        return None
    return next((x for x in switches if when <= x[1]), None)


def _late_last(
    days: list[date], changed: dict, since: datetime | None,
    switched: datetime | None = None, except_day: date | None = None,
) -> list[date]:
    """Порядок зачёта дней: сначала те, что уже были, когда выдали деньги (since), потом
    добавленные и исправленные позже — в порядке записи. Так новая запись не перетягивает
    на себя уже выданное, и после смены первого дня недели выплаченная неделя не
    открывается снова (доска #60). Без смен порядок внутри недели на суммы не влияет.

    except_day — день аванса: его часы пишут позже аванса как обычно, и он считается
    уже бывшим, если записан до смены первого дня (switched)."""
    def order(day: date) -> tuple[bool, datetime]:
        at = changed.get(day)
        late = at is not None and since is not None and at > since
        if late and day == except_day and (switched is None or at <= switched):
            late = False
        return late, at if late else datetime.min

    return sorted(days, key=order)


def _hours_changed_at(db: Session, user_ids: list[int] | None) -> dict[tuple, datetime]:
    """{(user_id, день): когда часы или ставку за этот день последний раз правили}."""
    q = (db.query(WorkEntry.user_id, WorkEntry.work_date, func.max(AuditLog.created_at))
         .join(AuditLog, AuditLog.entity_id == WorkEntry.id)
         .filter(AuditLog.entity == "work_entries",
                 AuditLog.field.in_(("hours", "rate_snapshot")))
         .group_by(WorkEntry.user_id, WorkEntry.work_date))
    if user_ids is not None:
        q = q.filter(WorkEntry.user_id.in_(user_ids))
    return {(uid, day): at for uid, day, at in q}


def _entered_at(db: Session, entity: str, field: str) -> dict[int, datetime]:
    """Когда записали авансы или выплаты — по журналу (время UTC, как у часов и смен)."""
    return dict(db.query(AuditLog.entity_id, AuditLog.created_at)
                .filter(AuditLog.entity == entity, AuditLog.field == field).all())


def _recorded(db: Session, entity: str, field: str) -> dict[int, tuple[datetime, int]]:
    """{id записи: (когда записали, номер в журнале)} — порядок авансов и выплат между собой.

    Номер нужен, когда записали в одну секунду.
    """
    rows = (db.query(AuditLog.entity_id, AuditLog.created_at, AuditLog.id)
            .filter(AuditLog.entity == entity, AuditLog.field == field))
    return {eid: (at, log_id) for eid, at, log_id in rows}


def _hour_events(db: Session, user_ids: list[int] | None) -> dict[int, list]:
    """{user_id: [(когда, номер в журнале, "hours", (день, на сколько изменился заработок))]} —
    часы и их поправки по порядку записи, для _money_in_order."""
    edits: dict[int, list] = {}
    log = (db.query(AuditLog.entity_id, AuditLog.created_at, AuditLog.id, AuditLog.field,
                    AuditLog.old_value)
           .filter(AuditLog.entity == "work_entries",
                   AuditLog.field.in_(("hours", "rate_snapshot")))
           .order_by(AuditLog.id))
    for eid, at, log_id, field, old in log:
        edits.setdefault(eid, []).append((at, log_id, field, old))
    q = db.query(WorkEntry.id, WorkEntry.user_id, WorkEntry.work_date, WorkEntry.hours,
                 WorkEntry.rate_snapshot, WorkEntry.created_at)
    if user_ids is not None:
        q = q.filter(WorkEntry.user_id.in_(user_ids))
    events: dict[int, list] = {}
    for eid, uid, day, hours, rate, entered in q:
        mine = events.setdefault(uid, [])
        was = {"hours": hours, "rate_snapshot": rate}
        for at, log_id, field, old in reversed(edits.get(eid, ())):
            after = was["hours"] * was["rate_snapshot"]
            was[field] = Decimal(old)
            mine.append((at, log_id, "hours", (day, after - was["hours"] * was["rate_snapshot"])))
        mine.append((entered, 0, "hours", (day, was["hours"] * was["rate_snapshot"])))
    return events


def _money_in_order(events, earned: dict) -> tuple[dict, dict, Decimal]:
    """Что чем закрыто, если идти по порядку записи (доска #72): ({день: авансом},
    {день: деньгами}, деньги, которым заработка не нашлось).

    Только для слов «из них авансом»: суммы и остатки считает weekly_by_user своим порядком.
    Здесь всё происходит, когда записано: деньги закрывают то, что к этому времени
    заработано, остаток ждёт следующих часов; если часы потом убавили, сначала освобождается
    то, чем день закрыли последним. Дни своей недели аванс берёт и тогда, когда часы за них
    записали позже него: эта часть придержана для каждого такого дня, и два аванса одни и те
    же часы не держат.

    events — (когда, номер в журнале, вид, данные): "hours" — см. _hour_events; "advance" —
    (сумма, дни её недели по порядку зачёта); "payout" — (сумма, первый день недели или None).
    earned — {день: заработано сейчас}.
    """
    raw: dict[date, Decimal] = {}
    total: dict[date, Decimal] = {}
    need: dict[date, Decimal] = {}  # только дни, где ещё есть что закрывать
    paid: dict[date, list[list]] = {}  # чем закрыт день: [дни недели аванса | None, сумма]
    # Выданное, которому ещё не нашлось заработка, в порядке выдачи:
    # [дни недели аванса | None, сумма, только для этого дня | None].
    free: list[list] = []
    debt = ZERO  # старые отрицательные выплаты, «списавшие» излишек будущих авансов

    def cover(day: date, money: list) -> None:
        part = min(need.get(day, ZERO), money[1])
        if part > 0 and money[2] in (None, day):
            money[1] -= part
            paid.setdefault(day, []).append([money[0], part])
            need[day] -= part
            if not need[day]:
                del need[day]

    def give(money: list, first=()) -> None:
        for day in [*first, *sorted(need)]:
            if money[1] <= 0:
                return
            cover(day, money)
        if money[1] > 0:
            free.append(money)

    def set_earned(day: date, amount: Decimal) -> None:
        diff = amount - total.get(day, ZERO)
        total[day] = amount
        if diff > 0:
            need[day] = need.get(day, ZERO) + diff
            # Сначала придержанное для этого дня, потом аванс его недели, потом остальное
            # по порядку выдачи.
            for money in sorted(free, key=lambda m: (m[2] != day, day not in (m[0] or ()))):
                cover(day, money)
            free[:] = [m for m in free if m[1] > 0]
            return
        back = -diff
        still = min(need.get(day, ZERO), back)
        if still:
            back -= still
            need[day] -= still
            if not need[day]:
                del need[day]
        released = []
        while back > 0 and paid.get(day):
            last = paid[day][-1]
            part = min(last[1], back)
            last[1] -= part
            back -= part
            released.append([last[0], part, None])
            if not last[1]:
                paid[day].pop()
        for money in released:
            give(money)

    for _, _, kind, data in sorted(events, key=lambda e: (e[0], e[1], e[2] != "hours")):
        if kind == "hours":
            day, delta = data
            if day in earned:
                raw[day] = raw.get(day, ZERO) + delta
                set_earned(day, _q(raw[day]))
        elif kind == "advance":
            amount, days = data
            written_off = min(debt, amount)
            debt -= written_off
            window = frozenset(days)
            money = [window, amount - written_off, None]
            for day in days:
                cover(day, money)
            for day in days:  # часы этих дней ещё не записаны — придерживаем для них
                later = earned.get(day, ZERO) - total.get(day, ZERO) - sum(
                    (m[1] for m in free if m[2] == day), ZERO)
                held = min(money[1], later)
                if held > 0:
                    free.append([window, held, day])
                    money[1] -= held
            give(money)
        else:
            amount, for_week = data
            if amount < 0:  # старая отрицательная выплата: излишек аванса уже «списан»
                left = -amount
                for money in free:
                    if money[0] is not None:
                        part = min(money[1], left)
                        money[1] -= part
                        left -= part
                free[:] = [m for m in free if m[1] > 0]
                debt += left
            else:
                week = [for_week + timedelta(days=i) for i in range(7)] if for_week else []
                give([None, amount, None], week)
    held, free[:] = free[:], []  # придержанное, для чего часы так и не появились
    for money in held:
        money[2] = None
        give(money)
    for day, amount in earned.items():  # копейки округления: сумма дня как в счёте
        set_earned(day, amount)
    by_advance = {day: sum((part for window, part in parts if window is not None), ZERO)
                  for day, parts in paid.items()}
    by_cash = {day: sum((part for window, part in parts if window is None), ZERO)
               for day, parts in paid.items()}
    spare = sum((money[1] for money in free if money[0] is None), ZERO)
    return by_advance, by_cash, spare


def _set_by_advance(weeks: list[dict], events, earned: dict, week_start: int) -> None:
    """«Из них авансом» каждой недели: сколько счёт за неё закрыл минус сколько на неё
    пришлось настоящих денег.

    Сколько закрыто, решает счёт (он закрывает дни от старых к новым), а деньгами считается
    только отданное к тому времени, когда за эти дни уже было что отдавать: записанный после
    выплаты аванс на них не претендует, и недели, закрытые без выплат, не выглядят
    оплаченными. Деньги недели, которую счёт всё ещё числит долгом (часы потом дописали
    задним числом), переходят к закрытым вместо неё.
    """
    advance, cash, spare = _money_in_order(events, earned)

    def per_week(by_day: dict) -> dict:
        result: dict[date, Decimal] = {}
        for day, amount in by_day.items():
            start = week_start_of(day, week_start)
            result[start] = result.get(start, ZERO) + amount
        return result

    advance, cash = per_week(advance), per_week(cash)
    covered = {w["start"]: max(w["gross"] - w["remaining"], ZERO) for w in weeks}
    for start, amount in cash.items():
        spare += max(amount - covered.get(start, ZERO), ZERO)
    for w in weeks:
        start = w["start"]
        real = min(cash.get(start, ZERO), covered[start])
        moved = max(min(spare, covered[start] - real - advance.get(start, ZERO)), ZERO)
        spare -= moved
        by = _q(covered[start] - real - moved)
        w["by_advance"] = by if by > ROUNDING_DUST else ZERO  # копейка округления — не аванс


def _advances_by_window(
    db: Session, rows, week_start: int, switches
) -> dict[int, list[tuple[date, date, Decimal, datetime, datetime | None, int]]]:
    """{user_id: [(первый день недели аванса, дата, сумма, когда записали, первая смена
    после записи, id)]}.

    Неделя аванса — та, что шла, когда его записали (доска #60): после смены первого дня
    он по-прежнему вычитается из тех же дней, и уже выплаченное не открывается снова.
    """
    entered = _entered_at(db, "advances", "created") if switches else {}
    result: dict[int, list] = {}
    for aid, uid, day, amount in rows:
        when = entered.get(aid) or datetime.combine(day, datetime.min.time())
        switch = _switch_after(switches, when)
        first = week_start_of(day, switch[0] if switch else week_start)
        result.setdefault(uid, []).append(
            (first, day, _q(amount), when, switch[1] if switch else None, aid))
    return result


def weekly_by_user(
    db: Session, today: date, week_start: int, user_ids: list[int] | None = None
) -> dict[int, dict]:
    """Разбивка счёта по неделям: {user_id: {weeks, ahead, owed, days}}.

    weeks — по возрастанию, только недели с записями и текущая. У недели:
    hours/gross/advances/net (net = заработано − авансы недели), remaining — сколько
    ещё должны за неё после зачёта выданного, status: none | waiting | paid | settled |
    advance, paid_on — дата выплаты, закрывшей последний евро.

    Зачёт идёт по дням, неделя — сумма своих дней. Аванс вычитается из заработка дней своей
    недели (см. _advances_by_window), начиная с ближайших к его дате. Часы, появившиеся после
    выдачи денег, зачитываются последними (см. _late_last).
    Выплата за выбранную неделю (for_week, доска #32)
    гасит семь дней с for_week. Потом (KTD2) излишки авансов и старые отрицательные выплаты
    гасят дни от старых к новым, затем идут остальные выплаты и лишнее от недельных — по
    порядку. Поэтому смена первого дня недели только перегруппировывает дни: что за день
    выплачено, то выплачено.
    ahead — что выдано сверх всех недель; сумма remaining − ahead = owed.net счёта.
    days — {день с часами: {hours, sum}}: из них сложены hours и gross недель.
    Записи берутся в тех же границах, что в owed_by_user: ≤ today и ≥ ledger_floor.
    """
    floor = ledger_floor(db)
    cur = week_start_of(today, week_start)

    def scoped(q, col_user, col_date):
        q = q.filter(col_date <= today)
        if floor is not None:
            q = q.filter(col_date >= floor)
        if user_ids is not None:
            q = q.filter(col_user.in_(user_ids))
        return q

    # Без type_coerce база отдаёт «часы × ставка» дня уже округлённым до копейки, и сумма
    # дней расходится с итогом счёта.
    work = scoped(db.query(
        WorkEntry.user_id, WorkEntry.work_date, func.sum(WorkEntry.hours),
        type_coerce(func.sum(WorkEntry.hours * WorkEntry.rate_snapshot), Numeric(14, 4)),
        func.max(WorkEntry.created_at)),
        WorkEntry.user_id, WorkEntry.work_date,
    ).group_by(WorkEntry.user_id, WorkEntry.work_date).all()
    advs = scoped(db.query(Advance.id, Advance.user_id, Advance.date, Advance.amount)
                  .filter(LIVE_ADVANCE),
                  Advance.user_id, Advance.date,
                  ).all()
    pq = db.query(Payout).filter(LIVE_PAYOUT).order_by(Payout.id)
    if user_ids is not None:
        pq = pq.filter(Payout.user_id.in_(user_ids))
    payouts: dict[int, list[Payout]] = {}
    for p in pq:
        payouts.setdefault(p.user_id, []).append(p)

    # Не отдано только то, что «Деньги» числят неотданным, и выплата, у которой отметку
    # сняли. Старые расчёты без отметки (до доски #27) — не долг (доска #72).
    waiting = {i for g in unpaid_payouts(db) for i in g["ids"]} | _payment_ids(db)

    per_user: dict[int, dict[date, dict]] = {}

    def week_of(uid: int, day: date) -> dict:
        start = week_start_of(day, week_start)
        return per_user.setdefault(uid, {}).setdefault(start, _new_week(start))

    # Сумма «часы × ставка» может иметь больше двух знаков: округляем нарастающим итогом
    # по дням (см. ниже), чтобы сумма недель сошлась с тем, что считает счёт.
    raw_gross: dict[int, dict[date, Decimal]] = {}
    hours_changed: dict[int, dict[date, datetime]] = {}
    day_hours: dict[int, dict[date, Decimal]] = {}
    for uid, day, hours, gross, entered in work:
        week_of(uid, day)["hours"] += _q(hours)
        day_hours.setdefault(uid, {})[day] = _q(hours)
        hours_changed.setdefault(uid, {})[day] = entered
        raw_gross.setdefault(uid, {})[day] = Decimal(str(gross or 0))
    for _, uid, day, _ in advs:
        week_of(uid, day)
    switches = _week_start_log(db)
    advances = _advances_by_window(db, advs, week_start, switches)
    paid_recorded = _recorded(db, "payouts", PAYMENT_FIELD)
    paid_entered = {i: at for i, (at, _) in paid_recorded.items()} if switches else {}
    given_recorded = _recorded(db, "advances", "created")
    hour_events = _hour_events(db, user_ids) if advs else {}
    for (uid, day), at in (_hours_changed_at(db, user_ids) if switches else {}).items():
        if day in hours_changed.get(uid, {}):
            hours_changed[uid][day] = max(hours_changed[uid][day], at)

    gross_total = dict(scoped(db.query(
        WorkEntry.user_id, func.sum(WorkEntry.hours * WorkEntry.rate_snapshot)),
        WorkEntry.user_id, WorkEntry.work_date).group_by(WorkEntry.user_id).all())

    result = {}
    for uid in set(per_user) | set(payouts):
        weeks = per_user.setdefault(uid, {})
        weeks.setdefault(cur, _new_week(cur))
        ordered = [weeks[k] for k in sorted(weeks)]
        # День = округлённый итог по него минус округлённый итог до него: часы новых дней
        # не меняют копейки прошлых, и оплаченная неделя не открывается снова на 0,01.
        need: dict[date, Decimal] = {}
        running = Decimal(0)
        for day, raw in sorted(raw_gross.get(uid, {}).items()):
            before = _q(running)
            running += raw
            need[day] = _q(running) - before
        # На случай расхождения с суммой из базы: разницу кладём в последний день
        # с заработком, чтобы итог сошёлся со счётом (не в день с одними нулевыми часами).
        if need:
            earned = [d for d in need if raw_gross[uid][d]] or list(need)
            need[max(earned)] += _q(gross_total.get(uid)) - sum(need.values(), ZERO)
        for day, amount in need.items():
            week_of(uid, day)["gross"] += amount
        earned_by_day = dict(need)
        # Авансы — из дней своей недели. Сверх их заработка остаётся credit.
        credit = ZERO
        changed = hours_changed.get(uid, {})
        events = []  # то же по порядку записи — для слов «из них авансом»
        for first, day, amount, when, switched, aid in sorted(
                advances.get(uid, []), key=lambda a: a[:2]):
            left, netted = amount, None
            # Сначала дата аванса и дни до неё (ближние первыми), потом остальные дни недели.
            window = [first + timedelta(days=i) for i in range(7)]
            nearest = sorted(window, key=lambda d: (d > day, abs((day - d).days)))
            at, log_id = given_recorded.get(aid) or (when, 0)
            events.append((at, log_id, "advance", (amount, nearest)))
            for d in _late_last(nearest, changed, when, switched, except_day=day):
                take = min(need.get(d, ZERO), left)
                if take > 0:
                    need[d] -= take
                    left -= take
                    netted = d
                    week_of(uid, d)["advances"] += take
                    week_of(uid, d)["advance_netted"] += take
            if left:  # остаток показываем там же, где вычли остальное
                week_of(uid, netted or day)["advances"] += left
                credit += left
        for w in ordered:
            w["net"] = _q(w["gross"] - w["advances"])
        # Отрезок денег: [вид, сколько осталось, дата выплаты, порядок].
        queue: list[list] = []
        targeted: list[tuple[date, datetime | None, list]] = []
        for p in payouts.get(uid, []):
            net = _q(p.net)
            # У старых расчётов записи в журнале нет: не позже конца их периода.
            end = datetime.combine(p.period_end, datetime.max.time())
            at, log_id = paid_recorded.get(p.id) or (min(p.paid_at or end, end), 0)
            events.append((at, log_id, "payout", (net, p.for_week)))
            if net > 0:
                paid = p.status == PayoutStatus.paid
                day = p.paid_at.date() if paid and p.paid_at else None
                seg = ["settled" if not paid and p.id in waiting else "paid", net, day, p.id]
                if p.for_week:
                    targeted.append((p.for_week, paid_entered.get(p.id) or p.paid_at, seg))
                else:
                    queue.append(seg)
            else:
                credit += net  # старая отрицательная выплата: излишек аванса уже «списан»
        if credit < 0:  # отрицательная выплата без пары: долг в самой старой неделе
            oldest = ordered[0]["start"]
            need[oldest] = need.get(oldest, ZERO) - credit
            credit = ZERO
        used: dict[date, list[list]] = {}

        for for_week, paid_at, seg in targeted:
            window = [for_week + timedelta(days=i) for i in range(7)]
            for day in _late_last(window, changed, paid_at):
                _cover(need, used, day, week_start_of(day, week_start), seg)
            if seg[1] > 0:  # часы убавили или аванс выдали позже — лишнее идёт дальше
                queue.append(seg)
        queue.sort(key=lambda seg: seg[3])
        if credit > 0:
            queue.insert(0, ["advance", credit, None, 0])

        for day in sorted(need):
            while need[day] > 0 and queue:
                _cover(need, used, day, week_start_of(day, week_start), queue[0])
                if queue[0][1] == 0:
                    queue.pop(0)
        left: dict[date, Decimal] = {}
        for day, amount in need.items():
            start = week_start_of(day, week_start)
            left[start] = left.get(start, ZERO) + amount

        for w in ordered:
            start = w["start"]
            w["remaining"] = _q(left.get(start))
            w["over"] = max(_q(w["advances"] - w["gross"]), ZERO)
            last = max(used[start], key=lambda seg: seg[3]) if start in used else None
            # Оплаченная неделя не открывается из-за копеек округления (доска #32). Сами
            # копейки остаются в остатке: «должны сейчас» и «Выплатить всё» их учитывают.
            covered = last is not None or w["advances"] > 0
            paid_up_to_dust = covered and w["remaining"] <= ROUNDING_DUST
            if w["remaining"] > 0 and not paid_up_to_dust:
                w["status"] = "waiting"
            elif last is not None:
                w["status"], w["paid_on"] = last[0], last[2]
            else:
                closed_by_advance = w["net"] < 0 or (w["gross"] > 0 and w["advances"] > 0)
                w["status"] = "advance" if closed_by_advance else "none"
        if advances.get(uid):
            _set_by_advance(ordered, events + hour_events.get(uid, []), earned_by_day, week_start)
        ahead = _q(sum((seg[1] for seg in queue), ZERO))
        result[uid] = {
            "weeks": ordered,
            "ahead": ahead,
            "owed": _q(sum((w["remaining"] for w in ordered), ZERO) - ahead),
            "days": {d: {"hours": h, "sum": earned_by_day[d]}
                     for d, h in day_hours.get(uid, {}).items() if h},
        }
    return result


def _week_days(
    db: Session, data: dict[int, dict], start: date, today: date
) -> dict[int, list[dict]]:
    """Из чего сложились «часы» и «заработано» показанной недели (доска #77):
    {user_id: [{date, hours, sum, parts}]}, только дни с часами.

    Часы и сумма дня — из счёта (weekly_by_user), поэтому вместе дают неделю до копейки;
    деньги здесь заново не считаются. parts — работы дня: название, поле, часы, ставка.
    """
    floor = ledger_floor(db)
    last = min(start + timedelta(days=6), today)
    shown = {uid: [d for d in sorted(info.get("days", {})) if start <= d <= last]
             for uid, info in data.items()}
    users = [uid for uid, days in shown.items() if days]
    if not users:
        return {}
    entries = (db.query(WorkEntry)
               .options(joinedload(WorkEntry.task).selectinload(Task.locations))
               .filter(WorkEntry.user_id.in_(users), WorkEntry.hours > 0,
                       WorkEntry.work_date.between(max(start, floor) if floor else start, last))
               .order_by(WorkEntry.work_date, WorkEntry.id))
    names = field_names(db)
    parts: dict[tuple[int, date], list[dict]] = {}
    for e in entries:
        parts.setdefault((e.user_id, e.work_date), []).append({
            "title": e.task.title, "place": place(e, names),
            "hours": _q(e.hours), "rate": _q(e.rate_snapshot),
        })
    return {uid: [{"date": d, **data[uid]["days"][d], "parts": parts.get((uid, d), [])}
                  for d in shown[uid]]
            for uid in users}


def _empty_weekly(start: date) -> dict:
    return {"weeks": [_new_week(start)], "ahead": ZERO, "owed": ZERO}


# Если у людей за одну неделю разное, неделя называется по первому из списка.
CALENDAR_STATES = ("due", "settled", "paid")


def _week_money(w: dict, limit: Decimal) -> tuple[str, Decimal]:
    """Что писать у недели человека (доска #60): (состояние, сумма именно за неё).

    due — ещё отдать (сумма — остаток, но не больше долга по счёту); paid — отдавать
    нечего, был аванс или нет (доска #72), сумма — заработанное за неделю, а без часов —
    сам аванс; settled — расчёт закрыт без «Выплачено», сумма за вычетом аванса;
    none — писать нечего.
    """
    status = w["status"]
    if status == "none":
        return "none", ZERO
    if status == "waiting":
        pay = min(w["remaining"], limit)
        if pay > 0:
            return "due", pay
        status = "paid"  # по счёту уже переплата
    if status == "settled" and w["net"] > 0:
        return status, w["net"]
    return "paid" if status == "advance" else status, w["gross"] or w["advances"]


def _nothing_owed(data: dict) -> bool:
    """Ни за одну неделю ничего не должны, и было за что (доска #72).

    Закрытый, но не отмеченный расчёт — не «выплачено»: эти деньги ещё не отдавали.
    """
    return (data["owed"] <= 0
            and any(w["gross"] or w["advances"] for w in data["weeks"])
            and not any(w["status"] == "settled" for w in data["weeks"]))


def calendar_of(people: list[dict]) -> list[dict]:
    """Недели календаря по возрастанию: {week_start, state, sum} по всем people.

    Пока хоть кому-то за неделю не отдано, сумма — только то, что ещё отдать.
    """
    by_week: dict[date, list[tuple[str, Decimal]]] = {}
    for data in people:
        limit = max(data["owed"], ZERO)
        for w in data["weeks"]:
            state, amount = _week_money(w, limit)
            if state != "none":
                by_week.setdefault(w["start"], []).append((state, amount))
    result = []
    for start in sorted(by_week):
        parts = by_week[start]
        state = min((s for s, _ in parts), key=CALENDAR_STATES.index)
        total = sum((a for s, a in parts if (s == "due") == (state == "due")), ZERO)
        result.append({"week_start": start, "state": state, "sum": _q(total)})
    return result


def person_week(data: dict, start: date) -> dict:
    """Строка человека за неделю start: сама неделя, долг до неё и сколько платить."""
    shown = next((w for w in data["weeks"] if w["start"] == start), None) or _new_week(start)
    debt = _q(sum((w["remaining"] for w in data["weeks"] if w["start"] < start), ZERO))
    # Платить можно не больше, чем должны сейчас: старая отрицательная выплата и выдача
    # вперёд вместе могут показать долг там, где по счёту уже переплата.
    limit = max(data["owed"], ZERO)
    to_pay = min(_q(shown["remaining"] + debt), limit)
    state, amount = _week_money(shown, limit)
    return {
        "state": state, "amount": amount,
        "hours": shown["hours"], "gross": shown["gross"], "advances": shown["advances"],
        "net": shown["net"], "remaining": shown["remaining"], "debt_before": debt,
        "by_advance": shown["by_advance"], "over": shown["over"],
        "advance_netted": shown["advance_netted"],
        "all_paid": _nothing_owed(data), "unrecorded": False,
        "to_pay": to_pay,
        "week_pay": min(shown["remaining"], limit) if shown["status"] == "waiting" else ZERO,
        "status": shown["status"], "paid_on": shown["paid_on"],
        "ahead": data["ahead"], "owed_now": data["owed"],
        # Все неотданные недели, не только показанная: у каждой своя «Выплачено»
        # (доски #32, #66).
        "due": [{"week_start": w["start"], "week_end": w["end"], "pay": min(w["remaining"], limit)}
                for w in data["weeks"]
                if w["status"] == "waiting" and min(w["remaining"], limit) > 0],
    }


def _unrecorded(db: Session, today: date, user_ids: list[int] | None = None) -> set[int]:
    """Кого назначали, а часы не записали: в «Всё выплачено» они не вошли (доска #72)."""
    return {r.user_id for r in without_hours(db, ledger_floor(db) or date.min, today)
            if user_ids is None or r.user_id in user_ids}


def clamp_week(db: Session, day: date | None) -> tuple[date, date, int]:
    """(начало показанной недели, начало текущей, день начала недели): будущее не листаем."""
    ws = get_week_start(db)
    cur = week_start_of(today_local(), ws)
    start = week_start_of(day, ws) if day else cur
    return min(start, cur), cur, ws


def _week_has_zero_rate(db: Session, first: date, last: date) -> bool:
    """Есть ли в эти дни часы по 0 €, в том числе у людей вовсе без ставки (их нет в
    entries у zero_rate_hours). Руководителю ставка не нужна."""
    floor = ledger_floor(db)
    return db.query(WorkEntry.id).join(User, User.id == WorkEntry.user_id).filter(
        WorkEntry.rate_snapshot == 0, WorkEntry.hours > 0, User.is_manager.is_(False),
        WorkEntry.work_date.between(max(first, floor) if floor else first, last),
    ).first() is not None


def weekly_overview(db: Session, day: date | None) -> dict:
    """Экран «Деньги» руководителя за неделю: по человеку неделя, долг и «выплатить»."""
    today = today_local()
    start, cur, ws = clamp_week(db, day)
    data = weekly_by_user(db, today, ws)
    zero = zero_rate_hours(db)
    unpaid = unpaid_payouts(db)
    not_given = {x["user_id"] for x in unpaid}
    unrecorded = _unrecorded(db, today)
    days = _week_days(db, data, start, today)
    end = start + timedelta(days=6)
    rows = []
    for u in db.query(User).order_by(User.name):
        d = data.get(u.id)
        if d is None and not u.is_active:
            continue
        d = d or _empty_weekly(cur)
        p = person_week(d, start)
        zero_hours = zero[u.id]["hours"] if u.id in zero else ZERO
        if not u.is_active and not (
                p["gross"] or p["advances"] or p["to_pay"] or p["owed_now"] or zero_hours):
            continue
        p["all_paid"] = p["all_paid"] and u.id not in not_given and not (
            zero_hours and not u.is_manager)
        p["unrecorded"] = p["all_paid"] and u.id in unrecorded
        rows.append({
            "user_id": u.id, "name": u.name, "is_active": u.is_active,
            "rate": _q(u.hourly_rate), "is_manager": u.is_manager, **p,
            "days": days.get(u.id, []),
            "zero_hours": zero_hours,
            "open": bool(p["gross"] or p["advances"] or p["to_pay"] or p["ahead"] or zero_hours),
        })
    keys = ("hours", "gross", "advances", "remaining", "debt_before", "to_pay", "week_pay")
    totals = {k: _q(sum((r[k] for r in rows), ZERO)) for k in keys}
    firsts = [d["weeks"][0]["start"] for d in data.values()]
    return {
        "week_start": start, "week_end": end,
        "is_current": start == cur, "today": today, "start_day": ws,
        # Отметка «всем выплачено» говорит рядом, если посчитано не всё (доска #62).
        "hours_missing": bool(without_hours(db, start, min(end, today))),
        "zero_rate": _week_has_zero_rate(db, start, min(end, today)),
        "first_week": min(firsts) if firsts else cur,
        "calendar": calendar_of(list(data.values())),
        "rows": rows, "totals": totals, "unpaid": unpaid,
    }


def worker_weeks(db: Session, user_id: int, day: date | None) -> dict:
    """«Мои деньги» работника и карточка человека: показанная неделя и календарь."""
    today = today_local()
    start, cur, ws = clamp_week(db, day)
    data = weekly_by_user(db, today, ws, [user_id]).get(user_id) or _empty_weekly(cur)
    person = person_week(data, start)
    if person["all_paid"]:
        person["all_paid"] = not (
            any(x["user_id"] == user_id for x in unpaid_payouts(db))
            or (zero_rate_hours(db, [user_id]) and not db.get(User, user_id).is_manager))
        person["unrecorded"] = person["all_paid"] and bool(_unrecorded(db, today, [user_id]))
    return {
        "week_start": start, "week_end": start + timedelta(days=6),
        "is_current": start == cur, "first_week": data["weeks"][0]["start"],
        "start_day": ws, **person, "calendar": calendar_of([data]),
        "days": _week_days(db, {user_id: data}, start, today).get(user_id, []),
    }


def money_json(value):
    """Деньги и часы наружу строками «12.50»: через float они бы не попали в API."""
    if isinstance(value, Decimal):
        return str(_q(value))
    if isinstance(value, dict):
        return {k: money_json(v) for k, v in value.items()}
    if isinstance(value, list):
        return [money_json(v) for v in value]
    return value
