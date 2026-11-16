"""Сид данных для браузерных e2e-сценариев (Playwright).

DATABASE_URL задаёт обёртка (tests/browser/conftest.py) ДО импорта app.*.
Создаёт менеджера и работника (ставка 10 €/ч), клиента с локацией
и одно активное задание на сегодня с назначением работнику.
"""

from datetime import date

from sqlalchemy.orm import Session

from app.db import Base, engine
import app.models as m

MGR_TG_ID = 555000111
WRK_TG_ID = 555000222


def seed(db_url: str) -> dict:
    import os
    os.environ['DATABASE_URL'] = db_url

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    s = Session(engine)
    try:
        mg = m.User(tg_id=MGR_TG_ID, name='Test Manager',
                    is_manager=True, lang=m.Lang.ru)
        w = m.User(tg_id=WRK_TG_ID, name='Petr Worker', is_manager=False,
                   lang=m.Lang.ru, hourly_rate='10.00')
        s.add_all([mg, w])
        s.flush()
        cl = m.Client(name='Test Farm')
        s.add(cl)
        s.flush()
        loc = m.Location(name='Field 1', client_id=cl.id)
        s.add(loc)
        s.flush()
        today = date.today()
        tk = m.Task(title='Собрать яблоки', status=m.TaskStatus.active,
                    date_start=today, date_end=today, created_by=mg.id,
                    client_id=cl.id)
        s.add(tk)
        s.flush()
        s.add(m.TaskLocation(task_id=tk.id, location_id=loc.id))
        s.add(m.TaskAssignment(task_id=tk.id, user_id=w.id))
        s.commit()
        return {'mgr': mg.id, 'wrk': w.id, 'client': cl.id, 'task': tk.id}
    finally:
        s.close()
