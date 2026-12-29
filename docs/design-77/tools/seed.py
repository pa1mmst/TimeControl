"""Данные для картинок к доске #77: прошлая неделя трёх человек. Имена вымышленные.

Запуск из корня проекта: DATABASE_URL=sqlite:///<путь>/77.db python docs/design-77/tools/seed.py
"""
import json
import os
import sys
from datetime import datetime, timedelta
from decimal import Decimal as D

sys.path.insert(0, os.getcwd())
from sqlalchemy.orm import Session

import app.models as m
from app.db import Base, engine
from app.services import payroll as P
from app.tz import today_local

Base.metadata.create_all(engine)
today = today_local()

with Session(engine) as s:
    def add(obj):
        s.add(obj)
        s.flush()
        return obj

    mgr = add(m.User(tg_id=700000001, name="Анна Руководитель", is_manager=True,
                     hourly_rate=D(0), lang=m.Lang.ru))
    client = add(m.Client(name="Antonio Pérez"))
    field = add(m.Location(client_id=client.id, name="Mandarinas, campo 3"))
    monday = P.week_start_of(today, P.get_week_start(s)) - timedelta(days=7)

    def job(title):
        task = add(m.Task(title=title, client_id=client.id, status=m.TaskStatus.done,
                          created_by=mgr.id, date_start=monday, date_end=monday + timedelta(days=6)))
        add(m.TaskLocation(task_id=task.id, location_id=field.id))
        return task

    jobs = {name: job(name) for name in ("Сбор мандаринов", "Сбор киви", "Полив", "Обрезка")}

    def worker(tg, name, rate, days):
        """days: (номер дня, работа, часы, ставка)."""
        user = add(m.User(tg_id=tg, name=name, hourly_rate=D(rate), lang=m.Lang.ru))
        for offset, title, hours, at in days:
            add(m.WorkEntry(user_id=user.id, task_id=jobs[title].id, location_id=field.id,
                            work_date=monday + timedelta(days=offset), hours=D(hours),
                            rate_snapshot=D(at), entered_by=mgr.id))
        return user

    taras = worker(700000100, "Тарас Коваленко", "8", [
        (0, "Сбор мандаринов", "8", "8"),
        (1, "Сбор мандаринов", "8", "8"),
        (2, "Сбор киви", "4", "8"),
        (2, "Полив", "4.5", "8"),
    ])
    oksana = worker(700000101, "Оксана Мельник", "9", [
        (0, "Обрезка", "8", "8"),
        (2, "Обрезка", "4", "9"),
        (2, "Полив", "3.25", "9"),
        (5, "Сбор киви", "6", "0"),
    ])
    bogdan = worker(700000102, "Богдан Шевчук", "8", [
        (0, "Сбор мандаринов", "8", "8"),
        (3, "Сбор мандаринов", "6", "8"),
    ])

    def advance(user, offset, amount):
        add(m.Advance(user_id=user.id, amount=D(amount), date=monday + timedelta(days=offset),
                      created_by=mgr.id))

    advance(taras, 1, "50")
    advance(bogdan, 2, "200")
    paid_at = datetime.combine(monday + timedelta(days=6), datetime.min.time()).replace(hour=18)
    payout = add(m.Payout(
        user_id=taras.id, period_start=monday, period_end=monday + timedelta(days=6),
        gross=D("90"), advances_total=D("50"), net=D("40"), status=m.PayoutStatus.paid,
        paid_at=paid_at, for_week=monday))
    add(m.AuditLog(actor_id=mgr.id, entity="payouts", entity_id=payout.id, field=P.PAYMENT_FIELD,
                   old_value="146", new_value="40", reason=f"week {monday.isoformat()}"))
    s.commit()
    data = P.weekly_by_user(s, today, P.get_week_start(s))
    print(json.dumps({
        "week": monday.isoformat(),
        "manager": mgr.tg_id,
        "users": {u.name: {"id": u.id, "tg_id": u.tg_id} for u in (taras, oksana, bogdan)},
        "check": {u.name: P.money_json(P.person_week(data[u.id], monday))
                  for u in (taras, oksana, bogdan)},
    }, ensure_ascii=False, default=str))
