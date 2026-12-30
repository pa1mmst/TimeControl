"""Миграции Alembic: чистая база → полная схема (аудит, п.15 и 27).

Проверяет, что `alembic upgrade head` на пустой базе создаёт все таблицы
и уникальность work_entries(user_id, task_id, work_date) — защита от
гонки при двойном нажатии/офлайн-синке.
"""
import os
import sqlite3
import subprocess
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = sys.executable


@pytest.fixture()
def migrated_db(tmp_path, monkeypatch):
    """Чистая база → alembic upgrade head → путь к файлу базы."""
    db = tmp_path / "mig.db"
    # conftest выставляет DATABASE_URL=_pytest_run.db; app.db читает её при
    # импорте, а alembic env.py импортирует app.db — поэтому в subprocess
    # нужно переопределить ОБЕ переменные (URL имеет приоритет над DB_PATH).
    env = {**os.environ,
           "DATABASE_URL": f"sqlite:///{db}",
           "DB_PATH": str(db)}
    r = subprocess.run(
        [PY, "-m", "alembic", "upgrade", "head"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert r.returncode == 0, f"alembic упал:\n{r.stdout}\n{r.stderr}"
    return str(db)


def test_01_all_tables_created(migrated_db):
    """Все таблицы приложения созданы миграцией."""
    con = sqlite3.connect(migrated_db)
    tables = {r[0] for r in con.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )}
    con.close()
    expected = {
        "users", "clients", "locations", "tasks", "task_assignments",
        "work_entries", "advances", "payouts", "audit_log", "access_requests",
        "day_assignments", "inventory_holdings", "invites", "invite_openings", "settings",
        "user_rates", "sent_requests", "worker_notices", "geo_cache", "field_voices",
        "es_names",
    }
    missing = expected - tables
    assert not missing, f"Миграция не создала таблицы: {missing}"


def test_02_work_entries_unique(migrated_db):
    """Уникальность (user_id, task_id, work_date) на уровне БД (п.27)."""
    con = sqlite3.connect(migrated_db)
    idx = con.execute("PRAGMA index_list('work_entries')").fetchall()
    con.close()
    uniq = [i for i in idx if i[2]]  # третий столбец — флаг unique
    assert uniq, "Нет ни одного уникального индекса в work_entries"


def test_03_composite_indexes(migrated_db):
    """Составные индексы для частых запросов (п.27)."""
    con = sqlite3.connect(migrated_db)
    names = {r[0] for r in con.execute(
        "SELECT name FROM sqlite_master WHERE type='index'"
    )}
    con.close()
    for name in ("ix_we_user_date", "ix_we_task_date", "ix_audit_entity"):
        assert name in names, f"Индекса {name} нет"


def test_payout_for_week_up_and_down(migrated_db):
    """Доска #32: колонка payouts.for_week добавляется и убирается, строки целы."""
    def alembic(*args):
        env = {**os.environ, "DATABASE_URL": f"sqlite:///{migrated_db}", "DB_PATH": migrated_db}
        r = subprocess.run([PY, "-m", "alembic", *args], cwd=ROOT, capture_output=True,
                           text=True, env=env, check=False)
        assert r.returncode == 0, f"{r.stdout}\n{r.stderr}"

    def columns():
        con = sqlite3.connect(migrated_db)
        names = [r[1] for r in con.execute("PRAGMA table_info('payouts')")]
        con.close()
        return names

    alembic("downgrade", "f7b3a1d5c9e2")
    assert "for_week" not in columns()
    con = sqlite3.connect(migrated_db)
    con.execute("INSERT INTO users (name, lang, hourly_rate, is_manager, is_active)"
                " VALUES ('a', 'ru', 0, 0, 1)")
    con.execute("INSERT INTO payouts (user_id, period_start, period_end, gross,"
                " advances_total, net, status) VALUES (1, '2026-12-01', '2026-12-07',"
                " 10, 0, 10, 'paid')")
    con.commit()
    con.close()
    alembic("upgrade", "head")
    assert "for_week" in columns()
    con = sqlite3.connect(migrated_db)
    assert con.execute("SELECT net, for_week FROM payouts").fetchall() == [(10, None)]
    con.close()


def test_several_fields_a_day_keeps_placements(migrated_db):
    """Доска #57: уникальность расстановки — с работой; прежние строки остаются как были."""
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{migrated_db}", "DB_PATH": migrated_db}

    def alembic(*args):
        r = subprocess.run([PY, "-m", "alembic", *args], cwd=ROOT, capture_output=True,
                           text=True, env=env, check=False)
        assert r.returncode == 0, f"{r.stdout}\n{r.stderr}"

    row = ("INSERT INTO day_assignments (work_date, user_id, task_id, created_by, all_hours)"
           " VALUES ('2026-12-01', 1, ?, 1, 8)")
    select = "SELECT id, work_date, user_id, task_id, created_by, all_hours, created_at FROM day_assignments"
    alembic("downgrade", "a7d3e9b1c5f2")
    con = sqlite3.connect(migrated_db)
    con.execute("INSERT INTO users (name, lang, hourly_rate, is_manager, is_active)"
                " VALUES ('a', 'ru', 0, 0, 1)")
    con.execute("INSERT INTO clients (name, is_active) VALUES ('c', 1)")
    for title in ("один", "два"):
        con.execute("INSERT INTO tasks (title, client_id, status, created_by)"
                    " VALUES (?, 1, 'active', 1)", (title,))
    con.execute(row, (1,))
    con.commit()
    before = con.execute(select).fetchall()
    con.close()
    alembic("upgrade", "head")
    con = sqlite3.connect(migrated_db)
    assert con.execute(select).fetchall() == before and len(before) == 1
    con.execute(row, (2,))  # второе поле в тот же день
    with pytest.raises(sqlite3.IntegrityError):
        con.execute(row, (2,))
    con.commit()
    # Откат с двумя полями в день останавливается и ничего не теряет; лишнее убрали — проходит.
    r = subprocess.run([PY, "-m", "alembic", "downgrade", "a7d3e9b1c5f2"], cwd=ROOT,
                       capture_output=True, text=True, env=env, check=False)
    assert r.returncode != 0
    assert con.execute("SELECT COUNT(*) FROM day_assignments").fetchone() == (2,)
    con.execute("DELETE FROM day_assignments WHERE task_id=2")
    con.commit()
    alembic("downgrade", "a7d3e9b1c5f2")
    alembic("upgrade", "head")
    names = {r[1] for r in con.execute("PRAGMA index_list('day_assignments')")}
    assert {"ix_day_task_date", "ix_day_assignments_work_date"} <= names
    con.close()


@pytest.mark.parametrize("had, logged", [(None, ["0"]), ("2", ["2"]), ("6", [])])
def test_week_starts_on_sunday_once_with_audit(migrated_db, had, logged):
    """Доска #60: неделя с воскресенья включается миграцией, с записью в журнал; уже
    стоящее воскресенье не трогается."""
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{migrated_db}", "DB_PATH": migrated_db}

    def alembic(*args):
        r = subprocess.run([PY, "-m", "alembic", *args], cwd=ROOT, capture_output=True,
                           text=True, env=env, check=False)
        assert r.returncode == 0, f"{r.stdout}\n{r.stderr}"

    alembic("downgrade", "d2f6b8e4a913")
    con = sqlite3.connect(migrated_db)
    con.execute("DELETE FROM audit_log")
    con.execute("DELETE FROM settings")
    con.execute("DELETE FROM users")
    con.execute("INSERT INTO users (id, name, lang, hourly_rate, is_manager, is_active)"
                " VALUES (7, 'boss', 'ru', 0, 1, 1)")
    if had:
        con.execute("INSERT INTO settings (key, value) VALUES ('week_start', ?)", (had,))
    con.commit()
    con.close()
    alembic("upgrade", "head")
    con = sqlite3.connect(migrated_db)
    assert con.execute("SELECT value FROM settings WHERE key = 'week_start'").fetchall() == [("6",)]
    assert con.execute("SELECT actor_id, old_value, new_value, created_at IS NOT NULL"
                       " FROM audit_log").fetchall() == [(7, old, "6", 1) for old in logged]
    con.close()
