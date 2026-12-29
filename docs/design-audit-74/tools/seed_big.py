"""Данные для аудита вида (доска #74): 30 человек, 14 заказчиков, 5 недель часов и выплат. Имена вымышленные.

Запускает up.sh; база новая, путь в DATABASE_URL.
"""
import json
import os
import random
import sys
from datetime import datetime, timedelta
from decimal import Decimal as D

sys.path.insert(0, os.getcwd())
from sqlalchemy.orm import Session

import app.models as m
from app.db import Base, engine
from app.tz import today_local

random.seed(7)
EMPTY = len(sys.argv) > 1 and sys.argv[1] == "empty"
LANG = sys.argv[2] if len(sys.argv) > 2 else "ru"
Base.metadata.create_all(engine)
today = today_local()
W = [("Тарас Коваленко","12.50"),("Оксана Мельник","11"),("Богдан Шевчук","10.50"),("Ahmed Benali","12"),
("Youssef El Amrani","13"),("Fatima Zahra Idrissi","11"),("Juan García","11"),("Fernando López","12"),
("Олександра Костянтинівна Білоцерківська","11.50"),("Mohammed Abdelkader Bouazzaoui Ziani","11.50"),
("Иван Петров","10"),("Олег Иванов","10"),("Марія Гончаренко","11"),("Сергій Бондар","12"),("Наталія Кравець","11"),
("Rachid Alaoui","11.50"),("Khadija Benslimane","11"),("Hassan Ouazzani","12"),("José Antonio Fernández de la Cruz","12.50"),
("María del Carmen Rodríguez","11"),("Pedro Sánchez","11"),("Василь Ткаченко","12"),("Ірина Лисенко","11"),
("Андрій Поліщук","12"),("Дмитро Савченко","11.50"),("Said Mansouri","11"),("Omar Tazi","11"),("Lucía Moreno","11"),
("Микола Руденко","12"),("Аліна Захарченко","0")]
C = [("Antonio Pérez Lloret",["Mandarinas, campo 3","Kakis, campo 5","Mandarinas, campo 7"]),
("Manuel Ruiz Navarro",["Kiwis, campo 1","Kiwis, campo 2"]),
("Cooperativa Agrícola San Isidro de Benicarló",["Parcela grande junto a la carretera de Alcalà de Xivert, km 4","Naranjas, campo 2","Naranjas, campo 4","Limones, campo 9","Alcachofas, campo 1","Olivos viejos"]),
("Vicente Soler",["Naranjas, campo 1"]),("Рамон Ферер",["Поле у дороги"]),("José Luis Martí",["Aguacates, campo 1","Aguacates, campo 2"]),
("Hermanos Climent",["Caquis norte","Caquis sur","Granados"]),("Amparo Vidal",["Mandarinas, campo 1"]),("Finca Las Palmeras",["Bloque A","Bloque B","Bloque C","Bloque D"]),
("Salvador Peris",["Melocotones"]),("Carmen Ibáñez",["Viña vieja"]),("Rosa Gil",["Almendros"]),("Miguel Torres",["Tomates"]),("Enrique Blasco",["Лимоны, поле 2"])]
with Session(engine) as s:
    def add(o): s.add(o); s.flush(); return o
    mgr = add(m.User(tg_id=700000001, name="Анна Руководитель", is_manager=True, hourly_rate=D(0), lang=m.Lang(LANG)))
    out = {"manager": {"id": mgr.id, "tg_id": 700000001}}
    if EMPTY:
        w = add(m.User(tg_id=700000002, name="Тарас Коваленко", hourly_rate=D("12.5"), lang=m.Lang.ru))
        out["worker"] = {"id": w.id, "tg_id": w.tg_id}
        s.commit(); print(json.dumps(out)); sys.exit()
    ws = []
    for i, (n, r) in enumerate(W):
        ws.append(add(m.User(tg_id=700000100+i if i % 6 != 5 else None, name=n, hourly_rate=D(r), phone=f"+34600000{i:03d}",
                             lang=[m.Lang.uk, m.Lang.ru, m.Lang.es][i % 3])))
    for n in ("Петро Зубко", "Karim Haddad"):
        add(m.User(name=n, hourly_rate=D(11), is_active=False, lang=m.Lang.uk))
    locs = []
    for n, fs in C:
        c = add(m.Client(name=n))
        for k, f in enumerate(fs):
            locs.append(add(m.Location(client_id=c.id, name=f, lat=39.9+k/100 if k % 3 != 2 else None, lon=-0.1 if k % 3 != 2 else None,
              note="Въезд со стороны канала, после белого дома налево. Ворота закрыть за собой." if k == 0 else None,
              place="Benicarló, polígono 12, parcela 45" if k == 0 else None)))
    L = {l.name: l for l in locs}
    def job(title, ls, start, status=m.TaskStatus.active, end=None):
        t = add(m.Task(title=title, client_id=ls[0].client_id, status=status, created_by=mgr.id, date_start=start, date_end=end))
        for l in ls: add(m.TaskLocation(task_id=t.id, location_id=l.id))
        return t
    def hrs(t, u, d, h):
        loc = s.query(m.TaskLocation).filter_by(task_id=t.id).first().location_id
        add(m.WorkEntry(user_id=u.id, task_id=t.id, location_id=loc, work_date=d, hours=D(str(h)), rate_snapshot=u.hourly_rate, entered_by=mgr.id))
    def asg(t, u, d): add(m.DayAssignment(work_date=d, user_id=u.id, task_id=t.id, created_by=mgr.id))
    member = set()
    def mem(t, u):
        if (t.id, u.id) not in member:
            member.add((t.id, u.id)); add(m.TaskAssignment(task_id=t.id, user_id=u.id))
    # history: 5 weeks, mostly finished jobs
    titles = ["Сбор мандаринов", "Обрезка деревьев", "Сбор киви", "Прополка", "Сбор хурмы", "Полив", "Уборка веток"]
    for back in range(36, 1, -1):
        d = today - timedelta(days=back)
        if d.weekday() == 6: continue
        crew = random.sample(ws, 24)
        for j in range(3):
            t = job(titles[(back+j) % 7], [locs[(back*3+j) % len(locs)]], d, m.TaskStatus.done, d)
            for u in crew[j*8:j*8+8]:
                mem(t, u); asg(t, u, d); hrs(t, u, d, random.choice([6, 7, 7.5, 8, 8, 8, 8, 9, 10]))
    y = today - timedelta(days=1)
    a = job("Сбор мандаринов", [L["Mandarinas, campo 3"]], y)
    b = job("Обрезка и вынос веток после обрезки к дороге", [L["Parcela grande junto a la carretera de Alcalà de Xivert, km 4"]], y - timedelta(days=3))
    c = job("Сбор киви", [L["Kiwis, campo 1"]], y, m.TaskStatus.done, y)
    for u in ws[:10]: mem(a, u); asg(a, u, y); hrs(a, u, y, 8)
    for u in ws[10:16]: mem(b, u); asg(b, u, y); hrs(b, u, y, random.choice([7, 8, 6.5]))
    for u in ws[16:21]: mem(c, u); asg(c, u, y); hrs(c, u, y, 9)
    # today
    for u in ws[:10]: asg(a, u, today)
    for u in ws[:4]: hrs(a, u, today, 8)
    for u in ws[10:16]: asg(b, u, today)
    e = job("Полив", [L["Naranjas, campo 2"], L["Naranjas, campo 4"]], today)
    for u in ws[16:20]: mem(e, u); asg(e, u, today)
    job("Сбор авокадо", [L["Aguacates, campo 1"]], today + timedelta(days=2))
    for i in (0, 0, 3, 6, 9, 12, 18):
        add(m.Advance(user_id=ws[i].id, amount=D(random.choice([50, 100, 200])), date=today - timedelta(days=random.randint(1, 20)), created_by=mgr.id))
    items = [("Секатор",12,[(0,2),(3,1),(8,1)]),("Лестница алюминиевая трёхсекционная 4,5 м",3,[(0,1),(10,1)]),("Ящики пластиковые",140,[(0,30),(1,20),(9,45)]),
      ("Перчатки",25,[(0,1),(1,1),(2,1),(4,1)]),("Бензопила Stihl",0,[(0,1)]),("Рация",2,[(5,1)]),("Ключи от сарая",1,[(0,1)]),("Опрыскиватель",4,[]),("Каска",6,[(7,1)]),
      ("Тачка",3,[]),("Канистра 20 л",5,[(6,2)]),("Аптечка",2,[])]
    for n, st, hs in items:
        add(m.InventoryItem(name=n, stock=st, holdings=[m.InventoryHolding(user_id=ws[i].id, qty=q) for i, q in hs]))
    s.commit()
    # pay out weeks older than ~2 weeks through the real service
    from app.services import payroll as P
    P_week = P.week_start_of(today, P.get_week_start(s))
    for i, u in enumerate(ws):
        for back in range(6, 0, -1):
            wk = P_week - timedelta(days=7*back)
            if back == 1 and i % 3: continue
            if back == 2 and i in (4, 11): continue
            row = P.person_week(P.weekly_by_user(s, today, P.get_week_start(s), [u.id])[u.id], wk)
            if not row["week_pay"] or row["week_pay"] <= 0: continue
            owed = P.owed_by_user(s, today, [u.id])[u.id]
            pd = datetime.combine(wk + timedelta(days=8), datetime.min.time()).replace(hour=18)
            po = add(m.Payout(user_id=u.id, period_start=wk, period_end=wk+timedelta(days=6), gross=owed["advances_total"]+row["week_pay"],
                 advances_total=owed["advances_total"], net=row["week_pay"], status=m.PayoutStatus.paid, paid_at=pd, for_week=wk))
            add(m.AuditLog(actor_id=mgr.id, entity="payouts", entity_id=po.id, field=P.PAYMENT_FIELD, old_value=str(owed["net"]), new_value=str(po.net), reason=f"week {wk.isoformat()}"))
    s.commit()
    out.update(worker={"id": ws[0].id, "tg_id": ws[0].tg_id}, worker_long={"id": ws[8].id, "tg_id": ws[8].tg_id},
               worker_idle={"id": ws[25].id, "tg_id": ws[25].tg_id}, task_a=a.id, task_b=b.id, task_e=e.id)
    print(json.dumps(out))
