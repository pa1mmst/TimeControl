"""Картинки для доски #79: база аудита (#74) плюс декабрь у одного заказчика; текст отчёта считается из неё.

Из корня проекта, с тем же окружением, что docs/design-audit-74/tools/up.sh:
    DATABASE_URL=sqlite:///<папка вне репозитория>/79.db python docs/design-79/tools/seed.py <папка>
Это черновик для картинок, не код приложения.
"""
import json
import os
import random
import subprocess
import sys
from datetime import date, timedelta
from decimal import Decimal

sys.path.insert(0, os.getcwd())
from sqlalchemy.orm import Session, selectinload

import app.models as m
from app.db import engine
from app.services.fields import client_of, entry_fields, field_clients, field_names

OUT = sys.argv[1]
CLIENT = "Antonio Pérez Lloret"
FROM, TO = date(2026, 12, 1), date(2026, 12, 28)
WEEK = (date(2026, 12, 21), date(2026, 12, 27))
# перевод названий работ: в картинках так, как предложило бы приложение
ES = {
    "Сбор мандаринов": "Recogida de mandarinas", "Обрезка деревьев": "Poda",
    "Сбор киви": "Recogida de kiwis", "Прополка": "Deshierbe", "Сбор хурмы": "Recogida de caquis",
    "Полив": "Riego", "Уборка веток": "Retirada de ramas",
    "Обрезка и вынос веток после обрезки к дороге": "Poda y retirada de ramas hasta el camino",
}
DAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]

seed = subprocess.run([sys.executable, "docs/design-audit-74/tools/seed_big.py"], capture_output=True,
                      text=True, encoding="utf-8", check=True).stdout.strip().splitlines()[-1]

random.seed(79)
with Session(engine) as s:
    client = s.query(m.Client).filter_by(name=CLIENT).one()
    fields = {f.name: f for f in client.locations}
    people = s.query(m.User).filter(m.User.is_active, ~m.User.is_manager, m.User.hourly_rate > 0).all()
    mgr = s.query(m.User).filter_by(is_manager=True).one()
    jobs = [("Сбор мандаринов", "Mandarinas, campo 3"), ("Обрезка деревьев", "Kakis, campo 5")]
    tasks = []
    for title, field in jobs:
        t = m.Task(title=title, client_id=client.id, status=m.TaskStatus.active, created_by=mgr.id, date_start=FROM)
        s.add(t)
        s.flush()
        s.add(m.TaskLocation(task_id=t.id, location_id=fields[field].id))
        tasks.append(t)
    d = FROM
    while d <= TO:
        if d.weekday() < 6 and d.day not in (8, 25):
            free = [u for u in people if not s.query(m.WorkEntry).filter_by(user_id=u.id, work_date=d).count()]
            random.shuffle(free)
            crews = [free[:5]]
            if d.weekday() in (1, 3):
                crews.append(free[5:8])
            for t, crew in zip(tasks, crews, strict=False):
                hours = Decimal(random.choice(["7", "7.5", "8", "8", "8"]))
                for u in crew:
                    s.add(m.WorkEntry(user_id=u.id, task_id=t.id, work_date=d, hours=hours,
                                      rate_snapshot=u.hourly_rate, entered_by=mgr.id))
            s.flush()
        d += timedelta(days=1)
    s.commit()


UK = dict(zip("абвгдежзийклмнопрстуфхцчшщюяіїєґыэёъь",
              ["a", "b", "v", "h", "d", "e", "zh", "z", "y", "i", "k", "l", "m", "n", "o", "p", "r", "s", "t", "u",
               "f", "kh", "ts", "ch", "sh", "shch", "iu", "ia", "i", "i", "ie", "g", "y", "e", "e", "", ""]))
RU = UK | {"г": "g", "и": "i", "й": "y", "ю": "yu", "я": "ya", "ё": "yo"}


def latin(user):
    """Имя латиницей: в испанском тексте кириллицу не прочитают."""
    table = UK if user.lang == m.Lang.uk else RU
    out = []
    for ch in user.name:
        t = table.get(ch.lower(), ch)
        out.append(t.capitalize() if ch.isupper() else t)
    return "".join(out)


def num(v):
    return f"{Decimal(v).normalize():f}".replace(".", ",")


def people_es(n):
    return f"{n} persona" if n == 1 else f"{n} personas"


def period_es(a, b):
    start = f"{a.day}" if a.month == b.month else f"{a.day} de diciembre"
    return f"Del {start} al {b.day} de diciembre de {b.year}"


def report(start, end, names_shown):
    with Session(engine) as s:
        cid = s.query(m.Client).filter_by(name=CLIENT).one().id
        owners, names = field_clients(s), field_names(s)
        q = (s.query(m.WorkEntry)
             .filter(m.WorkEntry.hours > 0, m.WorkEntry.work_date >= start, m.WorkEntry.work_date <= end)
             .options(selectinload(m.WorkEntry.task).selectinload(m.Task.locations),
                      selectinload(m.WorkEntry.user)))
        rows = [e for e in q if client_of(e, owners) == cid]
        days, fields, titles = {}, set(), set()
        for e in rows:
            place = ", ".join(names[i] for i in entry_fields(e)) or "Sin parcela"
            title = ES.get(e.task.title, e.task.title)
            fields.add(place)
            titles.add(title)
            days.setdefault(e.work_date, {}).setdefault((title, place), []).append(e)
        out = ["Informe de trabajo", f"Cliente: {CLIENT}", period_es(start, end), "",
               "Trabajos: " + ", ".join(sorted(titles)), "Parcelas: " + " · ".join(sorted(fields))]
        for d in sorted(days):
            all_day = [e for es in days[d].values() for e in es]
            count = people_es(len({e.user_id for e in all_day}))
            head = f"{DAYS[d.weekday()].capitalize()} {d.day} de diciembre"
            out += ["", f"{head} — {count}, {num(sum(e.hours for e in all_day))} h"]
            for (title, place), es in sorted(days[d].items()):
                line = f"• {title} ({place})"
                if len(days[d]) > 1:
                    line += f": {people_es(len(es))}, {num(sum(e.hours for e in es))} h"
                out.append(line)
                if names_shown:
                    out.append("   " + ", ".join(sorted(f"{latin(e.user)} {num(e.hours)} h" for e in es)))
        total = sum((e.hours for e in rows), Decimal(0))
        out += ["", f"Total: {num(total)} horas"]
        return {"text": "\n".join(out), "total": num(total), "days": len(days)}


with open(os.path.join(OUT, "report.json"), "w", encoding="utf-8") as f:
    json.dump({"month": report(FROM, TO, False), "week": report(*WEEK, False),
               "week_names": report(*WEEK, True)}, f, ensure_ascii=False)
print(seed)
