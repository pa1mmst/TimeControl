"""Голосом: авансы, выплаты, отмена, начало недели (доска #78).

Долги модели не показывают: «отдай всё» она превращает в команду, а сумму считает этот код
из того же счёта, что «Деньги». После «Да» сервер сверит её ещё раз (expected).
"""
from collections import Counter
from decimal import Decimal

from app.limits import MAX_AMOUNT, check_advance_date
from app.models import Advance, User
from app.services import payroll
from app.services.command import draft as d
from app.services.command.plan import Planner, Thing, handles

SHOW_PAYMENTS = 15  # из скольких последних выбирать, что отменить


def _untouched(p: Planner, people: list[Thing]) -> None:
    """Долг посчитан до фразы: после её же часов или авансов сумма была бы другой."""
    if any(w.ref in p.money for w in people):
        raise p.stop("cmd_no_money_mixed")


@handles("advance")
def advance(p: Planner, c: d.Advance, i: int) -> None:
    day = c.day or p.today
    check_advance_date(day)
    people = p.people(c, i)
    amount = p.number(i, "amount", c.amount, p.t("cmd_q_amount"), unit="€", about=people)
    if amount > MAX_AMOUNT:
        raise p.stop("err_amount_range", max=int(MAX_AMOUNT))
    s = p.step(i)
    s.notes.append(p.day_name(day))
    given: Counter = Counter()
    for a in p.db.query(Advance).filter(payroll.LIVE_ADVANCE, Advance.date == day):
        given[a.user_id] += a.amount
    for w in people:
        s.row(w.name, p.euro(amount), big=True, note=p.t(
            "cmd_note_given", sum=p.euro(given[w.ref])) if w.ref in given else "")
        s.call("POST", "/api/payroll/advances", {
            "user_id": w.ref, "amount": str(amount), "date": day.isoformat(),
            "created_by": p.actor.id, "request_id": p.sent(i, w.ref)}, who=w.name)
        p.money.add(w.ref)
    if len(people) > 1:
        s.notes.append(p.t("cmd_note_total", sum=p.euro(amount * len(people))))


@handles("pay")
def pay(p: Planner, c: d.Pay, i: int) -> None:
    ws = payroll.get_week_start(p.db)
    week = None if c.week is None else payroll.week_start_of(c.week, ws)
    owed = {uid: r["net"] for uid, r in payroll.owed_by_user(p.db, p.today).items()}

    def with_debt() -> list[Thing]:
        users = p.db.query(User).filter(User.id.in_([u for u, net in owed.items() if net > 0]))
        return [Thing(u.id, u.name, row=u) for u in sorted(users, key=lambda u: u.name.lower())]

    people = p.people(c, i, with_debt)
    if not people:
        raise p.stop("cmd_no_debt")
    _untouched(p, people)
    amount = None if c.all and not c.amount else p.number(
        i, "amount", c.amount, p.t("cmd_q_amount"), unit="€", about=people)
    limits = {w.ref: owed.get(w.ref, payroll.ZERO) for w in people}
    if week is not None:
        weekly = payroll.weekly_by_user(p.db, p.today, ws, [w.ref for w in people if not w.new])
        limits = {w.ref: payroll.person_week(weekly[w.ref], week)["week_pay"]
                  if w.ref in weekly else payroll.ZERO for w in people}
    s = p.step(i)
    if week is not None:
        s.notes.append(p.t("cmd_week", d=week))
    amounts: dict[str, str] = {}
    total = Decimal(0)
    today: Counter = Counter()
    for g in payroll.given_history(p.db, None, 1000)["items"]:
        if g["kind"] == "payout" and g["date"] == p.today and not g["cancelled_at"]:
            today[g["user_id"]] += g["amount"]
    for w in people:
        limit = limits[w.ref]
        give = limit if amount is None else amount
        if limit <= 0:
            s.row(w.name, note=p.t("cmd_note_no_debt"), off=True)
        elif give > limit:
            s.row(w.name, p.euro(give), note=p.t("cmd_note_over_debt", sum=p.euro(limit)), off=True)
        else:
            left = owed[w.ref] - give
            paid = today[w.ref]
            s.row(w.name, p.euro(give), big=True, note="; ".join(filter(None, [
                paid and p.t("cmd_note_paid_today", sum=p.euro(paid)),
                left > 0 and p.t("cmd_note_left_debt", sum=p.euro(left))])))
            amounts[str(w.ref)] = str(give)
            total += give
            p.money.add(w.ref)
    if len(amounts) > 1:
        s.notes.append(p.t("cmd_note_total", sum=p.euro(total)))
    if amounts:
        s.call("POST", "/api/payroll/pay", {
            "amounts": amounts, "expected": {uid: str(owed[int(uid)]) for uid in amounts},
            "week": week.isoformat() if week else None, "request_id": p.sent(i)})


@handles("cancel_money")
def cancel_money(p: Planner, c: d.CancelMoney, i: int) -> None:
    who = p.one("person", c.person, i)
    _untouched(p, [who])
    given = [] if who.new else [
        g for g in payroll.given_history(p.db, who.ref, 1000)["items"] if not g["cancelled_at"]]
    if not given:
        raise p.stop("cmd_no_payments", name=who.name)
    fits = [g for g in given if (c.kind is None or g["kind"] == c.kind)
            and (c.amount is None or g["amount"] == c.amount)
            and (c.day is None or g["date"] == c.day)]

    def thing(g: dict) -> Thing:
        return Thing(f"{g['kind']}-{g['id']}", p.euro(g["amount"]),
                     f"{p.t('cmd_' + g['kind'])}, {p.day_name(g['date'])}", g)

    # Ничего не подошло — показать последние: сумму могли расслышать неверно.
    shown = [thing(g) for g in (fits or given)[:SHOW_PAYMENTS]]
    it = shown[0] if len(fits) == 1 else p.choose(
        f"c{i}.payment", i, "payment", p.t("cmd_q_payment", name=who.name), among=shown)
    s = p.step(i)
    s.row(who.name, it.name, note=it.sub, big=True)
    s.notes.append(p.t("cmd_note_cancel"))
    kind = "advances" if it.row["kind"] == "advance" else "payouts"
    s.call("POST", f"/api/payroll/{kind}/{it.row['id']}/cancel")
    p.money.add(who.ref)


@handles("recalc_zero")
def recalc_zero(p: Planner, c: d.RecalcZero, i: int) -> None:
    zero = payroll.zero_rate_hours(p.db)

    def with_zero() -> list[Thing]:
        users = p.db.query(User).filter(User.id.in_(zero))
        return [Thing(u.id, u.name, row=u) for u in sorted(users, key=lambda u: u.name.lower())]

    people = p.people(c, i, with_zero)
    if not any(w.ref in zero for w in people):
        raise p.stop("cmd_no_zero")
    _untouched(p, people)
    s = p.step(i)
    for w in people:
        found = zero.get(w.ref)
        if found is None:
            s.row(w.name, note=p.t("cmd_note_no_zero"), off=True)
            continue
        hours = p.t("cmd_hours", h=found["hours"])
        if found["amount"] is None:
            s.row(w.name, hours, note=p.t("cmd_note_zero_no_rate"), off=True)
            continue
        s.row(w.name, f"+{p.euro(found['amount'])}", note=hours, big=True)
        s.call("POST", f"/api/users/{w.ref}/recalc-zero-rate",
               {"hours": str(found["hours"]), "amount": str(found["amount"])}, who=w.name)
        p.money.add(w.ref)
    s.notes.append(p.t("cmd_note_recalc"))


@handles("mark_paid")
def mark_paid(p: Planner, c: d.MarkPaid, i: int) -> None:
    unpaid = payroll.unpaid_payouts(p.db)
    ids = {g["user_id"] for g in unpaid}

    def waiting() -> list[Thing]:
        return [Thing(g["user_id"], g["name"], row=g) for g in unpaid]

    people = {w.ref: w for w in p.people(c, i, waiting)}
    if not ids & set(people):
        raise p.stop("cmd_no_unpaid")
    s = p.step(i)
    for g in unpaid:
        if g["user_id"] not in people:
            continue
        s.row(g["name"], p.euro(g["net"]), note=p.day_name(g["date"]), big=True)
        for payout in g["ids"]:
            s.call("PATCH", f"/api/payroll/payouts/{payout}",
                   {"status": "paid", "actor_id": p.actor.id}, who=g["name"])
    s.notes.append(p.t("cmd_note_mark_paid"))


@handles("week_start")
def week_start(p: Planner, c: d.WeekStart, i: int) -> None:
    now = payroll.get_week_start(p.db)
    names = p.t("cmd_weekdays").split(",")
    s = p.step(i)
    if now == c.weekday:
        s.row(names[now], note=p.t("cmd_note_same"), off=True)
        return
    s.row(names[c.weekday], was=names[now], big=True)
    s.call("PUT", "/api/payroll/week-start", {"week_start": c.weekday})
