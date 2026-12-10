"""«Сегодня» руководителя (доска #11, шаг 3): кого показываем в задании.

Деактивированный человек остаётся назначенным на задание, но записать ему часы
нельзя. На «Сегодня» он не должен висеть с «нет» и попадать в «Остальным по 8 ч»;
если часы за сегодня у него уже есть — показываем (они в итогах).
"""
from decimal import Decimal

from app.db import SessionLocal
from app.models import Client, Task, TaskAssignment, TaskStatus, User, WorkEntry
from app.tz import today_local
from tests.conftest import init_for, seed_manager


def test_inactive_assignee_without_hours_is_hidden(fresh_db, client):
    boss = seed_manager()
    today = today_local()
    db = SessionLocal()
    active = User(name="Активный", hourly_rate=Decimal("10.00"), is_active=True)
    gone = User(name="Ушёл", hourly_rate=Decimal("10.00"), is_active=False)
    gone_hours = User(name="Ушёл с часами", hourly_rate=Decimal("10.00"), is_active=False)
    cl = Client(name="Ферма")
    db.add_all([active, gone, gone_hours, cl])
    db.commit()
    task = Task(title="Полив", client_id=cl.id, status=TaskStatus.active,
                created_by=boss["id"], date_start=today)
    db.add(task)
    db.commit()
    for u in (active, gone, gone_hours):
        db.add(TaskAssignment(task_id=task.id, user_id=u.id))
    db.add(WorkEntry(user_id=gone_hours.id, task_id=task.id, work_date=today,
                     hours=Decimal(5), rate_snapshot=Decimal("10.00"), entered_by=boss["id"]))
    db.commit()
    ids = {"active": active.id, "gone": gone.id, "gone_hours": gone_hours.id, "task": task.id}
    db.close()

    r = client.get("/api/dashboard/today", headers=init_for(boss))
    assert r.status_code == 200, r.text
    d = r.json()
    tk = next(t for t in d["tasks"] if t["id"] == ids["task"])
    shown = {w["user_id"] for w in tk["workers"]}
    assert shown == {ids["active"], ids["gone_hours"]}, tk["workers"]
    assert Decimal(str(d["hours_today"])) == 5
