"""Сервер с выдуманными людьми для картинок вопросов работника (доска #83). Код приложения не меняется.

    python docs/plans/83/serve.py <порт>    # вход: tg_id 555000222 (ru), 555000333 (es)
"""
import os
import sys
import tempfile
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
os.environ |= {"BOT_TOKEN": "12345:browser-test-token", "BOT_WEBHOOK_SECRET": "test", "ENV": "test",
               "BOT_USERNAME": "test_farm_bot",
               "DATABASE_URL": "sqlite:///" + (Path(tempfile.mkdtemp()) / "shots.db").as_posix()}
port = int(sys.argv[1])

import uvicorn  # noqa: E402

import app.models as m  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.tz import today_local  # noqa: E402

today = today_local()
monday = today - timedelta(days=today.weekday())

Base.metadata.create_all(engine)
with SessionLocal() as db:
    def add(obj):
        db.add(obj)
        db.flush()
        return obj

    boss = add(m.User(tg_id=555000111, name="Павел", is_manager=True, hourly_rate=Decimal(0),
                      lang=m.Lang.ru))
    workers = [add(m.User(tg_id=tg, name=name, hourly_rate=Decimal(12), lang=lang))
               for tg, name, lang in ((555000222, "Тарас Шевчук", m.Lang.ru),
                                      (555000333, "Juan García", m.Lang.es))]
    client = add(m.Client(name="Finca Ejemplo"))
    field = add(m.Location(client_id=client.id, name="La Loma",
                           note="После заправки второй поворот направо.",
                           lat=39.47, lon=-0.38))
    job = add(m.Task(title="Мандарины", client_id=client.id, status=m.TaskStatus.active,
                     created_by=boss.id, date_start=monday))
    add(m.TaskLocation(task_id=job.id, location_id=field.id))
    for w in workers:
        add(m.TaskAssignment(task_id=job.id, user_id=w.id))
        add(m.DayAssignment(task_id=job.id, user_id=w.id, work_date=today, created_by=boss.id))
        # Пн 8 ч, вт 7 ч, ср 5,5 ч по 12 € = 246 €; аванс 50 € во вторник: осталось 196 €.
        for shift, hours in ((0, "8"), (1, "7"), (2, "5.5")):
            add(m.WorkEntry(user_id=w.id, task_id=job.id, location_id=field.id,
                            work_date=monday + timedelta(days=shift), hours=Decimal(hours),
                            rate_snapshot=w.hourly_rate, entered_by=boss.id))
        add(m.Advance(user_id=w.id, amount=Decimal(50), date=monday + timedelta(days=1),
                      created_by=boss.id))
    add(m.InventoryItem(name="Секатор", stock=0,
                        holdings=[m.InventoryHolding(user_id=workers[0].id, qty=1)]))
    db.commit()

uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
