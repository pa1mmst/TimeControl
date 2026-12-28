"""Демо-данные (tools/demo_data.py, доска #12, #14): seed / status / remove.

Главное: remove удаляет только демо-записи, реальные строки остаются байт-в-байт,
а при привязке реальных данных к демо не удаляется ничего.
"""
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select

import app.models as m
from app.db import Base, SessionLocal
from app.services.payroll import close_period
from app.tz import today_local
from tests.conftest import make_init_data
from tools import demo_data

TG_BOSS = 777000001


def _snapshot(db) -> dict[str, list[tuple]]:
    """Все строки всех таблиц (кроме демо, если их отфильтровать заранее нельзя)."""
    out = {}
    for table in Base.metadata.sorted_tables:
        rows = db.execute(select(table)).all()
        out[table.name] = sorted((tuple(r) for r in rows), key=repr)
    return out


@pytest.fixture(scope="module")
def real():
    """Реальные данные, которые демо не должно тронуть."""
    db = SessionLocal()
    boss = m.User(name="Босс", tg_id=TG_BOSS, is_manager=True)
    worker = m.User(name="Пётр Реальный", tg_id=777000002, hourly_rate=Decimal("10.00"))
    db.add_all([boss, worker])
    db.flush()
    client = m.Client(name="Реальная ферма")
    db.add(client)
    db.flush()
    loc = m.Location(client_id=client.id, name="Поле 1")
    db.add(loc)
    db.flush()
    task = m.Task(title="Реальное задание", client_id=client.id, status=m.TaskStatus.done,
                  created_by=boss.id, date_start=date(2026, 11, 2), date_end=date(2026, 11, 3))
    db.add(task)
    db.flush()
    db.add_all([
        m.TaskLocation(task_id=task.id, location_id=loc.id),
        m.TaskAssignment(task_id=task.id, user_id=worker.id),
        m.WorkEntry(user_id=worker.id, task_id=task.id, location_id=loc.id,
                    work_date=date(2026, 11, 2), hours=Decimal(8),
                    rate_snapshot=Decimal("10.00"), entered_by=worker.id),
        m.Advance(user_id=worker.id, amount=Decimal(30), date=date(2026, 11, 2),
                  created_by=boss.id),
        m.InventoryItem(name="Тачка", holdings=[m.InventoryHolding(user_id=worker.id, qty=1)]),
        m.AuditLog(actor_id=boss.id, entity="users", entity_id=worker.id,
                   field="hourly_rate", old_value="9", new_value="10"),
    ])
    db.commit()
    ids = {"boss": boss.id, "worker": worker.id, "task": task.id, "client": client.id}
    db.close()
    return ids


def test_seed_status_remove_keeps_real_data(real, client):
    db = SessionLocal()
    before = _snapshot(db)
    today = today_local()

    counts = demo_data.seed(db, today)
    assert counts["задания"] == 8 and counts["люди"] == 8
    assert counts["записи часов"] > 30 and counts["авансы"] == 3

    s = demo_data.collect(db)
    assert not s.conflicts and not s.skipped
    assert len(s.users) == 8 and len(s.tasks) == 8 and len(s.work_entries) == counts[
        "записи часов"]

    # Имена обычные (без «Демо: »), люди без входа в Telegram
    demo_tasks = db.query(m.Task).filter(m.Task.id.in_(s.tasks)).all()
    assert all(t.title in demo_data.DEMO_NAMES and "Демо" not in t.title for t in demo_tasks)
    assert all(u.name in demo_data.DEMO_NAMES and "Демо" not in u.name and u.tg_id is None
               for u in db.query(m.User).filter(m.User.id.in_(s.users)))
    assert {t.status for t in demo_tasks} == {
        m.TaskStatus.done, m.TaskStatus.active, m.TaskStatus.draft, m.TaskStatus.cancelled}
    assert any(t.date_end and t.date_end < today - timedelta(days=7) for t in demo_tasks)
    assert any(t.date_start > today for t in demo_tasks)
    # Демо ссылается только на демо: автор заданий и авансов, кто вносил часы
    assert {t.created_by for t in demo_tasks} <= set(s.users)
    assert {e.entered_by for e in db.query(m.WorkEntry).filter(
        m.WorkEntry.id.in_(s.work_entries))} <= set(s.users)
    assert {a.created_by for a in db.query(m.Advance).filter(
        m.Advance.id.in_(s.advances))} <= set(s.users)
    # Часы не в будущем и не на задания без часов
    entries = db.query(m.WorkEntry).filter(m.WorkEntry.id.in_(s.work_entries)).all()
    assert max(e.work_date for e in entries) == today
    for t in demo_tasks:
        if t.status in (m.TaskStatus.draft, m.TaskStatus.cancelled) or t.date_start > today:
            assert not [e for e in entries if e.task_id == t.id]
    after_seed = _snapshot(db)
    for name, rows in before.items():
        assert set(rows) <= set(after_seed[name]), name

    # Экран «Сегодня» руководителя заполнен: часы есть, есть кто не отметился
    h = {"X-Telegram-Init-Data": make_init_data(TG_BOSS)}
    dash = client.get("/api/dashboard/today", headers=h).json()
    titles = {t["title"] for t in dash["tasks"]}
    assert "Recogida de mandarinas" in titles
    assert Decimal(str(dash["hours_today"])) > 0
    assert dash["tasks_no_hours"]
    preview = client.get("/api/payroll/preview", headers=h,
                         params={"start": (today - timedelta(days=60)).isoformat(),
                                 "end": today.isoformat()}).json()
    assert any(r["name"] in demo_data.DEMO_NAMES and Decimal(str(r["advances_total"])) > 0
               for r in preview)

    # Повторный seed отказывается
    with pytest.raises(SystemExit):
        demo_data.seed(db, today)

    # dry-run ничего не удаляет
    demo_data.remove(db, dry_run=True)
    assert _snapshot(db) == after_seed

    # демо-человека пригласили по ссылке и открыли её (доска #24)
    person = demo_data.collect(db).users[0]
    link = m.Invite(user_id=person, token="demo-invite", created_by=real["boss"],
                    expires_at=datetime(2030, 1, 1))
    db.add(link)
    db.flush()
    db.add(m.InviteOpening(tg_id=555, invite_id=link.id))
    db.commit()

    demo_data.remove(db)
    assert demo_data.collect(db).empty()
    assert _snapshot(db) == before
    db.close()


def test_remove_refuses_when_real_data_is_linked(real):
    db = SessionLocal()
    today = today_local()
    demo_data.seed(db, today)
    s = demo_data.collect(db)
    demo_task = db.query(m.Task).filter(m.Task.id.in_(s.tasks),
                                        m.Task.status == m.TaskStatus.active).first()
    # Реальный работник записал часы на демо-задание
    entry = m.WorkEntry(user_id=real["worker"], task_id=demo_task.id, work_date=today,
                        hours=Decimal(5), rate_snapshot=Decimal(10),
                        entered_by=real["worker"])
    db.add(entry)
    db.commit()
    before = _snapshot(db)
    with pytest.raises(SystemExit) as exc:
        demo_data.remove(db)
    assert "Ничего не удалено" in str(exc.value)
    assert _snapshot(db) == before

    # Демо-работник назначен на реальное задание — тоже отказ
    db.delete(entry)
    db.add(m.TaskAssignment(task_id=real["task"], user_id=s.users[0]))
    db.commit()
    with pytest.raises(SystemExit):
        demo_data.remove(db)

    db.query(m.TaskAssignment).filter_by(task_id=real["task"], user_id=s.users[0]).delete()
    db.commit()
    demo_data.remove(db)
    assert demo_data.collect(db).empty()
    db.close()


def test_remove_cleans_demo_payouts_and_audit_but_keeps_real_ones(real):
    """Руководитель закрыл расчёт, пока демо было в базе: демо-выплаты уходят, реальные — нет."""
    db = SessionLocal()
    today = today_local()
    demo_data.seed(db, today)
    s = demo_data.collect(db)
    payouts = close_period(db, date(2026, 11, 1), today)
    real_payouts = [p.id for p in payouts if p.user_id not in s.users]
    assert real_payouts and len(payouts) > len(real_payouts)
    # Руководитель поправил демо-аванс через приложение — запись журнала о демо
    adv_id = s.advances[0]
    db.add(m.AuditLog(actor_id=real["boss"], entity="advances", entity_id=adv_id,
                      field="amount", old_value="150", new_value="160"))
    db.commit()

    demo_data.remove(db)
    assert demo_data.collect(db).empty()
    left = [p.id for p in db.query(m.Payout).all()]
    assert left == real_payouts
    assert not db.query(m.AuditLog).filter_by(entity="advances", entity_id=adv_id).count()
    assert db.query(m.AuditLog).filter_by(entity="users", entity_id=real["worker"]).count()
    db.query(m.Payout).delete()
    db.commit()
    db.close()


def test_remove_cleans_demo_day_placements(real, client):
    """Доска #16: руководитель расставил демо-людей на демо-работу через приложение —
    remove убирает расстановку и её журнал, реальные данные не трогает."""
    db = SessionLocal()
    today = today_local()
    demo_data.seed(db, today)
    s = demo_data.collect(db)
    job = next(t for t in db.query(m.Task).filter(m.Task.id.in_(s.tasks))
               if t.status == m.TaskStatus.active and t.date_start <= today
               and (t.date_end is None or t.date_end >= today))
    ids = s.users[:3]
    db.close()
    r = client.post("/api/day/assign", json={"task_id": job.id, "user_ids": ids},
                    headers={"X-Telegram-Init-Data": make_init_data(TG_BOSS)})
    assert r.status_code == 200, r.text
    # Одного сняли: его строки расстановки уже нет, а журнал о ней остался
    r = client.post("/api/day/unassign", json={"task_id": job.id, "user_id": ids[0]},
                    headers={"X-Telegram-Init-Data": make_init_data(TG_BOSS)})
    assert r.status_code == 200, r.text
    db = SessionLocal()
    s = demo_data.collect(db)
    assert len(s.day_assignments) == 2 and not s.conflicts
    assert len(s.audit) >= 4
    demo_data.remove(db)
    assert not db.query(m.DayAssignment).count()
    assert not db.query(m.AuditLog).filter_by(entity="day_assignments").count()
    assert demo_data.collect(db).empty()
    db.close()


def test_demo_named_real_account_is_not_touched(real):
    db = SessionLocal()
    imposter = m.User(name="Тарас Коваленко", tg_id=777000099)  # тёзка демо, но с входом
    db.add(imposter)
    db.commit()
    s = demo_data.collect(db)
    assert imposter.id not in s.users and s.skipped
    demo_data.remove(db)
    assert db.get(m.User, imposter.id) is not None
    db.delete(imposter)
    db.commit()
    db.close()


def test_cli_status_seed_remove(real, capsys):
    assert demo_data.main(["status"]) == 0
    assert "Демо-данных нет" in capsys.readouterr().out
    assert demo_data.main(["seed"]) == 0
    assert "Создано" in capsys.readouterr().out
    assert demo_data.main(["remove", "--dry-run"]) == 0
    assert "Будет удалено" in capsys.readouterr().out
    assert demo_data.main(["remove"]) == 0
    assert "Удалено" in capsys.readouterr().out
    assert demo_data.main(["status"]) == 0
    assert "Демо-данных нет" in capsys.readouterr().out


def _first_demo(db, s, model, ids):
    return db.query(model).filter(model.id.in_(ids)).order_by(model.id).first()


def _link_real_task_under_demo_client(db, s, real):
    c = _first_demo(db, s, m.Client, s.clients)
    return [m.Task(title="Настоящая работа", client_id=c.id, created_by=real["boss"])]


def _link_real_location_under_demo_client(db, s, real):
    c = _first_demo(db, s, m.Client, s.clients)
    return [m.Location(client_id=c.id, name="Настоящее поле")]


def _link_real_worker_assigned_to_demo_task(db, s, real):
    return [m.TaskAssignment(task_id=s.tasks[-1], user_id=real["worker"])]


def _link_real_worker_placed_on_demo_job(db, s, real):
    return [m.DayAssignment(work_date=date(2026, 11, 5), task_id=s.tasks[-1],
                            user_id=real["worker"], created_by=real["boss"])]


def _link_demo_worker_placed_on_real_job(db, s, real):
    return [m.DayAssignment(work_date=date(2026, 11, 5), task_id=real["task"],
                            user_id=s.users[0], created_by=real["boss"])]


def _link_real_reporter_in_demo_task(db, s, real):
    return [m.TaskGroup(task_id=s.tasks[0], reporter_id=real["worker"])]


def _link_real_task_created_by_demo(db, s, real):
    return [m.Task(title="Реальное 2", client_id=real["client"], created_by=s.users[0])]


def _link_real_advance_by_demo(db, s, real):
    return [m.Advance(user_id=real["worker"], amount=Decimal(5), date=date(2026, 11, 5),
                      created_by=s.users[0])]


def _link_real_inventory_held_by_demo(db, s, real):
    return [m.InventoryItem(name="Реальный секатор",
                            holdings=[m.InventoryHolding(user_id=s.users[0], qty=1)])]


def _link_demo_location_in_real_task(db, s, real):
    return [m.TaskLocation(task_id=real["task"], location_id=s.locations[0])]


def _link_demo_hours_on_real_task(db, s, real):
    return [m.WorkEntry(user_id=s.users[0], task_id=real["task"], work_date=date(2026, 11, 3),
                        hours=Decimal(8), rate_snapshot=Decimal(10), entered_by=s.users[0])]


def _link_audit_by_demo_actor(db, s, real):
    return [m.AuditLog(actor_id=s.users[0], entity="users", entity_id=real["worker"],
                       field="name", old_value="a", new_value="b")]


@pytest.mark.parametrize("link", [
    _link_real_task_under_demo_client,
    _link_real_location_under_demo_client,
    _link_real_worker_assigned_to_demo_task,
    _link_real_worker_placed_on_demo_job,
    _link_demo_worker_placed_on_real_job,
    _link_real_reporter_in_demo_task,
    _link_real_task_created_by_demo,
    _link_real_advance_by_demo,
    _link_real_inventory_held_by_demo,
    _link_demo_location_in_real_task,
    _link_demo_hours_on_real_task,
    _link_audit_by_demo_actor,
])
def test_every_link_to_real_data_blocks_remove(real, link):
    db = SessionLocal()
    demo_data.seed(db, today_local())
    s = demo_data.collect(db)
    added = link(db, s, real)
    db.add_all(added)
    db.commit()
    assert demo_data.collect(db).conflicts
    before = _snapshot(db)
    with pytest.raises(SystemExit):
        demo_data.remove(db)
    with pytest.raises(SystemExit):
        demo_data.remove(db, dry_run=True)
    assert _snapshot(db) == before
    for obj in reversed(added):
        db.delete(obj)
    db.commit()
    demo_data.remove(db)
    assert demo_data.collect(db).empty()
    db.close()


def test_remove_rolls_back_on_fk_error(real, monkeypatch):
    """Страховка за списком конфликтов: если связь появилась после проверки, база цела."""
    from sqlalchemy.exc import IntegrityError

    db = SessionLocal()
    demo_data.seed(db, today_local())
    stale = demo_data.collect(db)
    t = m.Task(title="Реальное 3", client_id=real["client"], created_by=stale.users[0])
    db.add(t)
    db.commit()
    before = _snapshot(db)
    monkeypatch.setattr(demo_data, "collect", lambda _db: stale)
    with pytest.raises(IntegrityError):
        demo_data.remove(db)
    assert _snapshot(db) == before
    monkeypatch.undo()
    db.delete(t)
    db.commit()
    demo_data.remove(db)
    assert demo_data.collect(db).empty()
    db.close()


@pytest.mark.parametrize("today", [date(2026, 12, 7) + timedelta(days=i) for i in range(7)])
def test_seed_is_plausible_on_every_weekday(real, today):
    db = SessionLocal()
    demo_data.seed(db, today)
    s = demo_data.collect(db)
    entries = db.query(m.WorkEntry).filter(m.WorkEntry.id.in_(s.work_entries)).all()
    per_day: dict[tuple[int, date], Decimal] = {}
    tasks_per_day: dict[tuple[int, date], set[int]] = {}
    for e in entries:
        per_day[(e.user_id, e.work_date)] = per_day.get((e.user_id, e.work_date), 0) + e.hours
        tasks_per_day.setdefault((e.user_id, e.work_date), set()).add(e.task_id)
    assert all(len(t) == 1 for t in tasks_per_day.values())  # в день — одно задание
    assert max(per_day.values()) <= 12  # никто не работает по 15–17 часов
    assert max(e.work_date for e in entries) == today  # «Сегодня» заполнено
    assert all(e.work_date.weekday() != 6 or e.work_date == today for e in entries)
    demo_data.remove(db)
    db.close()


def test_cli_reseed(real, capsys):
    assert demo_data.main(["seed"]) == 0
    assert demo_data.main(["reseed"]) == 0
    out = capsys.readouterr().out
    assert "Удалено старое демо" in out and out.count("Создано") == 2
    assert demo_data.main(["remove"]) == 0


def test_old_audit_of_deleted_real_row_survives_id_reuse(real):
    """Реальный предмет списан (его id освободился), seed занял тот же id: журнал о нём цел."""
    from datetime import datetime

    db = SessionLocal()
    item = m.InventoryItem(name="Старая тачка")
    db.add(item)
    db.commit()
    old_id = item.id
    audit = m.AuditLog(actor_id=real["boss"], entity="inventory", entity_id=old_id,
                       field="deleted", old_value="Старая тачка",
                       created_at=datetime(2026, 11, 1, 9, 0))
    db.add(audit)
    db.delete(item)
    db.commit()

    demo_data.seed(db, today_local())
    s = demo_data.collect(db)
    assert old_id in s.inventory  # SQLite действительно отдал тот же id демо-предмету
    assert audit.id not in s.audit
    demo_data.remove(db)
    assert db.get(m.AuditLog, audit.id) is not None
    db.delete(db.get(m.AuditLog, audit.id))
    db.commit()
    db.close()


def test_names_follow_owner_wishes():
    """#14: работники — украинские, арабские и пара испанских имён; заказчики — люди с
    испанскими именами; культуры — mandarinas / kiwis / kakis; ничего по-русски."""
    import re

    langs = [lang for _, _, _, lang in demo_data.WORKERS]
    assert langs.count("uk") >= 2 and "ru" not in langs
    cyrillic = re.compile("[А-Яа-яЁё]")
    russian_only = re.compile("[ЁёЫыЭэЪъ]")  # буквы, которых нет в украинском
    ukrainian = [n for _, n, _, lang in demo_data.WORKERS if lang == "uk"]
    assert all(cyrillic.search(n) and not russian_only.search(n) for n in ukrainian)
    # Всё остальное — латиницей: испанские и арабские имена, заказчики, места, задания,
    # описания, авансы, инвентарь
    today = date(2026, 12, 9)
    texts = [n for _, n, _, lang in demo_data.WORKERS if lang != "uk"]
    for _, name, notes, locs in demo_data.CLIENTS:
        texts += [name, notes] + [x for _, ln, addr in locs for x in (ln, addr)]
    for p in demo_data.plan_tasks(today):
        texts += [p.title] + ([p.description] if p.description else [])
    texts += [c for _, _, _, c in demo_data.plan_advances(today)]
    texts += [n for n, _, _ in demo_data.INVENTORY]
    assert not [t for t in texts if cyrillic.search(t)]
    titles = " ".join(p.title.lower() for p in demo_data.plan_tasks(today))
    assert all(crop in titles for crop in ("mandarinas", "kiwis", "kakis"))
    # Заказчики — просто люди (имя и фамилия), не «сады» и не «фермы»
    for _, name, _, _ in demo_data.CLIENTS:
        assert len(name.split()) >= 2 and not re.search(r"(?i)finca|huerto|granja|jard", name)
    # Прежний набор #12 целиком (его remove / reseed убирают с прода)
    old = demo_data.LEGACY_NAMES_BY_KIND
    assert [len(old[k]) for k in ("user", "client", "location", "task", "inventory")] == [
        6, 2, 8, 8, 4]
    assert "Kiwis, parcela 1" in old["location"]  # #14 до «campo»: reseed на проде узнаёт и их
    assert "Ящики для урожая (20 шт.)" in old["inventory"]  # без хозяина — не отловится иначе
    # Ни одно имя нынешнего набора не совпадает с прежним
    for kind, names in demo_data.DEMO_NAMES_BY_KIND.items():
        assert not names & demo_data.LEGACY_NAMES_BY_KIND[kind], kind


def _seed_legacy_12(db, boss_id=None):
    """Прежний набор #12 (по-русски), как он лежит на проде: кусок, но со всеми видами."""
    u = m.User(name="Алексей Смирнов", hourly_rate=Decimal("12.50"))
    u2 = m.User(name="Игорь Павленко", hourly_rate=Decimal("10.50"), lang=m.Lang.uk)
    db.add_all([u, u2])
    db.flush()
    c = m.Client(name="Агрохолдинг «Южный»", notes="Цитрусовые и теплицы")
    db.add(c)
    db.flush()
    loc = m.Location(client_id=c.id, name="Мандариновый сад, участок 3")
    db.add(loc)
    db.flush()
    t = m.Task(title="Сбор мандаринов", client_id=c.id, status=m.TaskStatus.active,
               created_by=u.id, date_start=date(2026, 12, 1))
    db.add(t)
    db.flush()
    db.add_all([
        m.TaskLocation(task_id=t.id, location_id=loc.id),
        m.TaskAssignment(task_id=t.id, user_id=u.id),
        m.TaskAssignment(task_id=t.id, user_id=u2.id),
        m.WorkEntry(user_id=u.id, task_id=t.id, location_id=loc.id,
                    work_date=date(2026, 12, 2), hours=Decimal(8),
                    rate_snapshot=Decimal("12.50"), entered_by=u.id),
        m.Advance(user_id=u.id, amount=Decimal(150), date=date(2026, 12, 2),
                  comment="На продукты", created_by=u.id),
        m.InventoryItem(name="Секатор Felco №2", holdings=[m.InventoryHolding(user_id=u.id, qty=1)]),
    ])
    db.commit()


def test_reseed_replaces_old_russian_set(real, capsys):
    """На проде лежит набор #12: reseed убирает его и создаёт испанский, реальное цело."""
    db = SessionLocal()
    before = _snapshot(db)
    _seed_legacy_12(db)
    s = demo_data.collect(db)
    assert not s.conflicts and not s.empty()
    assert (len(s.users), len(s.clients), len(s.locations), len(s.tasks),
            len(s.work_entries), len(s.advances), len(s.inventory)) == (2, 1, 1, 1, 1, 1, 1)
    # seed по-прежнему отказывается, пока старое демо в базе
    with pytest.raises(SystemExit):
        demo_data.seed(db, today_local())
    db.close()

    assert demo_data.main(["reseed"]) == 0
    assert "Удалено старое демо" in capsys.readouterr().out
    db = SessionLocal()
    names = {u.name for u in db.query(m.User).all()}
    assert "Алексей Смирнов" not in names and "Тарас Коваленко" in names
    assert not db.query(m.Client).filter(m.Client.name == "Агрохолдинг «Южный»").count()
    assert not db.query(m.InventoryItem).filter(
        m.InventoryItem.name == "Секатор Felco №2").count()
    assert db.query(m.Task).filter(m.Task.title == "Recogida de mandarinas").count() == 1
    demo_data.remove(db)
    assert _snapshot(db) == before
    db.close()


def test_kinds_are_not_mixed(real):
    """Имя заказчика у человека (или задания у предмета) — не демо: виды не смешиваются."""
    db = SessionLocal()
    client_name = demo_data.CLIENTS[0][1]
    task_title = demo_data.plan_tasks(today_local())[0].title
    person = m.User(name=client_name)  # без tg_id, но это имя заказчика, не работника
    item = m.InventoryItem(name=task_title)
    db.add_all([person, item])
    db.commit()
    s = demo_data.collect(db)
    assert s.empty() and person.id not in s.users and item.id not in s.inventory
    db.delete(person)
    db.delete(item)
    db.commit()
    db.close()
