"""Демо-данные TimeControl (доска #12): заполнить приложение и потом убрать одной командой.

Зачем: показать, как выглядят экраны, когда приложение в работе — задания на разных
датах (завершённые, идущие, будущие, черновик, отменённое), часы нескольких
работников, авансы, инвентарь.

Запуск (из папки проекта, той же, где работает сервер, — база берётся так же, как
у сервера: DATABASE_URL / DB_PATH из окружения или .env, иначе ./agrowork.db):

    python tools/demo_data.py status            # что сейчас есть из демо
    python tools/demo_data.py seed              # создать демо-данные
    python tools/demo_data.py reseed            # пересоздать на сегодня (remove + seed)
    python tools/demo_data.py remove --dry-run  # показать, что будет удалено
    python tools/demo_data.py remove            # удалить все демо-данные

Даты считаются от дня запуска: «Сегодня» заполнено (часы сегодня, кто-то не отметился)
только в день seed. Показывать в другой день — сначала reseed.

Запускать от того же пользователя, под которым работает сервер (иначе файлы -wal/-shm
базы могут достаться root и сервер не сможет писать).

Имена обычные, без пометок (владелец, доска #12: «пометка «Демо:» не нужна»).
Демо-запись узнаётся по точному имени из наборов ниже (WORKERS, CLIENTS, plan_tasks,
INVENTORY); человек — ещё и только без входа в Telegram (tg_id пуст).

Правила безопасности:
- демо-записи ссылаются только на демо-записи (создал / внёс часы / выдал аванс —
  демо-работник), реальные строки не меняются;
- демо-люди без tg_id: войти под ними нельзя, уведомления им не уходят;
- remove удаляет только демо-записи и всё, что висит на них (часы, назначения,
  авансы, выплаты, записи журнала о них). Если к демо привязаны реальные данные
  (например, реальный работник записал часы на демо-задание), remove ничего не
  удаляет, а печатает, что мешает;
- seed отказывается работать, если демо-данные уже есть (сначала remove).
"""
from __future__ import annotations

import argparse
import os
import random
import sys
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

# ---------- Набор данных ----------

# (ключ, имя, ставка €/ч, язык)
WORKERS = [
    ("alexey", "Алексей Смирнов", "12.50", "ru"),
    ("olga", "Ольга Кузнецова", "11.00", "ru"),
    ("sergey", "Сергей Волков", "12.00", "ru"),
    ("natalia", "Наталья Морозова", "11.00", "ru"),
    ("dmitry", "Дмитрий Козлов", "13.00", "ru"),
    ("igor", "Игорь Павленко", "10.50", "uk"),
]

# (ключ, заказчик, заметка, [(ключ места, место, адрес)])
CLIENTS = [
    ("south", "Агрохолдинг «Южный»", "Цитрусовые и теплицы", [
        ("orchard", "Мандариновый сад, участок 3", "Камино-дель-Рио, 12"),
        ("greenhouse", "Теплица №2", "Камино-дель-Рио, 14"),
    ]),
    ("olive", "Ферма «Оливковая роща»", "Оливки, персики, виноградник", [
        ("olives", "Оливковая роща, участок А", "Карретера-де-ла-Сьерра, км 4"),
        ("vineyard", "Виноградник у реки", "Карретера-де-ла-Сьерра, км 6"),
    ]),
]

HOUR_CHOICES = ["6", "7", "7.5", "8", "8", "8", "8.5", "9", "9", "10"]


@dataclass
class TaskPlan:
    key: str
    title: str
    client: str
    locations: list[str]
    status: str
    start: date
    end: date | None
    workers: list[str]
    # дни с часами: (с, по) включительно; None — часов нет
    hours_from: date | None = None
    hours_to: date | None = None
    # кто сегодня ещё не отметился (часы до вчера включительно)
    not_today: list[str] = field(default_factory=list)
    description: str | None = None


def plan_tasks(today: date) -> list[TaskPlan]:
    """Задания относительно сегодняшнего дня (понедельник этой недели — mon)."""
    mon = today - timedelta(days=today.weekday())
    return [
        TaskPlan("olives", "Сбор оливок, участок А", "olive", ["olives"], "done",
                 mon - timedelta(weeks=4), mon - timedelta(weeks=2, days=2),
                 ["alexey", "olga", "sergey", "dmitry"],
                 hours_from=mon - timedelta(weeks=4), hours_to=mon - timedelta(weeks=2, days=2),
                 description="Ручной сбор в сетки, оливки — в ящики на краю участка."),
        TaskPlan("peach", "Обрезка персиковых деревьев", "olive", ["olives"], "done",
                 mon - timedelta(weeks=3, days=-1), mon - timedelta(weeks=3, days=-3),
                 ["natalia", "igor"],  # не те, кто на оливках в эти дни
                 hours_from=mon - timedelta(weeks=3, days=-1),
                 hours_to=mon - timedelta(weeks=3, days=-3)),
        TaskPlan("strawberry", "Посадка рассады клубники", "south", ["greenhouse"], "done",
                 mon - timedelta(weeks=2), mon - timedelta(weeks=1, days=2),
                 ["olga", "natalia", "igor"],
                 hours_from=mon - timedelta(weeks=2), hours_to=mon - timedelta(weeks=1, days=2)),
        TaskPlan("film", "Укрытие теплиц плёнкой", "south", ["greenhouse"], "cancelled",
                 mon - timedelta(weeks=1, days=-3), mon - timedelta(weeks=1, days=-4),
                 ["sergey", "dmitry"],
                 description="Отменено: заказчик перенёс на весну."),
        TaskPlan("mandarin", "Сбор мандаринов", "south", ["orchard"], "active",
                 mon - timedelta(weeks=1, days=-2), today + timedelta(days=7),
                 ["alexey", "sergey", "natalia", "dmitry"],
                 hours_from=mon - timedelta(weeks=1, days=-2), hours_to=today,
                 not_today=["dmitry"],
                 description="Срезать с плодоножкой, складывать в пластиковые ящики."),
        TaskPlan("weeding", "Прополка виноградника", "olive", ["vineyard"], "active",
                 mon, None,
                 ["olga", "igor"],
                 hours_from=mon, hours_to=today - timedelta(days=1),
                 not_today=["olga", "igor"]),
        TaskPlan("irrigation", "Ремонт капельного полива", "south", ["orchard", "greenhouse"],
                 "active", today + timedelta(days=3), today + timedelta(days=5),
                 ["sergey", "dmitry"],
                 description="Заменить шланги на рядах 1–12, проверить фильтры."),
        TaskPlan("persimmon", "Сбор хурмы", "south", ["orchard"], "draft",
                 today + timedelta(days=7), today + timedelta(days=11),
                 ["alexey", "olga"]),
    ]


def plan_advances(today: date) -> list[tuple[str, str, date, str]]:
    return [
        ("alexey", "150.00", today - timedelta(days=8), "На продукты"),
        ("natalia", "80.00", today - timedelta(days=10), "Аванс за неделю"),
        ("sergey", "100.00", today - timedelta(days=2), "На дорогу"),
    ]


# (предмет, у кого; None — на складе)
INVENTORY = [
    ("Секатор Felco №2", "alexey"),
    ("Лестница садовая 3 м", "sergey"),
    ("Ящики для урожая (20 шт.)", None),
]


# Все имена демо-записей: по ним remove/status находят демо. Названия заданий от даты не
# зависят, поэтому берём их из плана на любой день.
DEMO_NAMES = frozenset(
    [name for _, name, _, _ in WORKERS]
    + [name for _, name, _, _ in CLIENTS]
    + [lname for _, _, _, locs in CLIENTS for _, lname, _ in locs]
    + [p.title for p in plan_tasks(date(2026, 1, 5))]
    + [name for name, _ in INVENTORY]
)


def demo(name: str) -> str:
    """Имя демо-записи как есть (без пометок)."""
    assert name in DEMO_NAMES, name
    return name


def is_demo_name(name: str | None) -> bool:
    return bool(name) and name in DEMO_NAMES


def _workdays(start: date, end: date, today: date) -> list[date]:
    """Дни с понедельника по субботу (сегодня — всегда), не позже сегодня."""
    out = []
    d = start
    while d <= min(end, today):
        if d.weekday() != 6 or d == today:
            out.append(d)
        d += timedelta(days=1)
    return out


# ---------- Поиск демо-данных и проверка связей ----------

@dataclass
class DemoSet:
    users: list[int] = field(default_factory=list)
    clients: list[int] = field(default_factory=list)
    locations: list[int] = field(default_factory=list)
    tasks: list[int] = field(default_factory=list)
    inventory: list[int] = field(default_factory=list)
    work_entries: list[int] = field(default_factory=list)
    assignments: list[int] = field(default_factory=list)
    groups: list[int] = field(default_factory=list)
    task_locations: int = 0
    advances: list[int] = field(default_factory=list)
    payouts: list[int] = field(default_factory=list)
    audit: list[int] = field(default_factory=list)
    conflicts: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)

    def empty(self) -> bool:
        return not (self.users or self.clients or self.inventory)

    def counts(self) -> dict[str, int]:
        return {
            "люди": len(self.users),
            "заказчики": len(self.clients),
            "места": len(self.locations),
            "задания": len(self.tasks),
            "назначения": len(self.assignments),
            "группы": len(self.groups),
            "места в заданиях": self.task_locations,
            "записи часов": len(self.work_entries),
            "авансы": len(self.advances),
            "выплаты": len(self.payouts),
            "инвентарь": len(self.inventory),
            "журнал": len(self.audit),
        }


def collect(db) -> DemoSet:
    """Находит демо-записи и всё, что на них висит; собирает конфликты с реальными."""
    from app.models import (
        AccessRequest,
        Advance,
        AuditLog,
        Client,
        InventoryItem,
        Location,
        Payout,
        Task,
        TaskAssignment,
        TaskGroup,
        TaskLocation,
        User,
        WorkEntry,
    )

    s = DemoSet()
    for u in db.query(User).all():
        if is_demo_name(u.name):
            if u.tg_id is None:
                s.users.append(u.id)
            else:
                s.skipped.append(f"человек #{u.id} «{u.name}»: есть вход в Telegram — "
                                 "не демо, не трогаю")
    s.clients = [c.id for c in db.query(Client).all() if is_demo_name(c.name)]
    # Места и задания демо-заказчика уходят вместе с ним. Если кто-то завёл у демо-
    # заказчика своё (не из демо-набора), это может быть настоящая работа — не удаляем молча.
    for loc in db.query(Location).all():
        if loc.client_id in s.clients:
            s.locations.append(loc.id)
            if not is_demo_name(loc.name):
                s.conflicts.append(f"место #{loc.id} «{loc.name}» у демо-заказчика — не из демо-набора"
                                   " — переименуйте или перенесите к реальному заказчику")
    for t in db.query(Task).all():
        if t.client_id in s.clients:
            s.tasks.append(t.id)
            if not is_demo_name(t.title):
                s.conflicts.append(f"задание #{t.id} «{t.title}» у демо-заказчика — не из демо-набора"
                                   " — переименуйте или перенесите к реальному заказчику")
        elif is_demo_name(t.title):
            s.skipped.append(f"задание #{t.id} «{t.title}»: заказчик не демо — не трогаю")
    s.inventory = [i.id for i in db.query(InventoryItem).all() if is_demo_name(i.name)]

    users, tasks, locs = set(s.users), set(s.tasks), set(s.locations)
    clients, inv = set(s.clients), set(s.inventory)

    for we in db.query(WorkEntry).all():
        on_demo_task = we.task_id in tasks
        if on_demo_task:
            s.work_entries.append(we.id)
            if we.user_id not in users:
                s.conflicts.append(f"часы #{we.id}: реальный человек #{we.user_id} "
                                   f"на демо-задании #{we.task_id}")
        else:
            if we.user_id in users:
                s.conflicts.append(f"часы #{we.id}: демо-человек #{we.user_id} "
                                   f"на реальном задании #{we.task_id}")
            if we.entered_by in users:
                s.conflicts.append(f"часы #{we.id} на реальном задании внёс демо-человек")
            if we.location_id in locs:
                s.conflicts.append(f"часы #{we.id} на реальном задании в демо-месте")

    for a in db.query(TaskAssignment).all():
        if a.task_id in tasks:
            s.assignments.append(a.id)
            if a.user_id not in users:
                s.conflicts.append(f"реальный человек #{a.user_id} назначен на демо-задание "
                                   f"#{a.task_id} — снимите его с задания")
        elif a.user_id in users:
            s.conflicts.append(f"демо-человек #{a.user_id} назначен на реальное "
                               f"задание #{a.task_id}")
    for g in db.query(TaskGroup).all():
        if g.task_id in tasks:
            s.groups.append(g.id)
            if g.reporter_id not in users:
                s.conflicts.append(f"реальный человек #{g.reporter_id} — учётчик в "
                                   f"демо-задании #{g.task_id}")
        elif g.reporter_id in users:
            s.conflicts.append(f"демо-человек #{g.reporter_id} — учётчик в реальном "
                               f"задании #{g.task_id}")
    for tl in db.query(TaskLocation).all():
        if tl.task_id in tasks:
            s.task_locations += 1
        elif tl.location_id in locs:
            s.conflicts.append(f"реальное задание #{tl.task_id} использует демо-место "
                               f"#{tl.location_id}")
    for t in db.query(Task).all():
        if t.id not in tasks and t.created_by in users:
            s.conflicts.append(f"реальное задание #{t.id} создано демо-человеком")

    for adv in db.query(Advance).all():
        if adv.user_id in users:
            s.advances.append(adv.id)
        elif adv.created_by in users:
            s.conflicts.append(f"аванс #{adv.id} реальному человеку выдан демо-человеком")
    s.payouts = [p.id for p in db.query(Payout).all() if p.user_id in users]

    for i in db.query(InventoryItem).all():
        if i.id not in inv and i.holder_id in users:
            s.conflicts.append(f"реальный инвентарь #{i.id} «{i.name}» у демо-человека")
    for ar in db.query(AccessRequest).all():
        if ar.decided_by in users:
            s.conflicts.append(f"заявку #{ar.id} решил демо-человек")

    by_entity = {
        "users": users, "clients": clients, "locations": locs, "inventory": inv,
        "work_entries": set(s.work_entries), "advances": set(s.advances),
        "payouts": set(s.payouts), "tasks": tasks,
    }
    # Записи журнала о демо-строках — только сделанные после seed: SQLite отдаёт id
    # удалённых строк заново, и старая запись о реальном (уже удалённом) предмете или
    # месте может совпасть по id с демо. Такие старые записи не трогаем.
    since = min((u.created_at for u in db.query(User).filter(User.id.in_(users))),
                default=None)
    for row in db.query(AuditLog).all():
        if (since is not None and row.created_at >= since
                and row.entity_id in by_entity.get(row.entity, ())):
            s.audit.append(row.id)
        elif row.actor_id in users:
            s.conflicts.append(f"запись журнала #{row.id} сделана демо-человеком")
    return s


# ---------- Команды ----------

def seed(db, today: date) -> dict[str, int]:
    """Создаёт демо-данные. Отказ, если они уже есть."""
    from app.models import (
        Advance,
        Client,
        InventoryItem,
        Lang,
        Location,
        Task,
        TaskAssignment,
        TaskLocation,
        TaskStatus,
        User,
        WorkEntry,
    )

    if not collect(db).empty():
        raise SystemExit("Демо-данные уже есть. Сначала: python tools/demo_data.py remove")

    rng = random.Random(12)  # одинаковые часы при каждом запуске

    def add(obj):
        db.add(obj)
        db.flush()
        return obj

    try:
        people = {
            key: add(User(name=demo(name), hourly_rate=Decimal(rate), lang=Lang(lang),
                          is_manager=False, is_active=True))
            for key, name, rate, lang in WORKERS
        }
        author = people["alexey"]  # «создал» задания и авансы — демо, не реальный человек

        clients, places = {}, {}
        for key, name, notes, locs in CLIENTS:
            c = add(Client(name=demo(name), notes=notes))
            clients[key] = c
            for lkey, lname, addr in locs:
                places[lkey] = add(Location(client_id=c.id, name=demo(lname), address=addr))

        n_entries = 0
        tasks = plan_tasks(today)
        for p in tasks:
            t = add(Task(title=demo(p.title), description=p.description,
                         client_id=clients[p.client].id, status=TaskStatus(p.status),
                         date_start=p.start, date_end=p.end, created_by=author.id))
            for lkey in p.locations:
                add(TaskLocation(task_id=t.id, location_id=places[lkey].id))
            for wkey in p.workers:
                add(TaskAssignment(task_id=t.id, user_id=people[wkey].id))
            if p.hours_from is None:
                continue
            for d in _workdays(p.hours_from, p.hours_to, today):
                for wkey in p.workers:
                    if d == today and wkey in p.not_today:
                        continue
                    u = people[wkey]
                    add(WorkEntry(user_id=u.id, task_id=t.id,
                                  location_id=places[p.locations[0]].id, work_date=d,
                                  hours=Decimal(rng.choice(HOUR_CHOICES)),
                                  rate_snapshot=u.hourly_rate, entered_by=u.id))
                    n_entries += 1

        advances = plan_advances(today)
        for wkey, amount, d, comment in advances:
            add(Advance(user_id=people[wkey].id, amount=Decimal(amount), date=d,
                        comment=comment, created_by=author.id))
        for name, holder in INVENTORY:
            add(InventoryItem(name=demo(name),
                              holder_id=people[holder].id if holder else None))
        db.commit()
    except BaseException:
        db.rollback()
        raise

    return {"люди": len(people), "заказчики": len(clients), "места": len(places),
            "задания": len(tasks), "записи часов": n_entries,
            "авансы": len(advances), "инвентарь": len(INVENTORY)}


def remove(db, dry_run: bool = False) -> DemoSet:
    """Удаляет все демо-записи. При конфликтах — ничего не удаляет (SystemExit)."""
    from sqlalchemy import delete

    from app.models import (
        Advance,
        AuditLog,
        Client,
        InventoryItem,
        Location,
        Payout,
        Task,
        TaskAssignment,
        TaskGroup,
        TaskLocation,
        User,
        WorkEntry,
    )

    s = collect(db)
    if s.conflicts:
        raise SystemExit(
            "Ничего не удалено: к демо-данным привязаны реальные данные.\n  - "
            + "\n  - ".join(s.conflicts)
            + "\nИсправьте это в приложении и запустите remove ещё раз."
        )
    if dry_run:
        return s
    try:
        steps = [
            (AuditLog, AuditLog.id, s.audit),
            (WorkEntry, WorkEntry.id, s.work_entries),
            (TaskAssignment, TaskAssignment.id, s.assignments),
            (TaskGroup, TaskGroup.id, s.groups),
            (TaskLocation, TaskLocation.task_id, s.tasks),
            (Task, Task.id, s.tasks),
            (Advance, Advance.id, s.advances),
            (Payout, Payout.id, s.payouts),
            (InventoryItem, InventoryItem.id, s.inventory),
            (Location, Location.id, s.locations),
            (Client, Client.id, s.clients),
            (User, User.id, s.users),
        ]
        for model, col, ids in steps:
            if ids:
                db.execute(delete(model).where(col.in_(ids)))
        db.commit()
    except BaseException:
        db.rollback()
        raise
    return s


def _print_counts(title: str, counts: dict[str, int]) -> None:
    print(title)
    for k, v in counts.items():
        if v:
            print(f"  {k}: {v}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Демо-данные TimeControl.")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status", help="показать, какие демо-данные есть")
    sub.add_parser("seed", help="создать демо-данные (даты — от сегодняшнего дня)")
    sub.add_parser("reseed", help="удалить демо-данные и создать заново на сегодня")
    rm = sub.add_parser("remove", help="удалить все демо-данные")
    rm.add_argument("--dry-run", action="store_true", help="только показать, что удалится")
    args = parser.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):  # консоль Windows (cp1252) не печатает кириллицу
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")

    # Та же база, что у сервера: app/main.py читает .env из рабочей папки.
    from dotenv import load_dotenv
    load_dotenv()

    from app.db import DATABASE_URL, SessionLocal
    from app.tz import today_local

    print(f"База: {DATABASE_URL}")
    db = SessionLocal()
    try:
        if args.cmd == "reseed":
            s = remove(db)
            if not s.empty():
                _print_counts("Удалено старое демо:", s.counts())
        if args.cmd in ("seed", "reseed"):
            today = today_local()
            counts = seed(db, today)
            _print_counts(f"Создано (сегодня {today:%d.%m.%Y}):", counts)
        elif args.cmd == "remove":
            s = remove(db, dry_run=args.dry_run)
            if s.empty():
                print("Демо-данных нет — удалять нечего.")
            else:
                _print_counts("Будет удалено:" if args.dry_run else "Удалено:", s.counts())
        else:
            s = collect(db)
            if s.empty():
                print("Демо-данных нет.")
            else:
                _print_counts("Демо-данные в базе:", s.counts())
            for c in s.conflicts:
                print(f"  ! мешает удалению: {c}")
        if args.cmd in ("status", "remove"):
            for msg in s.skipped:
                print(f"  ~ {msg}")
    finally:
        db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
