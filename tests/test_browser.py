"""Браузерные сценарии Mini App: настоящий бэкенд (uvicorn) + Chromium (Playwright).

Включаются переменной BROWSER_TESTS=1 (нужны Node.js и npm-пакет playwright):
    BROWSER_TESTS=1 pytest tests/test_browser.py -v
Без неё модуль пропускается, обычный `pytest` их не запускает.

Каждый тест поднимает свой сервер на свежей базе из tests/browser/seed.py,
поэтому тесты независимы и их порядок не важен.
"""
import hashlib
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request
from datetime import date, timedelta
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
BROWSER_DIR = ROOT / "tests" / "browser"
BOT_TOKEN = "12345:browser-test-token"

pytestmark = pytest.mark.skipif(
    os.environ.get("BROWSER_TESTS") != "1" or shutil.which("node") is None,
    reason="браузерные тесты: BROWSER_TESTS=1 и Node.js",
)


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class App:
    """Запущенный сервер + путь к его базе + данные сида."""

    def __init__(self, base_url: str, db_path: Path, seed: dict):
        self.base_url = base_url
        self.db_path = db_path
        self.seed = seed

    def run(self, scenario: str) -> dict:
        env = dict(os.environ, BASE_URL=self.base_url, BOT_TOKEN=BOT_TOKEN,
                   SEED=json.dumps(self.seed, ensure_ascii=False))
        proc = subprocess.run(
            ["node", str(BROWSER_DIR / "scenarios.js"), scenario],
            cwd=ROOT, env=env, capture_output=True, text=True, timeout=120, check=False,
        )
        lines = [ln for ln in proc.stdout.splitlines() if ln.startswith("{")]
        assert lines, f"сценарий {scenario} ничего не вывел:\n{proc.stdout}\n{proc.stderr}"
        result = json.loads(lines[-1])
        assert result.get("ok"), (
            f"сценарий {scenario}: {result.get('error')}\n"
            f"ошибки страницы: {result.get('errors')}\n"
            f"данные: {json.dumps(result.get('data'), ensure_ascii=False)[:1500]}"
        )
        return result

    def query(self, sql: str, *params):
        with sqlite3.connect(self.db_path) as con:
            return con.execute(sql, params).fetchall()

    def execute(self, sql: str, *params) -> None:
        """Изменить данные перед сценарием (сервер читает базу на каждый запрос)."""
        with sqlite3.connect(self.db_path) as con:
            con.execute(sql, params)
            con.commit()


@pytest.fixture
def app(tmp_path):
    db_path = tmp_path / "browser.db"
    env = dict(os.environ, DATABASE_URL=f"sqlite:///{db_path.as_posix()}",
               BOT_TOKEN=BOT_TOKEN, BOT_WEBHOOK_SECRET="test", ENV="test",
               BOT_USERNAME="test_farm_bot", BOT_MAIN_APP="1")  # ссылки-приглашения без getMe
    env.pop("BOT_WEBHOOK_URL", None)
    seed_out = subprocess.run(
        [sys.executable, str(BROWSER_DIR / "seed.py")],
        cwd=ROOT, env=env, capture_output=True, text=True, timeout=60, check=True,
    ).stdout
    seed = json.loads(seed_out.strip().splitlines()[-1])

    port = _free_port()
    server = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
         "--port", str(port), "--log-level", "warning"],
        cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )
    base = f"http://127.0.0.1:{port}"
    deadline = time.time() + 20
    while True:
        try:
            with urllib.request.urlopen(base + "/health", timeout=1) as r:
                if r.status == 200:
                    break
        except OSError:
            pass
        if server.poll() is not None or time.time() > deadline:
            out = server.stdout.read().decode("utf-8", "replace") if server.stdout else ""
            server.kill()
            pytest.fail(f"сервер не поднялся:\n{out}")
        time.sleep(0.2)
    try:
        yield App(base, db_path, seed)
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()


def _send_worker_to_harvest(app):
    """Доска #63: работу без часов работник видит, только если его туда назначили на сегодня."""
    s = app.seed
    app.execute("INSERT INTO day_assignments (work_date, user_id, task_id, created_by) VALUES (?, ?, ?, ?)",
                s["today"], s["worker"]["id"], s["task_harvest"], s["manager"]["id"])


def test_smoke_worker(app):
    _send_worker_to_harvest(app)
    app.run("smoke_worker")


def test_smoke_manager(app):
    app.run("smoke_manager")


def test_manager_phone_other_zone(app):
    """Доска #33: телефон в другой зоне — «сегодня» всё равно по Мадриду."""
    app.run("manager_phone_other_zone")
    rows = app.query(
        "SELECT work_date, hours FROM work_entries WHERE user_id=? AND task_id=?",
        app.seed["worker"]["id"], app.seed["task_harvest"])
    assert [(d, float(h)) for d, h in rows] == [(app.seed["today"], 3.0)], rows


# ---------- Этап 0: мелкие поломки (ТЗ п. 1, 7, 8, 9) ----------

def test_worker_tabs(app):
    app.run("worker_tabs")


def test_worker_map(app):
    _send_worker_to_harvest(app)
    app.execute("UPDATE locations SET address=?, map_url=? WHERE name=?",
                "Camino del Río, 12", "https://maps.app.goo.gl/x1", "Поле 1 (север)")
    app.run("worker_map")


def _field(app, column: str):
    return app.query(f"SELECT {column} FROM locations WHERE name=?", "Поле 1 (север)")[0]


def test_field_map_tap(app):
    """Доска #55: нажали на снимок — точка, место и культура; свой текст не теряется."""
    app.run("field_map_tap")
    lat, lon, place, crop, address = _field(app, "lat, lon, place, crop, address")
    assert lat and lon and crop == "citrus" and place.startswith("Pla de Corbera")
    assert address == "Мой сад у реки"


def test_field_map_number(app):
    app.run("field_map_number")
    assert _field(app, "lat, lon, crop, address") == (39.17, -0.39, "citrus", None)


def test_field_map_down(app):
    """Службы молчат: точка и свой текст всё равно сохраняются."""
    app.run("field_map_down")
    assert _field(app, "lat, lon, crop, address") == (39.162178, -0.387316, None, "Сад за мостом")


def test_field_map_location(app):
    """Telegram отдаёт место или отказывает; поздний ответ точку не переставляет."""
    app.run("field_map_location")
    assert _field(app, "lat, lon, address") == (39.18, -0.4, None)


def test_field_voice(app):
    """Доска #55: голосовое записано в приложении, работник его слышит, микрофон отпускается."""
    app.execute("INSERT INTO clients (name, is_active) VALUES ('Ясный хутор', 1)")
    _send_worker_to_harvest(app)
    app.run("field_voice")
    assert app.query("SELECT COUNT(*) FROM field_voices") == [(0,)]
    logged = app.query("SELECT new_value FROM audit_log WHERE field='voice' ORDER BY id")
    # записано, заменено через «Сохранить», отправлено после обрыва связи, ещё раз
    # через «Сохранить» с закрытой карточкой, удалено
    assert len(logged) == 5 and logged[4][0] is None, logged
    assert int(logged[1][0]) > int(logged[0][0]), logged  # длительность зависит от нагрузки


def test_field_note(app):
    _send_worker_to_harvest(app)
    app.execute("UPDATE locations SET address=?, map_url=?, lat=?, lon=?, crop='citrus'"
                " WHERE name=?", "Camino del Río, 12", "https://maps.app.goo.gl/x1",
                39.162178, -0.387316, "Поле 1 (север)")
    app.run("field_note")
    assert _field(app, "note, address") == ("Въезд у колодца,\nпосле восьми", "Camino del Río, 12")


def test_manager_mark_paid(app):
    s = app.seed
    app.execute(
        "INSERT INTO payouts (user_id, period_start, period_end, gross, advances_total, net,"
        " status) VALUES (?, date(?, '-30 day'), date(?, '-1 day'), '120', '0', '120', 'accrued')",
        s["worker"]["id"], s["today"], s["today"])
    app.run("manager_mark_paid")
    assert app.query("SELECT status FROM payouts") == [("paid",)]
    assert app.query("SELECT COUNT(*) FROM audit_log WHERE entity='payouts'") == [(1,)]


def test_worker_no_work(app):
    s = app.seed
    app.execute("INSERT INTO day_assignments (work_date, user_id, task_id, created_by) VALUES (?, ?, ?, ?)",
                s["today"], s["worker"]["id"], s["task_harvest"], s["manager"]["id"])
    app.run("worker_no_work")


def test_worker_not_placed(app):
    """Доска #63: пока никого не назначили, старых работ под «Сегодня» нет."""
    # Часы за сегодня из сида значат, что день уже расставлен: здесь утро, их ещё нет.
    app.execute("DELETE FROM work_entries WHERE work_date=?", app.seed["today"])
    app.run("worker_not_placed")


def test_worker_today_hours(app):
    """Доска #30: часы, записанные руководителем, видны на «Сегодня» и «Часы»."""
    s = app.seed
    app.execute("INSERT INTO day_assignments (work_date, user_id, task_id, created_by) VALUES (?, ?, ?, ?)",
                s["today"], s["worker"]["id"], s["task_harvest"], s["manager"]["id"])
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
        " entered_by) VALUES (?, ?, ?, '8.00', '12.50', 'hourly', ?)",
        s["worker"]["id"], s["task_harvest"], s["today"], s["manager"]["id"])
    app.run("worker_today_hours")


def test_worker_changed_hours(app):
    s = app.seed
    for days in range(1, 8):
        app.execute(
            "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
            " entered_by) VALUES (?, ?, date(?, ?), '7.00', '12.50', 'hourly', ?)",
            s["worker"]["id"], s["task_water"], s["today"], f"-{days} day", s["manager"]["id"])
    entry = app.query("SELECT id FROM work_entries WHERE user_id=? AND work_date=?",
                      s["worker"]["id"], s["today"])[0][0]
    app.execute(
        "INSERT INTO audit_log (actor_id, entity, entity_id, field, old_value, new_value)"
        " VALUES (?, 'work_entries', ?, 'hours', '8.00', '4.00')", s["manager"]["id"], entry)
    app.run("worker_changed_hours")


def test_worker_money_format(app):
    app.run("worker_money_format")


def test_worker_inventory(app):
    app.run("worker_inventory")


def test_network_error_retry(app):
    app.run("network_error_retry")


# ---------- Этап 0: «Деньги» руководителя (ТЗ п. 3, 4, 5, 6) ----------

def test_money_advance_paid(app):
    """Доска #72: аванс больше заработка — «выплачено», а не «авансом»."""
    s = app.seed
    app.execute("DELETE FROM advances")
    ivan = app.query("SELECT id FROM users WHERE name=?", "Иван Петров")[0][0]
    for user, amount in ((s["worker2"]["id"], 450), (s["worker"]["id"], 50), (ivan, 150)):
        app.execute("INSERT INTO advances (user_id, date, amount, created_by) VALUES (?, ?, ?, ?)",
                    user, s["today"], amount, s["manager"]["id"])
    app.run("money_advance_paid")


def test_manager_money_table(app):
    app.run("manager_money_table")


def test_manager_advance(app):
    app.run("manager_advance")
    rows = app.query("SELECT amount FROM advances WHERE user_id=?", app.seed["worker"]["id"])
    assert sorted(float(r[0]) for r in rows) == [15.0, 20.0], rows


def test_manager_close(app):
    app.run("manager_close")
    rows = app.query("SELECT user_id, period_start, period_end, net FROM payouts ORDER BY user_id")
    assert len(rows) == 2, rows
    # Закрывается всё по сегодня (будущие дни — нет); первый расчёт начинается с первой записи.
    assert {(r[1], r[2]) for r in rows} == {(app.seed["today"], app.seed["today"])}, rows
    assert sum(float(r[3]) for r in rows) == 90.0, rows
    assert app.query("SELECT DISTINCT status FROM payouts") == [("paid",)]


def test_manager_pay_part(app):
    app.run("manager_pay_part")
    uid = app.seed["worker"]["id"]
    rows = app.query("SELECT user_id, net, status FROM payouts")
    assert [(r[0], float(r[1]), r[2]) for r in rows] == [(uid, 10.0, "paid")], rows


def test_manager_reports_menu(app):
    app.run("manager_reports_menu")


# ---------- Этап 1 ТЗ: понятность (сценарии в tests/browser/stage1.js) ----------

@pytest.mark.parametrize("scenario", [
    "header_clean", "readability", "readability_dark", "first_run_hints",
    "worker_today_money", "worker_history_format",
    "manager_dash_summary", "manager_tasks_list", "manager_tasks_empty",
    "nav_back_manager", "login_steps",
])
def test_stage1(app, scenario):
    app.run(scenario)


def test_worker_today_negative(app):
    # Аванс 100 € сверху: заработано 50,00, авансы 120,00 → минус 70,00.
    app.execute(
        "INSERT INTO advances (user_id, amount, date, comment, created_by) VALUES (?, ?, ?, ?, ?)",
        app.seed["worker"]["id"], "100.00", app.seed["today"], "test", app.seed["manager"]["id"],
    )
    app.run("worker_today_negative")


def test_worker_lang_persist(app):
    app.run("worker_lang_persist")
    rows = app.query("SELECT lang FROM users WHERE id=?", app.seed["worker"]["id"])
    assert rows == [("es",)], rows


# ---------- Этап 2 ТЗ: сеть безопасности перед рефакторингом (tests/browser/sweep.js) ----------

@pytest.mark.parametrize("scenario", [
    "manager_team", "manager_clients", "manager_reports_tabs", "manager_task_matrix",
    "manager_money_periods",
    "lang_worker_uk", "lang_worker_es", "lang_manager_uk", "lang_manager_es",
])
def test_sweep(app, scenario):
    app.run(scenario)


def test_manager_inventory_handover(app):
    app.run("manager_inventory_handover")
    rows = app.query("SELECT h.user_id, h.qty FROM inventory_holdings h JOIN inventory_items i "
                     "ON i.id = h.item_id WHERE i.name=?", "Секатор №3")
    assert rows == [(app.seed["worker2"]["id"], 1)], rows


def test_manager_inventory_return(app):
    app.run("manager_inventory_return")
    assert app.query("SELECT stock FROM inventory_items WHERE name=?", "Секатор №3") == [(1,)]
    assert app.query("SELECT COUNT(*) FROM inventory_holdings") == [(0,)]


def _water_entry(app):
    return app.query(
        "SELECT id, hours FROM work_entries WHERE user_id=? AND task_id=? AND work_date=?",
        app.seed["worker"]["id"], app.seed["task_water"], app.seed["today"],
    )


def test_manager_edit_hours(app):
    app.run("manager_edit_hours")
    rows = _water_entry(app)
    assert [float(r[1]) for r in rows] == [5.0], rows
    audit = app.query(
        "SELECT field, old_value, new_value, reason, actor_id FROM audit_log "
        "WHERE entity='work_entries' AND entity_id=?", rows[0][0],
    )
    assert len(audit) == 1, audit
    field, old, new, reason, actor = audit[0]
    assert (field, float(old), float(new), reason) == ("hours", 4.0, 5.0, "Ошибся при записи"), audit
    assert actor == app.seed["manager"]["id"], audit


def test_manager_task_cell_edit(app):
    app.run("manager_task_cell_edit")
    rows = _water_entry(app)
    assert [float(r[1]) for r in rows] == [5.0], rows
    audit = app.query(
        "SELECT field, old_value, new_value, reason FROM audit_log "
        "WHERE entity='work_entries' AND entity_id=?", rows[0][0],
    )
    assert len(audit) == 1, audit
    assert (audit[0][0], float(audit[0][1]), float(audit[0][2]), audit[0][3]) == (
        "hours", 4.0, 5.0, "Ошибся при записи"), audit


def test_manager_task_finish_screen(app):
    app.run("manager_task_finish_screen")
    rows = app.query("SELECT status FROM tasks WHERE id=?", app.seed["task_water"])
    assert str(rows[0][0]).lower().endswith("done"), rows


def test_manager_edit_hours_no_reason(app):
    app.run("manager_edit_hours_no_reason")
    rows = _water_entry(app)
    assert [float(r[1]) for r in rows] == [4.0], rows
    assert app.query("SELECT count(*) FROM audit_log WHERE entity='work_entries'") == [(0,)]


def test_manager_finish_task(app):
    app.run("manager_finish_task")
    rows = app.query("SELECT status FROM tasks WHERE id=?", app.seed["task_water"])
    assert str(rows[0][0]).lower().endswith("done"), rows
    other = app.query("SELECT status FROM tasks WHERE id=?", app.seed["task_harvest"])
    assert str(other[0][0]).lower().endswith("active"), other


def test_manager_money_since_close(app):
    app.run("manager_money_since_close")
    assert app.query("SELECT count(*) FROM payouts") == [(2,)]


def test_manager_reports_money_format(app):
    app.run("manager_reports_money_format")


def test_manager_reports_names(app):
    app.run("manager_reports_names")


def test_manager_edit_hours_sheet(app):
    app.run("manager_edit_hours_sheet")


# ---------- Доска #10, шаг 1 «Починка» (сценарии в tests/browser/fixes.js) ----------

@pytest.mark.parametrize("scenario", [
    "fix_sheet_contrast", "fix_same_for_all_done",
    "fix_worker_pay_label", "fix_people_labels", "fix_auth_error",
])
def test_fix(app, scenario):
    app.run(scenario)


def test_fix_advance_form_creates_nothing(app):
    app.run("fix_advance_form")
    assert app.query("SELECT COUNT(*) FROM advances") == [(1,)]


def test_fix_same_for_all_keeps_entered_hours(app):
    # Пётр уже записан на «Сбор урожая» на 5 ч; «Всем одинаково 8» не должно это менять.
    s = app.seed
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
        " entered_by) VALUES (?, ?, ?, '5.00', '12.50', 'hourly', ?)",
        s["worker"]["id"], s["task_harvest"], s["today"], s["manager"]["id"],
    )
    app.run("fix_same_for_all")
    rows = app.query(
        "SELECT user_id, hours FROM work_entries WHERE task_id=? AND work_date=? ORDER BY user_id",
        s["task_harvest"], s["today"],
    )
    assert [(r[0], float(r[1])) for r in rows] == [
        (s["worker"]["id"], 5.0), (s["worker2"]["id"], 8.0), (s["worker3"]["id"], 8.0),
    ], rows
    assert app.query("SELECT COUNT(*) FROM audit_log") == [(0,)]


def test_fix_worker_pay_label_after_close(app):
    s = app.seed
    app.execute(
        "INSERT INTO payouts (user_id, period_start, period_end, gross, advances_total, net,"
        " status) VALUES (?, date(?, '-30 day'), date(?, '-1 day'), '0', '0', '0', 'accrued')",
        s["worker"]["id"], s["today"], s["today"],
    )
    app.run("fix_worker_pay_label_after_close")


def test_fix_same_for_all_one_person(app):
    s = app.seed
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
        " entered_by) VALUES (?, ?, ?, '5.00', '12.50', 'hourly', ?)",
        s["worker"]["id"], s["task_harvest"], s["today"], s["manager"]["id"],
    )
    app.run("fix_same_for_all_one_person")


# ---------- Доска #11, шаг 2 «Деньги»: поправки задним числом (tests/browser/money.js) ----------

def _close_yesterday_and_add_late_hours(app):
    """Расчёт по вчера уже закрыт; потом Олегу задним числом записали 3 ч позавчера."""
    s = app.seed
    for uid in (s["worker"]["id"], s["worker2"]["id"]):
        app.execute(
            "INSERT INTO payouts (user_id, period_start, period_end, gross, advances_total, net,"
            " status) VALUES (?, date(?, '-30 day'), date(?, '-1 day'), '0', '0', '0', 'accrued')",
            uid, s["today"], s["today"],
        )
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
        " entered_by) VALUES (?, ?, date(?, '-2 day'), '3.00', '10.00', 'hourly', ?)",
        s["worker2"]["id"], s["task_harvest"], s["today"], s["manager"]["id"],
    )


def test_money_late_hours_go_to_next_payroll(app):
    _close_yesterday_and_add_late_hours(app)
    app.run("money_late_hours")
    rows = app.query(
        "SELECT user_id, net FROM payouts WHERE period_end=? ORDER BY user_id", app.seed["today"])
    assert [(r[0], float(r[1])) for r in rows] == [
        (app.seed["worker"]["id"], 30.0), (app.seed["worker2"]["id"], 90.0)], rows


def _old_week_hours(app):
    """Олегу 2 ч (20,00 €) ровно неделю назад — это всегда прошлая неделя."""
    s = app.seed
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
        " entered_by) VALUES (?, ?, date(?, '-7 day'), '2.00', '10.00', 'hourly', ?)",
        s["worker2"]["id"], s["task_harvest"], s["today"], s["manager"]["id"])


def _week_of_days(app):
    """Доска #77: прошлая неделя Олега — разные ставки, две работы в день, часы без ставки,
    дробные копейки и аванс."""
    s = app.seed
    today = date.fromisoformat(s["today"])
    monday = today - timedelta(days=today.weekday() + 7)
    for day, task, hours, rate in (
            (0, "task_harvest", "7.25", "13.33"), (1, "task_harvest", "8.00", "10.00"),
            (2, "task_harvest", "4.00", "10.00"), (2, "task_water", "3.00", "10.00"),
            (3, "task_harvest", "6.00", "0.00")):
        app.execute(
            "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
            " entered_by) VALUES (?, ?, ?, ?, ?, 'hourly', ?)",
            s["worker2"]["id"], s[task], (monday + timedelta(days=day)).isoformat(), hours, rate,
            s["manager"]["id"])
    app.execute(
        "INSERT INTO advances (user_id, amount, date, created_by) VALUES (?, '25.00', ?, ?)",
        s["worker2"]["id"], (monday + timedelta(days=1)).isoformat(), s["manager"]["id"])
    # Ивану — часы по 0 € и аванс в ту же неделю.
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
        " entered_by) VALUES (?, ?, ?, '3.50', '0.00', 'hourly', ?)",
        s["worker3"]["id"], s["task_harvest"], monday.isoformat(), s["manager"]["id"])
    app.execute(
        "INSERT INTO advances (user_id, amount, date, created_by) VALUES (?, '300.00', ?, ?)",
        s["worker3"]["id"], monday.isoformat(), s["manager"]["id"])


def test_money_week_by_days(app):
    _week_of_days(app)
    app.run("money_days")


def test_money_week_by_days_after_week_start_change(app):
    s = app.seed
    today = date.fromisoformat(s["today"])
    monday = today - timedelta(days=today.weekday())
    for day in (monday - timedelta(days=10), monday - timedelta(days=1)):   # пт и вс
        app.execute(
            "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
            " entered_by) VALUES (?, ?, ?, '8.00', '11.00', 'hourly', ?)",
            s["worker3"]["id"], s["task_harvest"], day.isoformat(), s["manager"]["id"])
    app.execute(
        "INSERT INTO advances (user_id, amount, date, created_by) VALUES (?, '50.00', ?, ?)",
        s["worker3"]["id"], monday.isoformat(), s["manager"]["id"])
    app.run("money_days_switch")


def test_money_week_step_and_pay_old_week(app):
    _old_week_hours(app)
    app.run("money_week_step")
    rows = app.query("SELECT user_id, net, status FROM payouts")
    assert [(r[0], float(r[1]), r[2]) for r in rows] == [(app.seed["worker2"]["id"], 20.0, "paid")], rows


def test_money_pay_one_week_from_list(app):
    _old_week_hours(app)
    app.run("money_pay_one_week")
    rows = app.query("SELECT user_id, net, status, for_week FROM payouts")
    assert [(r[0], float(r[1]), r[2]) for r in rows] == [(app.seed["worker2"]["id"], 20.0, "paid")], rows
    day = date.fromisoformat(app.seed["today"])
    assert rows[0][3] == (day - timedelta(days=day.weekday() + 7)).isoformat(), rows


def test_money_mark_all_pays_only_shown_week(app):
    _old_week_hours(app)
    app.run("money_mark_all_week")
    day = date.fromisoformat(app.seed["today"])
    monday = (day - timedelta(days=day.weekday())).isoformat()
    rows = app.query("SELECT user_id, net, for_week FROM payouts ORDER BY user_id")
    assert [(r[0], float(r[1]), r[2]) for r in rows] == [
        (app.seed["worker"]["id"], 30.0, monday), (app.seed["worker2"]["id"], 60.0, monday)], rows


def test_money_pay_everything(app):
    _old_week_hours(app)
    app.run("money_pay_everything")
    rows = app.query("SELECT user_id, net, for_week FROM payouts")
    assert [(r[0], float(r[1]), r[2]) for r in rows] == [(app.seed["worker2"]["id"], 80.0, None)], rows


def test_money_week_worker_sees_debt_and_history(app):
    _old_week_hours(app)
    app.run("money_week_worker")


def test_money_late_hours_worker_sees_correction(app):
    _close_yesterday_and_add_late_hours(app)
    app.run("money_late_hours_worker")


# ---------- Доска #16: день руководителя (сценарии в tests/browser/day.js) ----------

def _day_setup(app, *, yesterday=False, placed=False):
    """Чистый день: сегодня часов нет. yesterday — вчера Пётр и Олег по 8 ч, Иван 7 ч
    на «Сборе урожая»; placed — сегодня все трое расставлены на «Сбор урожая»."""
    s = app.seed
    app.execute("DELETE FROM work_entries WHERE work_date=?", s["today"])
    trio = ((s["worker"], "8.00", "12.50"), (s["worker2"], "8.00", "10.00"), (s["worker3"], "7.00", "11.00"))
    if yesterday:
        for w, h, rate in trio:
            app.execute(
                "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
                " entered_by) VALUES (?, ?, date(?, '-1 day'), ?, ?, 'hourly', ?)",
                w["id"], s["task_harvest"], s["today"], h, rate, s["manager"]["id"],
            )
    if placed:
        for w, _, _ in trio:
            app.execute(
                "INSERT INTO day_assignments (work_date, user_id, task_id, created_by) VALUES (?, ?, ?, ?)",
                s["today"], w["id"], s["task_harvest"], s["manager"]["id"],
            )


def _placed_today(app):
    return app.query(
        "SELECT user_id, task_id FROM day_assignments WHERE work_date=? ORDER BY user_id",
        app.seed["today"])


def test_day_like_yesterday(app):
    _day_setup(app, yesterday=True)
    app.run("day_like_yesterday")
    s = app.seed
    assert _placed_today(app) == [(w["id"], s["task_harvest"])
                                  for w in (s["worker"], s["worker2"], s["worker3"])]


def test_day_evening_hours(app):
    _day_setup(app, placed=True)
    app.run("day_evening_hours")
    s = app.seed
    rows = app.query(
        "SELECT user_id, hours, entered_by FROM work_entries WHERE work_date=? ORDER BY user_id",
        s["today"])
    m = s["manager"]["id"]
    assert [(r[0], float(r[1]), r[2]) for r in rows] == [
        (s["worker"]["id"], 8.0, m), (s["worker2"]["id"], 8.0, m), (s["worker3"]["id"], 6.0, m)], rows
    # Правка Ивана 8 → 6 — в журнале
    log = app.query("SELECT old_value, new_value, actor_id FROM audit_log WHERE entity='work_entries'")
    assert log == [("8.00", "6.00", m)], log


def test_day_fix_yesterday(app):
    _day_setup(app, yesterday=True)
    app.run("day_fix_yesterday")
    rows = app.query(
        "SELECT hours FROM work_entries WHERE user_id=? AND work_date=date(?, '-1 day')",
        app.seed["worker2"]["id"], app.seed["today"])
    assert [float(r[0]) for r in rows] == [7.5], rows
    assert app.query("SELECT old_value, new_value FROM audit_log WHERE entity='work_entries'") == [
        ("8.00", "7.50")]


def test_day_yesterday_all_jobs(app):
    """Доска #71, как в рабочей базе: вчера две законченные работы — на 10 человек и на 1."""
    _day_setup(app)
    s = app.seed
    crew = [s["worker"]["id"], s["worker2"]["id"], s["worker3"]["id"]]
    for n in range(1, 9):
        app.execute("INSERT INTO users (name, lang, hourly_rate, is_manager, is_active, created_at)"
                    " VALUES (?, 'ru', '10.00', 0, 1, CURRENT_TIMESTAMP)", f"Работник Номер {n}")
    crew += [r[0] for r in app.query("SELECT id FROM users WHERE name LIKE 'Работник Номер %' ORDER BY id")]
    rows = [(uid, s["task_harvest"], "6.40") for uid in crew[:10]] + [(crew[10], s["task_water"], "8.00")]
    for uid, task, hours in rows:
        app.execute("INSERT INTO day_assignments (work_date, user_id, task_id, created_by)"
                    " VALUES (date(?, '-1 day'), ?, ?, ?)", s["today"], uid, task, s["manager"]["id"])
        app.execute(
            "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
            " entered_by) VALUES (?, ?, date(?, '-1 day'), ?, '10.00', 'hourly', ?)",
            uid, task, s["today"], hours, s["manager"]["id"])
    app.execute("UPDATE tasks SET status='done'")
    # и забытые часы за прошлую неделю — они выше «Вчера»
    app.execute("UPDATE tasks SET date_start=date(?, '-30 day')", s["today"])
    _forgotten(app, 6, "worker", "task_harvest")
    app.run("day_yesterday_all")


def test_day_yesterday_thirty(app):
    """Доска #71: 30 человек с длинными именами на двух работах — не простыня."""
    _day_setup(app)
    s = app.seed
    crew = [s["worker"]["id"], s["worker2"]["id"], s["worker3"]["id"]]
    for n in range(1, 28):
        app.execute("INSERT INTO users (name, lang, hourly_rate, is_manager, is_active, created_at)"
                    " VALUES (?, 'ru', '10.00', 0, 1, CURRENT_TIMESTAMP)", f"Работников Константин {n:02}")
    crew += [r[0] for r in app.query(
        "SELECT id FROM users WHERE name LIKE 'Работников Константин %' ORDER BY name")]
    big, small = crew[:24], crew[24:]
    names = dict(app.query("SELECT id, name FROM users"))
    by_name = sorted(big, key=lambda uid: names[uid].lower())
    s["hidden"] = by_name[-1]
    empty, short = by_name[10:12], by_name[15]
    for uid, task in [(u, s["task_harvest"]) for u in big] + [(u, s["task_water"]) for u in small]:
        app.execute("INSERT INTO day_assignments (work_date, user_id, task_id, created_by)"
                    " VALUES (date(?, '-1 day'), ?, ?, ?)", s["today"], uid, task, s["manager"]["id"])
        if uid not in empty:
            app.execute(
                "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
                " entered_by) VALUES (?, ?, date(?, '-1 day'), ?, '10.00', 'hourly', ?)",
                uid, task, s["today"], "4.00" if uid == short else "8.00", s["manager"]["id"])
    app.run("day_yesterday_thirty")
    assert app.query("SELECT hours FROM work_entries WHERE user_id=? AND work_date=date(?, '-1 day')",
                     s["hidden"], s["today"]) == [(6,)]


def test_job_look(app):
    """Доска #74: цвет и рисунок работы одинаковы на «Сегодня», в выборе, в «Заданиях» и внутри."""
    _day_setup(app, yesterday=True, placed=True)
    app.run("job_look")


def test_no_network_said_once(app):
    _day_setup(app, placed=True)
    app.run("no_network_said_once")


# Рисунок и цвет по названию (webapp/src/41_job_look.js): слова на трёх языках.
JOB_LOOKS = {
    "Сбор мандаринов": "citrus", "Recogida de naranjas": "citrus", "Сбор хурмы": "round",
    "Сбор киви": "kiwi", "Полив": "drop", "Крапельний полив": "drop", "Зрошення": "drop", "Riego": "drop",
    "Сбор горошка": "basket", "Обработка порошком": "field", "Сбор оливок": "olive",
    "Обрезка деревьев": "shears", "Підрізання дерев": "shears", "Poda": "shears", "Уборка веток": "branch",
    "Прополка": "sprout", "Прополювання": "sprout", "Садіння": "sprout", "Высадка рассады": "sprout",
    "Desbroce": "sprout", "Навантаження": "crate", "Погрузка": "crate", "Labrar": "tractor",
    "Збір урожаю": "basket", "Сборка теплицы": "field", "Автополив": "drop",
    "Капельный-полив": "drop", "Збирання врожаю в саді": "basket", "Ремонт забора": "field", "": "field",
    "Автоматический полив": "drop", "Автоматичний полив": "drop", "Томаты": "round", "Сбор томатов": "round",
    "Собрать урожай": "basket", "Зібрати врожай": "basket", "Загрузка": "crate", "Саджання": "sprout",
    "Полоть грядки": "sprout", "Sembrar": "sprout", "Desbrozar": "sprout", "Собрание": "field",
    "Собрать теплицу": "field", "Cambiar desembrague": "field", "Resembrar": "sprout",
}


@pytest.mark.skipif(shutil.which("node") is None, reason="нужен node")
def test_job_look_by_title():
    src = (Path(__file__).resolve().parent.parent / "webapp" / "src" / "41_job_look.js").read_text("utf-8")
    code = (src + ";const T=" + json.dumps(list(JOB_LOOKS)) + ";process.stdout.write(JSON.stringify("
            "[T.map((x)=>jobLook(x)),jobLook(null),JOB_COLORS,Object.keys(JOB_ART)]))")
    out = subprocess.run(["node", "-e", code], capture_output=True, encoding="utf-8", check=True)
    looks, empty, colors, arts = json.loads(out.stdout)
    assert {t: x["art"] for t, x in zip(JOB_LOOKS, looks)} == JOB_LOOKS
    assert empty["art"] == "field"
    assert all(x["color"] in colors and x["art"] in arts for x in looks + [empty])


def test_day_busy(app):
    """Доска #74: сегодня 6 работ, на одной 30 человек, у одного нет ставки."""
    _day_setup(app)
    s = app.seed
    crew = [s["worker"]["id"], s["worker2"]["id"], s["worker3"]["id"]]
    for n in range(1, 28):
        app.execute("INSERT INTO users (name, lang, hourly_rate, is_manager, is_active, created_at)"
                    " VALUES (?, 'ru', ?, 0, 1, CURRENT_TIMESTAMP)",
                    f"Работников Константин {n:02}", "0" if n == 1 else "10.00")
    crew += [r[0] for r in app.query("SELECT id FROM users WHERE name LIKE 'Работников %' ORDER BY id")]
    tasks = [s["task_harvest"], s["task_water"]]
    for n in range(4):
        app.execute("INSERT INTO tasks (id, title, client_id, status, date_start, created_by, created_at)"
                    " SELECT ?, ?, client_id, 'active', date_start, created_by, created_at FROM tasks WHERE id=?",
                    900 + n, f"Обрезка и вынос веток {n}", s["task_harvest"])
        tasks.append(900 + n)
    for k, task in enumerate(tasks):
        for uid in crew if k == 0 else crew[k * 4 + 1:k * 4 + 5]:
            app.execute("INSERT INTO day_assignments (work_date, user_id, task_id, created_by)"
                        " VALUES (?, ?, ?, ?)", s["today"], uid, task, s["manager"]["id"])
    app.run("day_busy")
    assert app.query("SELECT hours FROM work_entries WHERE user_id=? AND work_date=?",
                     s["worker2"]["id"], s["today"]) == [(6,)]


def test_day_off_many(app):
    """Доска #74: шестеро не на работе — свёрнуты в строку, поставить можно любого."""
    _day_setup(app, placed=True)
    for n in range(1, 7):
        app.execute("INSERT INTO users (name, lang, hourly_rate, is_manager, is_active, created_at)"
                    " VALUES (?, 'ru', '10.00', 0, 1, CURRENT_TIMESTAMP)", f"Свободный Номер {n}")
    [(app.seed["off"],)] = app.query("SELECT id FROM users WHERE name='Свободный Номер 3'")
    app.run("day_off_many")
    assert (app.seed["off"], app.seed["task_harvest"]) in _placed_today(app)


def test_tabs_fit_320(app):
    app.run("tabs_fit_320")


def test_day_absent_offline(app):
    _day_setup(app, placed=True)
    app.run("day_absent_offline")


def test_day_job_not_today(app):
    _day_setup(app, yesterday=True)
    app.execute("UPDATE tasks SET date_end=date(?, '-1 day') WHERE id=?",
                app.seed["today"], app.seed["task_harvest"])
    app.run("day_job_not_today")


def test_day_finish_marks_cards(app):
    _day_setup(app, yesterday=True, placed=True)
    app.run("day_finish_marks_cards")
    assert app.query("SELECT status FROM tasks WHERE id=?", app.seed["task_harvest"]) == [("done",)]


def test_day_today_done(app):
    _day_setup(app, placed=True)
    app.execute("UPDATE tasks SET status='done' WHERE id=?", app.seed["task_harvest"])
    app.run("day_today_done")


@pytest.mark.parametrize("scenario", ["day_not_worked", "day_lang_es"])
def test_day(app, scenario):
    _day_setup(app, yesterday=True, placed=scenario == "day_not_worked")
    app.run(scenario)


# ---------- Доска #19: «Люди» · Заказчики · Инвентарь (tests/browser/team19.js) ----------

@pytest.mark.parametrize("scenario", [
    "t19_person_one_tap", "t19_self_no_deactivate",
])
def test_t19(app, scenario):
    app.run(scenario)


def test_t19_people_search(app):
    # 4 человека в сиде + 3 — список длиннее 6, поле «Найти…» видно
    for name in ("Ahmed Benali", "Juan García", "Оксана Мельник"):
        app.execute("INSERT INTO users (name, lang, hourly_rate, is_manager, is_active, created_at)"
                    " VALUES (?, 'es', '11.00', 0, 1, CURRENT_TIMESTAMP)", name)
    app.run("t19_people_search")


def test_t19_self_lang(app):
    app.run("t19_self_lang")
    assert app.query("SELECT lang FROM users WHERE id=?", app.seed["manager"]["id"]) == [("es",)]


def test_t19_person_edit(app):
    app.run("t19_person_edit")
    rows = app.query("SELECT hourly_rate, phone FROM users WHERE id=?", app.seed["worker"]["id"])
    assert [(float(r[0]), r[1]) for r in rows] == [(13.0, "+34 600 111 222")], rows


def test_t19_person_lang(app):
    app.run("t19_person_lang")
    assert app.query("SELECT lang FROM users WHERE id=?", app.seed["worker"]["id"]) == [("es",)]
    assert app.query("SELECT lang FROM users WHERE id=?", app.seed["manager"]["id"]) == [("ru",)]


def test_t19_person_deactivate_restore(app):
    app.run("t19_person_deactivate_restore")
    uid = app.seed["worker2"]["id"]
    assert app.query("SELECT is_active FROM users WHERE id=?", uid) == [(1,)]
    changes = app.query(
        "SELECT new_value FROM audit_log WHERE entity='users' AND entity_id=? AND field='is_active' "
        "ORDER BY id", uid)
    assert [r[0] for r in changes] == ["False", "True"], changes


def test_t19_person_add(app):
    app.run("t19_person_add")
    rows = app.query("SELECT hourly_rate, phone, lang, is_active, is_manager, tg_id FROM users "
                     "WHERE name=?", "Lucía Romero")
    assert [(float(r[0]),) + tuple(r[1:]) for r in rows] == [
        (11.5, "+34 611 222 333", "es", 1, 0, None)], rows


def test_t19_client_add_places(app):
    app.run("t19_client_add_places")
    rows = app.query("SELECT l.name FROM locations l JOIN clients c ON c.id = l.client_id "
                     "WHERE c.name=?", "Rosa Martínez")
    assert rows == [("Kiwis, campo 9",)], rows


def test_t19_client_edit(app):
    app.run("t19_client_edit")
    assert app.query("SELECT name, notes FROM clients") == [("Ферма Солнечная 2", "Хозяин: Хосе")]
    assert sorted(r[0] for r in app.query("SELECT name FROM locations")) == [
        "Поле 1 (север)", "Поле 2", "Поле 3"]


def _inv(app) -> dict:
    """{предмет: (на складе, {user_id: штук})} из базы."""
    out = {name: (stock, {}) for name, stock in app.query("SELECT name, stock FROM inventory_items")}
    for name, uid, qty in app.query(
            "SELECT i.name, h.user_id, h.qty FROM inventory_holdings h "
            "JOIN inventory_items i ON i.id = h.item_id"):
        out[name][1][uid] = qty
    return out


def test_t19_inventory_flow(app):
    app.run("t19_inventory_flow")
    s = app.seed
    assert _inv(app) == {"Секатор №3": (0, {s["worker3"]["id"]: 1}), "Лестница": (1, {})}


def test_t19_inventory_batch_crew(app):
    app.run("t19_inventory_batch_crew")
    s = app.seed
    assert _inv(app) == {
        "Секатор №3": (0, {s["worker"]["id"]: 1}),
        "Перчатки (пары)": (35, {}),
    }
    # выдача бригаде — одна запись в журнале, «забрать у всех» — тоже одна
    gives = app.query("SELECT new_value FROM audit_log WHERE entity='inventory' AND field='give'")
    assert len(gives) == 1 and "×2" in gives[0][0], gives
    backs = app.query("SELECT old_value FROM audit_log WHERE entity='inventory' AND field='return'")
    assert len(backs) == 1 and "Олег Иванов ×2" in backs[0][0], backs


def test_t19_inventory_several_short(app):
    app.run("t19_inventory_several_short")
    s = app.seed
    assert _inv(app)["Ведро"] == (0, {s[k]["id"]: 1 for k in ("worker", "worker2", "worker3")})


def test_t19_inventory_part(app):
    s = app.seed
    app.execute("INSERT INTO inventory_items (id, name, stock) VALUES (50, 'Секатор Felco', 5)")
    app.execute("INSERT INTO inventory_holdings (item_id, user_id, qty) VALUES (50, ?, 4)",
                s["worker"]["id"])
    app.run("t19_inventory_part")
    assert _inv(app)["Секатор Felco"] == (6, {s["worker2"]["id"]: 2})
    offs = app.query("SELECT old_value FROM audit_log WHERE entity='inventory' AND field='write_off'")
    assert offs == [("Пётр Сидоров ×1",)], offs


def test_t19_inventory_card_and_writeoff(app):
    app.run("t19_inventory_card_and_writeoff")
    assert _inv(app) == {"Ведро": (0, {app.seed["worker2"]["id"]: 1})}

# ---------- Доска #48: уволенный, которого добавляют снова ----------

def _left(app):
    app.execute("UPDATE users SET is_active=0, phone=? WHERE id=?",
                "+34 611 480 777", app.seed["worker2"]["id"])


def test_restore_left_person(app):
    _left(app)
    app.run("t48_restore_left")
    who = app.seed["worker2"]["id"]
    [(active, rate, tg)] = app.query(
        "SELECT is_active, hourly_rate, tg_id FROM users WHERE id=?", who)
    assert (active, float(rate), tg) == (1, 13.0, app.seed["worker2"]["tg_id"])
    assert app.query("SELECT COUNT(*) FROM users WHERE name=?", "Олег снова") == [(0,)]
    assert app.query("SELECT COUNT(*) FROM work_entries WHERE user_id=?", who) == [(1,)]


def test_add_new_despite_left_phone(app):
    _left(app)
    app.run("t48_add_new_anyway")
    assert app.query("SELECT is_active, tg_id FROM users WHERE id=?",
                     app.seed["worker2"]["id"]) == [(0, None)]
    assert app.query("SELECT COUNT(*) FROM users WHERE name=?", "Олег снова") == [(1,)]



# ---------- Доска #24: приглашение по ссылке (tests/browser/invite24.js) ----------

def test_invite24_flow(app):
    app.run("invite24_flow")
    rows = app.query("SELECT id FROM users WHERE name=?", "Марко Новый")
    assert len(rows) == 1, rows
    # первая ссылка и выпущенная взамен — обе отменены
    invites = app.query("SELECT used_at, revoked_at FROM invites WHERE user_id=?", rows[0][0])
    assert len(invites) == 2 and all(u is None and r is not None for u, r in invites), invites
    assert app.query("SELECT tg_id FROM users WHERE id=?",
                     app.seed["worker2"]["id"]) == [(None,)]


def test_invite24_join(app):
    result = app.run("invite24_join")
    rows = app.query("SELECT tg_id FROM users WHERE name=?", "Нина Новая")
    assert rows == [(result["data"]["tg"],)], rows


# ---------- Доска #42: ввод часов и сумм ----------

def _harvest_by_user(app):
    return dict(app.query("SELECT user_id, CAST(hours AS REAL) FROM work_entries WHERE task_id=?",
                          app.seed["task_harvest"]))


def test_input42_comma_for_everyone(app):
    app.run("input42_comma_all")
    s = app.seed
    assert _harvest_by_user(app) == {s[w]["id"]: 7.5 for w in ("worker", "worker2", "worker3")}


def test_input42_unclear_hours_are_not_saved(app):
    app.run("input42_unclear_hours")
    assert _harvest_by_user(app) == {}


def test_input42_quick_buttons(app):
    app.run("input42_chips")


def test_input42_retry_after_partial_save(app):
    app.run("input42_partial")
    s = app.seed
    assert _harvest_by_user(app) == {
        s["worker"]["id"]: 5, s["worker2"]["id"]: 6.5, s["worker3"]["id"]: 7}


def test_input42_resent_advance_is_written_once(app):
    app.run("input42_advance_retry")
    rows = app.query("SELECT CAST(amount AS REAL) FROM advances WHERE user_id=?",
                     app.seed["worker2"]["id"])
    assert rows == [(15.5,), (15.5,)]  # один из-за повтора не задвоен, второй — намеренный


def test_input42_same_advance_after_closing_the_form(app):
    app.run("input42_advance_again")
    rows = app.query("SELECT CAST(amount AS REAL) FROM advances WHERE user_id=? ORDER BY id",
                     app.seed["worker2"]["id"])
    assert rows == [(15.5,), (16.0,), (16.0,), (17.0,), (17.0,)]


def test_input42_hours_messages(app):
    app.run("input42_hours_messages")


def test_input42_reopened_hours_screen(app):
    app.run("input42_reopen")


def test_input42_rate_with_comma(app):
    app.run("input42_rate")
    assert app.query("SELECT CAST(hourly_rate AS REAL) FROM users WHERE name='Новенький'") == [(12.5,)]


# ---------- Доска #43: отмена выплат и авансов (tests/browser/cancel43.js) ----------

def test_cancel43_payout(app):
    app.run("cancel43_payout")
    who = app.seed["worker2"]["id"]
    assert app.query("SELECT COUNT(*) FROM payouts WHERE user_id=? AND cancelled_at IS NOT NULL",
                     who) == [(1,)]
    assert app.query("SELECT COUNT(*) FROM audit_log WHERE entity='payouts' AND field='cancelled'"
                     ) == [(1,)]


def test_cancel43_advance_from_card(app):
    app.run("cancel43_advance_card")
    assert app.query("SELECT cancelled_by FROM advances WHERE user_id=?",
                     app.seed["worker"]["id"]) == [(app.seed["manager"]["id"],)]


def test_cancel43_search_by_name(app):
    for i in range(1, 5):  # поле появляется в длинном списке
        app.execute("INSERT INTO users (name, lang, hourly_rate, is_manager, is_active)"
                    " VALUES (?, 'ru', '10', 0, 1)", f"Запасной {i}")
    app.run("cancel43_search")


def test_cancel43_report_shows_only_what_is_owed(app):
    app.run("cancel43_report")



# ---------- Доска #44: ставка по дням и часы по 0 € ----------

def _no_rate_ivan(app, *, placed: str | None = None):
    """Иван без ставки и с 8 часами по 0 € за вчера."""
    ivan = app.seed["worker3"]["id"]
    today = date.fromisoformat(app.seed["today"])
    app.seed["yesterday"] = (today - timedelta(days=1)).isoformat()
    app.execute("UPDATE users SET hourly_rate=0 WHERE id=?", ivan)
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot,"
        " pay_type, entered_by) VALUES (?, ?, ?, 8, 0, 'hourly', ?)",
        ivan, app.seed["task_harvest"], app.seed["yesterday"], app.seed["manager"]["id"])
    if placed:
        app.execute(
            "INSERT INTO day_assignments (work_date, user_id, task_id, created_by)"
            " VALUES (?, ?, ?, ?)",
            placed, ivan, app.seed["task_harvest"], app.seed["manager"]["id"])
    return ivan


def test_rate44_recalc_zero_hours(app):
    ivan = _no_rate_ivan(app)
    app.run("rate44_recalc")
    assert app.query("SELECT CAST(rate_snapshot AS REAL) FROM work_entries WHERE user_id=?",
                     ivan) == [(12.0,)]


def test_rate44_edit_keeps_rate_and_dates_the_new_one(app):
    _no_rate_ivan(app)
    app.run("rate44_edit")
    petr = app.seed["worker"]["id"]
    rows = app.query("SELECT from_date, CAST(rate AS REAL) FROM user_rates WHERE user_id=?"
                     " ORDER BY from_date", petr)
    assert rows == [("1970-01-01", 12.5), (app.seed["yesterday"], 14.0)], rows
    # записанные сегодня часы остались по прежней ставке
    assert app.query("SELECT CAST(rate_snapshot AS REAL) FROM work_entries WHERE user_id=?",
                     petr) == [(12.5,)]


def test_rate44_add_without_rate_asks_first(app):
    app.run("rate44_add")
    assert app.query("SELECT CAST(hourly_rate AS REAL) FROM users WHERE name=?",
                     "Новый Без Ставки") == [(0.0,)]


def test_rate44_missing_rate_on_hours_screens(app):
    _no_rate_ivan(app, placed=app.seed["today"])
    app.run("rate44_day")


def test_rate44_missing_rate_on_task_hours(app):
    _no_rate_ivan(app)
    app.run("rate44_task_hours")


def test_rate44_bot_button_opens_the_card(app):
    _no_rate_ivan(app)
    app.run("rate44_link")


def test_rate44_date_only_change_asks_first(app):
    _no_rate_ivan(app)
    app.run("rate44_date_only")
    # ставка одна и та же на все дни: переносить нечего, истории не появляется
    assert app.query("SELECT COUNT(*) FROM user_rates") == [(0,)]


def test_rate44_second_change_the_same_day_keeps_the_shown_date(app):
    _no_rate_ivan(app)
    app.run("rate44_same_day")
    rows = app.query("SELECT user_id, from_date, CAST(rate AS REAL) FROM user_rates"
                     " ORDER BY user_id, from_date")
    petr, ivan = app.seed["worker"]["id"], app.seed["worker3"]["id"]
    assert sorted(rows) == sorted([
        (petr, "1970-01-01", 12.5), (petr, app.seed["yesterday"], 14.0),
        (petr, app.seed["today"], 15.0), (ivan, "1970-01-01", 13.0)]), rows


# ---------- Доска #45: вчера и завершённые работы (tests/browser/ended.js) ----------

def _placed_yesterday(app):
    s = app.seed
    _day_setup(app)
    app.execute("DELETE FROM work_entries WHERE work_date=date(?, '-1 day')", s["today"])
    for w in (s["worker"], s["worker2"], s["worker3"]):
        app.execute(
            "INSERT INTO day_assignments (work_date, user_id, task_id, created_by)"
            " VALUES (date(?, '-1 day'), ?, ?, ?)",
            s["today"], w["id"], s["task_harvest"], s["manager"]["id"])


def test_e45_yesterday_all(app):
    _placed_yesterday(app)
    app.run("e45_yesterday_all")
    rows = app.query("SELECT user_id, hours FROM work_entries WHERE work_date=date(?, '-1 day')"
                     " ORDER BY user_id", app.seed["today"])
    assert [(r[0], float(r[1])) for r in rows] == [
        (app.seed[k]["id"], 8.0) for k in ("worker", "worker2", "worker3")], rows


def test_e45_task_screen(app):
    s = app.seed
    app.execute("UPDATE tasks SET status='done' WHERE id=?", s["task_water"])
    app.execute("INSERT INTO clients (id, name, is_active) VALUES (50, 'Другой заказчик', 1)")
    app.execute("INSERT INTO locations (id, client_id, name) VALUES (50, 50, 'Другое поле')")
    app.execute(
        "INSERT INTO tasks (id, title, client_id, status, date_start, created_by, created_at)"
        " VALUES (50, 'Пустая', (SELECT client_id FROM tasks WHERE id=?), 'active',"
        " date(?, '+2 day'), ?, datetime('now'))",
        s["task_harvest"], s["today"], s["manager"]["id"])
    s["task_empty"] = 50
    app.run("e45_task_screen")
    assert app.query("SELECT title, client_id FROM tasks WHERE id=50") == [("Пустая 2", 50)]
    assert app.query("SELECT location_id FROM task_locations WHERE task_id=50") == [(50,)]
    assert app.query("SELECT status FROM tasks WHERE id=?", s["task_water"]) == [("active",)]


def test_e45_copy_skipped(app):
    _placed_yesterday(app)
    app.execute("UPDATE users SET is_active=0 WHERE id=?", app.seed["worker3"]["id"])
    app.run("e45_copy_skipped")
    assert _placed_today(app) == [
        (app.seed[k]["id"], app.seed["task_harvest"]) for k in ("worker", "worker2")]


# ---------- Доска #46: часы не теряются (сценарии в tests/browser/offline46.js) ----------

def _today_hours(app):
    return [(u, float(h)) for u, h in app.query(
        "SELECT user_id, hours FROM work_entries WHERE work_date=? AND task_id=? ORDER BY user_id",
        app.seed["today"], app.seed["task_harvest"])]


def _trio_hours(app, *hours):
    s = app.seed
    return [(w["id"], h) for w, h in zip((s["worker"], s["worker2"], s["worker3"]), hours)]


def test_off_day_hours(app):
    _day_setup(app, placed=True)
    app.run("off_day_hours")
    assert _today_hours(app) == _trio_hours(app, 8.0, 8.0, 6.0)


@pytest.mark.parametrize("scenario", ["off_lost_response", "off_reload", "off_expired"])
def test_off_hours_once(app, scenario):
    _day_setup(app, placed=True)
    app.run(scenario)
    assert _today_hours(app) == _trio_hours(app, 8.0, 8.0, 8.0)


def test_off_note(app):
    _day_setup(app, placed=True)
    app.run("off_note")
    assert _today_hours(app) == _trio_hours(app, 8.0, 6.0, 8.0)


def test_off_entry_elsewhere(app):
    _day_setup(app)
    app.run("off_entry_elsewhere")
    s = app.seed
    assert _today_hours(app) == [(s["worker"]["id"], 5.0)]


@pytest.mark.parametrize("scenario", ["off_close_typed"])
def test_off_login(app, scenario):
    _day_setup(app)
    app.run(scenario)


def test_off_move_again(app):
    app.run("off_move_again")
    # 1 (повтор из той же шторки) + 1 (ответ потерян) + 1 (подтверждённая вторая поставка)
    assert app.query("SELECT stock FROM inventory_items WHERE name=?", "Секатор №3") == [(3,)]


def test_off_not_worked_then_all(app):
    _day_setup(app, placed=True)
    app.run("off_not_worked_then_all")
    assert [r for r in _today_hours(app) if r[1]] == _trio_hours(app, 8.0, 8.0)


def test_off_return_again(app):
    app.run("off_return_again")
    assert app.query("SELECT COUNT(*) FROM inventory_holdings") == [(0,)]


def test_off_new_task(app):
    app.run("off_new_task")
    task = app.query("SELECT id FROM tasks WHERE title=?", "Обрезка винограда")
    assert len(task) == 1, task
    users = app.query("SELECT user_id FROM task_assignments WHERE task_id=?", task[0][0])
    assert users == [(app.seed["worker"]["id"],)], users


def test_off_stale_manager(app):
    _day_setup(app, placed=True)
    app.run("off_stale_manager")


def test_off_stale_worker(app):
    app.run("off_stale_worker")


def test_off_keep_place(app):
    app.run("off_keep_place")


# ---------- Доска #50: отчёты, «кто что менял», мелочи экранов (tests/browser/reports50.js) ----------

def _entry(app, user, task, day, hours, rate, location=None):
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, location_id, work_date, hours, rate_snapshot, "
        "pay_type, entered_by) VALUES (?, ?, ?, ?, ?, ?, 'hourly', ?)",
        app.seed[user]["id"], app.seed[task], location, day, hours, rate, app.seed["manager"]["id"],
    )


def test_r50_reports(app):
    second = app.query("SELECT id FROM locations WHERE name='Поле 2'")[0][0]
    app.execute("INSERT INTO task_locations (task_id, location_id, send_to_reporter) VALUES (?, ?, 0)",
                app.seed["task_harvest"], second)
    _entry(app, "worker3", "task_harvest", app.seed["today"], 3, "11.00")
    app.run("r50_reports")


def test_r50_matrix_long(app):
    for back in range(1, 41):
        day = (date.fromisoformat(app.seed["today"]) - timedelta(days=back)).isoformat()
        _entry(app, "worker", "task_water", day, 1, "12.50")
    app.run("r50_matrix_long")
    rows = app.query("SELECT hours FROM work_entries WHERE user_id=? AND task_id=? AND work_date=?",
                     app.seed["worker"]["id"], app.seed["task_water"], app.seed["today"])
    assert [float(r[0]) for r in rows] == [0.0], rows


def test_r50_inventory_held_delete(app):
    app.run("r50_inventory_held_delete")
    assert app.query("SELECT COUNT(*) FROM inventory_items") == [(0,)]
    assert app.query("SELECT COUNT(*) FROM inventory_holdings") == [(0,)]


def test_r50_inventory_taken_elsewhere(app):
    app.run("r50_inventory_taken_elsewhere")
    assert app.query("SELECT stock FROM inventory_items") == [(1,)]


def test_r50_narrow(app):
    app.run("r50_narrow")


# ---------- Доска #52: «Работу закончили?» (сценарии в tests/browser/ask52.js) ----------

def _third_job(app, *, people=True):
    """Ещё одна работа — «Обрезка»; people — на ней сегодня второй работник."""
    s = app.seed
    app.execute(
        "INSERT INTO tasks (id, title, client_id, status, date_start, created_by, created_at)"
        " VALUES (60, 'Обрезка', (SELECT client_id FROM tasks WHERE id=?), 'active',"
        " NULL, ?, datetime('now'))", s["task_harvest"], s["manager"]["id"])
    s["task_third"] = 60
    if people:
        app.execute("INSERT INTO task_assignments (task_id, user_id) VALUES (60, ?)", s["worker"]["id"])


def _place_today(app, worker, task_id):
    s = app.seed
    app.execute(
        "INSERT INTO day_assignments (work_date, user_id, task_id, created_by) VALUES (?, ?, ?, ?)",
        s["today"], s[worker]["id"], task_id, s["manager"]["id"])


def _statuses(app):
    return dict(app.query("SELECT id, status FROM tasks"))


def _kept(app):
    return sorted(r[0] for r in app.query(
        "SELECT entity_id FROM audit_log WHERE entity='tasks' AND field='keep_open'"))


def test_a52_one_yes(app):
    _day_setup(app, placed=True)
    app.run("a52_one_yes")
    assert _statuses(app)[app.seed["task_harvest"]] == "done"
    assert len(app.query("SELECT 1 FROM work_entries WHERE work_date=?", app.seed["today"])) == 3


def _three_jobs(app):
    _day_setup(app)
    _third_job(app)
    s = app.seed
    _place_today(app, "worker", s["task_harvest"])
    _place_today(app, "worker2", s["task_water"])
    _place_today(app, "worker3", s["task_third"])


def test_a52_three(app):
    _three_jobs(app)
    app.run("a52_three")
    s = app.seed
    statuses = _statuses(app)
    assert [statuses[t] for t in (s["task_harvest"], s["task_water"], s["task_third"])] == [
        "active", "done", "active"]
    assert _kept(app) == sorted([s["task_harvest"], s["task_third"]])


def test_a52_leave(app):
    _three_jobs(app)
    app.run("a52_leave")
    assert set(_statuses(app).values()) == {"active"}
    assert _kept(app) == []  # закрыли без ответа


def test_a52_back_no(app):
    _day_setup(app, placed=True)
    app.run("a52_back_no")
    assert set(_statuses(app).values()) == {"active"}
    assert _kept(app) == [app.seed["task_harvest"]]


def test_a52_fix_yesterday(app):
    _day_setup(app, yesterday=True)
    app.run("a52_fix_yesterday")


@pytest.mark.parametrize("scenario", ["a52_one_by_one", "a52_offline"])
def test_a52_placed(app, scenario):
    _day_setup(app, placed=True)
    app.run(scenario)
    assert set(_statuses(app).values()) == {"active"}


def test_a52_slow_answer(app):
    _day_setup(app, placed=True)
    app.run("a52_slow_answer")


def test_a52_slow_entry(app):
    _day_setup(app)
    app.run("a52_slow_entry")
    assert set(_statuses(app).values()) == {"active"}


def test_a52_partial(app):
    _day_setup(app)
    s = app.seed
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
        " entered_by) VALUES (?, ?, ?, '20.00', '10.00', 'hourly', ?)",
        s["worker2"]["id"], s["task_water"], s["today"], s["manager"]["id"])
    app.run("a52_partial")


def test_a52_yes_fails(app):
    _day_setup(app, placed=True)
    app.run("a52_yes_fails")
    assert _statuses(app)[app.seed["task_harvest"]] == "done"


def test_a52_hours_entry(app):
    _day_setup(app)
    app.run("a52_hours_entry")
    assert _statuses(app)[app.seed["task_harvest"]] == "done"


def test_a52_cards(app):
    s = app.seed
    _day_setup(app)
    _third_job(app, people=False)
    app.execute(
        "UPDATE tasks SET date_start=date(?, '-10 day'), created_at=datetime('now', '-10 day')"
        " WHERE id IN (?, 60)", s["today"], s["task_water"])
    app.run("a52_cards")
    statuses = _statuses(app)
    assert (statuses[s["task_water"]], statuses[60]) == ("active", "done")
    assert _kept(app) == [s["task_water"]]


# ---------- Доска #57: назначить одним экраном, несколько полей (tests/browser/field57.js) ----------

def _placed_pairs(app):
    return sorted(app.query("SELECT user_id, task_id FROM day_assignments WHERE work_date=?",
                            app.seed["today"]))


def _hours_pairs(app):
    return {(u, t): float(h) for u, t, h in app.query(
        "SELECT user_id, task_id, hours FROM work_entries WHERE work_date=?", app.seed["today"])}


def test_f57_morning(app):
    _day_setup(app, yesterday=True)
    app.run("f57_morning")
    s = app.seed
    # Поле 1 — вчерашнее задание, для Поля 2 завелось одно новое с тем же названием
    new = app.query("SELECT id FROM tasks WHERE title='Сбор урожая — томаты' AND id<>?", s["task_harvest"])
    assert len(new) == 1, new
    ids = [s[k]["id"] for k in ("worker", "worker2", "worker3")]
    assert _placed_pairs(app) == sorted(
        [(u, s["task_harvest"]) for u in ids] + [(u, new[0][0]) for u in ids[:2]])


def _two_fields(app):
    _day_setup(app)
    s = app.seed
    for who, task in (("worker", "task_harvest"), ("worker", "task_water"), ("worker2", "task_harvest"),
                      ("worker2", "task_water"), ("worker3", "task_water")):
        _place_today(app, who, s[task])


def test_f57_window(app):
    _two_fields(app)
    app.run("f57_window")
    s = app.seed
    petr, oleg, ivan = (s[k]["id"] for k in ("worker", "worker2", "worker3"))
    a, b = s["task_harvest"], s["task_water"]
    assert _hours_pairs(app) == {(petr, a): 2, (petr, b): 3, (oleg, a): 5.5, (oleg, b): 3, (ivan, b): 8}


def _hours_sum(app):
    return {t: float(h) for t, h in app.query(
        "SELECT task_id, SUM(hours) FROM work_entries WHERE work_date=? GROUP BY task_id", app.seed["today"])}


def test_f57_window_edit(app):
    _two_fields(app)
    s = app.seed
    for who in ("worker", "worker2"):
        _entry(app, who, "task_harvest", s["today"], 20, "10.00")
        _entry(app, who, "task_water", s["today"], 4, "10.00")
    app.execute("UPDATE work_entries SET entered_by=?", s["manager"]["id"])
    app.execute("UPDATE day_assignments SET all_hours=(SELECT hours FROM work_entries w WHERE"
                " w.user_id=day_assignments.user_id AND w.task_id=day_assignments.task_id"
                " AND w.work_date=day_assignments.work_date)")
    app.run("f57_window_edit")
    assert _hours_sum(app) == {s["task_harvest"]: 36, s["task_water"]: 12}
    assert s["worker3"]["id"] not in [u for u, _ in _placed_pairs(app)]


def test_f57_window_zero(app):
    _two_fields(app)
    s = app.seed
    for who in ("worker", "worker2"):
        _entry(app, who, "task_harvest", s["today"], 8, "10.00")
        app.execute("UPDATE day_assignments SET all_hours=8 WHERE user_id=? AND task_id=?",
                    s[who]["id"], s["task_harvest"])
    app.run("f57_window_zero")
    assert _hours_sum(app) == {s["task_harvest"]: 16, s["task_water"]: 8}
    assert [u for u, t in _placed_pairs(app) if t == s["task_water"]] == [s["worker3"]["id"]]


def test_f57_window_mixed(app):
    _two_fields(app)
    app.run("f57_window_mixed")


def test_f57_window_offline(app):
    _two_fields(app)
    app.run("f57_window_offline")
    s = app.seed
    a, b = s["task_harvest"], s["task_water"]
    assert _hours_pairs(app) == {
        (s["worker"]["id"], a): 4, (s["worker"]["id"], b): 4, (s["worker2"]["id"], a): 4,
        (s["worker2"]["id"], b): 4, (s["worker3"]["id"], b): 8}


def test_f57_new_field(app):
    _day_setup(app, yesterday=True)
    app.run("f57_new_field")
    rows = app.query("SELECT c.name, c.notes, l.name, l.note, l.lat IS NOT NULL FROM locations l"
                     " JOIN clients c ON c.id = l.client_id WHERE c.name <> 'Ферма Солнечная'")
    assert rows == [("Хосе Мартинес", "платит в пятницу", "Участок за мостом", "ворота справа", 1)], rows
    assert app.query("SELECT COUNT(*) FROM locations") == [(3,)]
    assert len(_placed_pairs(app)) == 2


def test_f75_clients_all(app):
    _day_setup(app, yesterday=True)
    for n in range(1, 14):
        app.execute("INSERT INTO clients (name, is_active) VALUES (?, 1)", f"Заказчик {n:02d}")
    app.run("f75_clients_all")


def test_f57_field_retry(app):
    _day_setup(app, yesterday=True)
    app.run("f57_field_retry")
    assert app.query("SELECT COUNT(*) FROM locations WHERE name='Нижний сад'") == [(1,)]
    assert app.query("SELECT COUNT(*) FROM clients WHERE name='Клиент Б'") == [(1,)]
    assert app.query("SELECT COUNT(DISTINCT task_id), COUNT(*) FROM day_assignments WHERE work_date=?",
                     app.seed["today"]) == [(1, 3)]


def test_f57_after_day_off(app):
    _day_setup(app, yesterday=True)
    app.execute("UPDATE work_entries SET work_date=date(?, '-2 day')", app.seed["today"])
    app.run("f57_after_day_off")
    assert len(_placed_pairs(app)) == 3


def test_f57_task_people(app):
    _day_setup(app, yesterday=True)
    app.run("f57_task_people")
    assert _placed_pairs(app) == []


def test_f57_worker(app):
    _two_fields(app)
    app.execute("UPDATE locations SET lat=39.16, lon=-0.38")
    app.run("f57_worker")


# ---------- Доска #61: забытые часы (tests/browser/forgot61.js) ----------

def _forgotten(app, days, who, task):
    """who назначен на работу days дней назад, часов нет."""
    s = app.seed
    app.execute(
        "INSERT INTO day_assignments (work_date, user_id, task_id, created_by)"
        " VALUES (date(?, ?), ?, ?, ?)",
        s["today"], f"-{days} day", s[who]["id"], s[task], s["manager"]["id"])


def _forgotten_days(app):
    """Пять забытых дней, последний — позавчера: на нём два поля."""
    s = app.seed
    _day_setup(app)
    app.execute("UPDATE tasks SET date_start=date(?, '-30 day')", s["today"])
    for days in (2, 3, 4, 5, 10):
        _forgotten(app, days, "worker", "task_harvest")
    _forgotten(app, 2, "worker2", "task_harvest")
    _forgotten(app, 2, "worker3", "task_water")
    today = date.fromisoformat(s["today"])
    s["late"] = [(today - timedelta(days=n)).isoformat() for n in (2, 3, 4, 5, 10)]


def test_f61_late(app):
    _forgotten_days(app)
    app.run("f61_late")
    s = app.seed
    rows = app.query("SELECT work_date, user_id, task_id, hours FROM work_entries ORDER BY 1, 2")
    assert [(d, u, t, float(h)) for d, u, t, h in rows] == [
        (s["late"][1], s["worker"]["id"], s["task_harvest"], 8.0),
        (s["late"][0], s["worker"]["id"], s["task_harvest"], 8.0),
        (s["late"][0], s["worker3"]["id"], s["task_water"], 8.0)], rows


def test_f61_late_offline(app):
    _placed_yesterday(app)
    s = app.seed
    s["yesterday"] = (date.fromisoformat(s["today"]) - timedelta(days=1)).isoformat()
    app.run("f61_late_offline")
    assert app.query("SELECT COUNT(*) FROM work_entries WHERE work_date=?", s["yesterday"]) == [(3,)]


@pytest.mark.parametrize("scenario", ["f61_ask", "f61_ask_task"])
def test_f61_ask(app, scenario):
    _day_setup(app, placed=True)
    app.run(scenario)
    assert set(_statuses(app).values()) == {"active"}


def test_f61_ask_older(app):
    s = app.seed
    _day_setup(app)
    for who in ("worker", "worker2"):
        _place_today(app, who, s["task_harvest"])
    app.execute("UPDATE tasks SET date_start=date(?, '-30 day')", s["today"])
    _forgotten(app, 4, "worker3", "task_harvest")
    ivan = s["worker3"]["id"]
    app.execute("UPDATE users SET is_active=0, hourly_rate=0 WHERE id=?", ivan)
    app.execute("INSERT INTO audit_log (actor_id, entity, entity_id, field, old_value, new_value, created_at)"
                " VALUES (?, 'users', ?, 'is_active', 'True', 'False', datetime('now', '-2 day'))",
                s["manager"]["id"], ivan)
    app.run("f61_ask_older")
    assert app.query("SELECT COUNT(*) FROM work_entries WHERE user_id=?", ivan) == [(1,)]


def test_f61_ask_fields(app):
    _two_fields(app)
    app.run("f61_ask_fields")


def test_f61_langs(app):
    _forgotten_days(app)
    app.run("f61_langs")


# ---------- Доска #62: «всем выплачено» вверху «Денег» и «Отмена» в окнах ----------

def _person(app, name):
    app.execute("INSERT INTO users (name, hourly_rate, is_manager, is_active, lang, created_at)"
                " VALUES (?, '10.00', 0, 1, 'ru', datetime('now'))", name)


def test_m62_top(app):
    # больше SEARCH_MIN человек: над списком появляется поиск
    for i in range(4):
        _person(app, f"Семён {i}")
    app.run("m62_top")
    rows = app.query("SELECT user_id, net FROM payouts ORDER BY user_id")
    assert [(r[0], float(r[1])) for r in rows] == [
        (app.seed["worker"]["id"], 30.0), (app.seed["worker2"]["id"], 60.0)], rows


def test_m62_mark(app):
    s = app.seed
    ivan = s["worker3"]["id"]
    for who, days, rate in (("worker3", 0, "0.00"), ("worker2", 14, "10.00")):
        app.execute(
            "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
            " entered_by) VALUES (?, ?, date(?, ?), '2.00', ?, 'hourly', ?)",
            s[who]["id"], s["task_harvest"], s["today"], f"-{days} day", rate, s["manager"]["id"])
    _place_today(app, "worker3", s["task_water"])
    app.run("m62_mark")
    assert app.query("SELECT COUNT(*) FROM payouts WHERE user_id=?", ivan) == [(0,)]


def test_m62_not_given(app):
    s = app.seed
    _old_week_hours(app)
    app.execute(
        "INSERT INTO payouts (user_id, period_start, period_end, gross, advances_total, net, status)"
        " VALUES (?, date(?, '-30 day'), date(?, '-7 day'), '20.00', '0', '20.00', 'accrued')",
        s["worker2"]["id"], s["today"], s["today"])
    app.run("m62_not_given")


def test_m62_old_calc_not_given(app):
    """За прошлую неделю 40,00 €: половина отдана, половина посчитана и не отмечена отданной."""
    s = app.seed
    day = date.fromisoformat(s["today"]) - timedelta(days=7)
    app.execute(
        "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
        " entered_by) VALUES (?, ?, ?, '4.00', '10.00', 'hourly', ?)",
        s["worker2"]["id"], s["task_harvest"], day.isoformat(), s["manager"]["id"])
    for status, paid_at, for_week in (
            ("accrued", None, None),
            ("paid", f"{s['today']} 12:00:00", (day - timedelta(days=day.weekday())).isoformat())):
        app.execute(
            "INSERT INTO payouts (user_id, period_start, period_end, gross, advances_total, net, status,"
            " paid_at, for_week) VALUES (?, date(?, '-30 day'), ?, '20.00', '0', '20.00', ?, ?, ?)",
            s["worker2"]["id"], day.isoformat(), day.isoformat(), status, paid_at, for_week)
    app.run("m62_old_calc_not_given")


def test_m62_sheets_money(app):
    app.run("m62_sheets_money")
    assert app.query("SELECT COUNT(*) FROM payouts") == [(0,)]


def test_m62_sheets_day(app):
    _two_fields(app)
    _person(app, "Семён")
    app.run("m62_sheets_day")


# ---------- Доска #64: поля в карточке заказчика (tests/browser/fields64.js) ----------

def _two_on_field1(app):
    for who in ("worker", "worker2"):
        app.execute("INSERT INTO day_assignments (work_date, user_id, task_id, created_by) "
                    "VALUES (?, ?, ?, ?)", app.seed["today"], app.seed[who]["id"],
                    app.seed["task_harvest"], app.seed["manager"]["id"])


def test_f64_rename(app):
    _two_on_field1(app)
    app.run("f64_rename")
    assert app.query("SELECT l.name FROM locations l JOIN task_locations tl ON tl.location_id=l.id "
                     "WHERE tl.task_id=?", app.seed["task_harvest"]) == [("Поле за мостом",)]


def test_f64_delete(app):
    _two_on_field1(app)
    app.run("f64_delete")
    assert app.query("SELECT name FROM locations") == [("Поле 2",)]
    assert app.query("SELECT COUNT(*) FROM task_locations WHERE task_id=?",
                     app.seed["task_harvest"]) == [(0,)]


def test_f64_add(app):
    client_id = app.query("SELECT id FROM clients")[0][0]
    for n in range(3, 9):
        app.execute("INSERT INTO locations (client_id, name) VALUES (?, ?)", client_id, f"Участок {n}")
    app.run("f64_add")
    assert app.query("SELECT note FROM locations WHERE name='Новая низина'") == [("Въезд у колодца",)]


def test_f64_voice(app):
    app.run("f64_voice")
    # записано один раз: запись взамен без «Сохранить» прежнюю не заменила
    assert app.query("SELECT COUNT(*) FROM audit_log WHERE field='voice'") == [(1,)]


def test_f64_new_client(app):
    app.run("f64_new_client")
    assert app.query("SELECT c.name FROM locations l JOIN clients c ON c.id=l.client_id "
                     "WHERE l.name='Kakis, campo 7'") == [("Rosa Martínez",)]


# ---------- Доска #65: «Завершённые» и удаление ошибочной работы (tests/browser/jobs65.js) ----------

def test_j65_finished(app):
    s = app.seed
    client_id = app.query("SELECT id FROM clients")[0][0]
    today = date.fromisoformat(s["today"])
    for n in range(1, 36):
        day = (today - timedelta(days=n)).isoformat()
        app.execute("INSERT INTO locations (client_id, name) VALUES (?, ?)", client_id, f"Участок {n}")
        app.execute("INSERT INTO tasks (title, client_id, status, created_by, date_start) "
                    "VALUES ('Сбор винограда', ?, 'done', ?, ?)", client_id, s["manager"]["id"], day)
        app.execute("INSERT INTO task_locations (task_id, location_id, send_to_reporter) VALUES ("
                    "(SELECT MAX(id) FROM tasks), (SELECT MAX(id) FROM locations), 1)")
        if n == 2:
            task_id = app.query("SELECT MAX(id) FROM tasks")[0][0]
            app.execute("INSERT INTO task_assignments (task_id, user_id) VALUES (?, ?)",
                        task_id, s["worker"]["id"])
            for worked in (day, (today - timedelta(days=3)).isoformat()):
                app.execute(
                    "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot,"
                    " pay_type, entered_by) VALUES (?, ?, ?, '8', '12.50', 'hourly', ?)",
                    s["worker"]["id"], task_id, worked, s["manager"]["id"])
    app.run("j65_finished")


def test_j75_hours_from_job_placed(app):
    _day_setup(app, placed=True)
    app.run("j75_hours_placed")
    assert [h for _, h in _today_hours(app)] == [8.0, 8.0, 8.0]


def test_j75_hours_from_job_nobody_placed(app):
    _day_setup(app)
    app.run("j75_hours_nobody")


def test_j65_delete(app):
    _two_on_field1(app)
    app.run("j65_delete")
    task = app.seed["task_harvest"]
    assert app.query("SELECT status, deleted_at IS NOT NULL FROM tasks WHERE id=?",
                     task) == [("cancelled", 1)]
    assert app.query("SELECT COUNT(*) FROM day_assignments WHERE task_id=?", task) == [(0,)]


@pytest.mark.parametrize("scenario", ["j65_unsent", "j65_gone", "j65_sheet"])
def test_j65_refusals(app, scenario):
    app.run(scenario)
    deleted = app.query("SELECT deleted_at IS NOT NULL FROM tasks WHERE id=?",
                        app.seed["task_harvest"])
    assert deleted == [(int(scenario != "j65_unsent"),)]


# ---------- Доска #66: у каждой неотданной недели своя кнопка (tests/browser/weeks66.js) ----------

@pytest.mark.parametrize("scenario", ["m66_window", "m66_card"])
def test_pay_every_unpaid_week(app, scenario):
    s = app.seed
    for days, hours in ((14, "3.00"), (7, "2.00")):
        app.execute(
            "INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
            " entered_by) VALUES (?, ?, date(?, ?), ?, '10.00', 'hourly', ?)",
            s["worker2"]["id"], s["task_harvest"], s["today"], f"-{days} day", hours,
            s["manager"]["id"])
    app.run(scenario)
    paid = app.query("SELECT net, status FROM payouts ORDER BY id")
    expected = {"m66_window": [10, 20, 60, 20], "m66_card": [20, 30]}[scenario]
    assert [(float(n), st) for n, st in paid] == [(float(n), "paid") for n in expected], paid


# ---------- Доска #73: темы (tests/browser/topics73.js) ----------

def test_t73_card(app):
    # у Петра есть и прошлая неделя: в карточке есть на что переключить календарь
    s = app.seed
    day = (date.fromisoformat(s["today"]) - timedelta(days=7)).isoformat()
    app.execute("INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
                " entered_by) VALUES (?, ?, ?, '2.00', '12.50', 'hourly', ?)",
                s["worker"]["id"], s["task_water"], day, s["manager"]["id"])
    app.run("t73_card")


def test_t73_summaries(app):
    s = app.seed
    today = date.fromisoformat(s["today"])

    def entry(who, task, days_ago, hours):
        app.execute("INSERT INTO work_entries (user_id, task_id, work_date, hours, rate_snapshot, pay_type,"
                    " entered_by) VALUES (?, ?, ?, ?, '10.00', 'hourly', ?)", s[who]["id"], task,
                    (today - timedelta(days=days_ago)).isoformat(), hours, s["manager"]["id"])

    # у Петра шесть записей, сервер присылает пять: самый старый из этих дней неполный
    entry("worker", s["task_harvest"], 0, "2.00")
    for days_ago, hours in ((1, "3.00"), (2, "1.00"), (3, "1.00"), (4, "1.00")):
        entry("worker", s["task_water"], days_ago, hours)
    # у Ивана все пять записей за один день
    tasks = [s["task_harvest"], s["task_water"]]
    for title in ("Обрезка", "Прополка", "Покос"):
        app.execute("INSERT INTO tasks (title, client_id, status, created_by, created_at)"
                    " SELECT ?, client_id, 'active', created_by, CURRENT_TIMESTAMP FROM tasks WHERE id=?",
                    title, s["task_water"])
        tasks.append(app.query("SELECT max(id) FROM tasks")[0][0])
    for task in tasks:
        entry("worker3", task, 1, "1.00")
    # Олега вчера назначали, а часов нет
    app.execute("INSERT INTO day_assignments (work_date, user_id, task_id, created_by) VALUES (?, ?, ?, ?)",
                (today - timedelta(days=1)).isoformat(), s["worker2"]["id"], s["task_harvest"],
                s["manager"]["id"])
    app.run("t73_summaries")


@pytest.mark.parametrize("scenario", ["t73_from_money", "t73_gone", "t73_job", "t73_hidden_error"])
def test_t73(app, scenario):
    app.run(scenario)


def test_t73_sheets(app):
    app.run("t73_sheets")
    assert app.query("SELECT name, notes FROM clients") == [("Ферма Новая", "Хозяин: Хосе")]


# ---------- Доска #76: зелёные только главная кнопка, вкладка и выбранное (tests/browser/look76.js) ----------

@pytest.mark.parametrize("scenario", ["look76_light", "look76_dark", "look76_hint"])
def test_look76(app, scenario):
    app.run(scenario)


# ---------- Доска #79: отчёт заказчику на испанском (сценарии в tests/browser/report79.js) ----------

@pytest.mark.parametrize("scenario", ["r79_card", "r79_offline", "r79_reports"])
def test_r79(app, scenario):
    app.run(scenario)


@pytest.mark.parametrize("lang", ["ru", "uk", "es"])
def test_r79_narrow(app, lang):
    app.execute("UPDATE users SET lang=? WHERE id=?", lang, app.seed["manager"]["id"])
    app.seed["lang"] = lang
    app.run("r79_narrow")


# ---------- Доска #78: руководитель говорит, приложение заполняет (tests/browser/cmd78.js) ----------

def _new_advances(app):
    return app.query("SELECT user_id, CAST(amount AS REAL) FROM advances"
                     " WHERE comment IS NOT 'seed' ORDER BY id")


def test_cmd78_absent(app):
    app.run("cmd78_absent")


def test_cmd78_everywhere(app):
    app.run("cmd78_everywhere")


def test_cmd78_hours_screen(app):
    app.run("cmd78_hours_screen")


def test_cmd78_team(app):
    app.run("cmd78_team")


def test_cmd78_over(app):
    app.run("cmd78_over")


def test_cmd78_loading(app):
    app.run("cmd78_loading")


def test_cmd78_advance(app):
    app.run("cmd78_advance")
    assert _new_advances(app) == [(app.seed["worker"]["id"], 50.0)]


def test_cmd78_hours(app):
    before = app.query("SELECT COUNT(*) FROM work_entries")
    app.run("cmd78_hours")
    assert app.query("SELECT COUNT(*) FROM work_entries") == before


def test_cmd78_chain(app):
    app.run("cmd78_chain")
    assert app.query("SELECT l.name, l.note, c.name FROM locations l JOIN clients c ON c.id = l.client_id"
                     " WHERE l.name = 'Монте Альто'") == [
        ("Монте Альто", "за мостом направо", "Хавьер Мора")]
    assert app.query("SELECT d.user_id, t.title FROM day_assignments d JOIN tasks t ON t.id = d.task_id"
                     " WHERE t.title = 'Обрезка'") == [(app.seed["worker"]["id"], "Обрезка")]
    assert _new_advances(app) == []


def test_cmd78_lost(app):
    app.run("cmd78_lost")
    assert _new_advances(app) == [(app.seed[who]["id"], n) for who, n in (
        ("worker", 10.0), ("worker2", 20.0), ("worker3", 30.0))]


def test_cmd78_partly(app):
    app.run("cmd78_partly")
    assert _new_advances(app) == [(app.seed["worker"]["id"], 10.0)]


def test_cmd78_offline(app):
    app.run("cmd78_offline")
    assert _new_advances(app) == []


@pytest.mark.parametrize("lang", ["ru", "uk", "es"])
def test_cmd78_look(app, lang):
    app.execute("UPDATE users SET lang = ? WHERE id = ?", lang, app.seed["manager"]["id"])
    app.run("cmd78_look")


# ---------- Доска #81: вопросы и любые действия голосом (tests/browser/ask81.js) ----------

def test_ask81_answer(app):
    app.run("ask81_answer")


def test_ask81_screens(app):
    app.run("ask81_screens")


def test_ask81_who(app):
    app.run("ask81_who")


def test_ask81_delete(app):
    app.run("ask81_delete")
    assert app.query("SELECT name FROM inventory_items") == []


def test_ask81_invite(app):
    app.run("ask81_invite")
    assert len(app.query("SELECT id FROM users WHERE name = 'Карим Хаддад'")) == 1


@pytest.mark.parametrize("lang", ["ru", "uk", "es"])
def test_ask81_look(app, lang):
    app.execute("UPDATE users SET lang = ? WHERE id = ?", lang, app.seed["manager"]["id"])
    app.run("ask81_look")


# ---------- Доска #82: объявления и «как проехать» на языке человека (tests/browser/announce82.js) ----------

_NOTE = "Въезд со стороны канала, после белого дома налево."
_ANNOUNCE = "Завтра в 7 у канала, возьмите перчатки."


def _translated(app, text, **langs):
    """Переводы — сразу в кэш: модель в этих проверках не спрашивается."""
    digest = hashlib.sha256(text.encode()).hexdigest()
    for lang, done in langs.items():
        app.execute("INSERT INTO translations (digest, lang, text) VALUES (?, ?, ?)", digest, lang, done)


def _crew82(app):
    for tg_id, name, lang in ((555000555, "Juan García", "es"), (555000666, "Тарас Коваленко", "uk"),
                              (None, "Fatima Zahra", "es")):
        app.execute("INSERT INTO users (tg_id, name, lang, hourly_rate, is_manager, is_active) "
                    "VALUES (?, ?, ?, 10, 0, 1)", tg_id, name, lang)
    _translated(app, _ANNOUNCE, ru=_ANNOUNCE, uk="Завтра о 7 біля каналу, візьміть рукавички.",
                es="Mañana a las 7 junto al canal. Traed guantes.")
    _send_worker_to_harvest(app)


def test_announce82_send(app):
    _crew82(app)
    app.run("announce82_send")
    [(recipients, text)] = app.query("SELECT recipients, text FROM sent_originals")
    assert text == _ANNOUNCE and len(recipients.split(",")) == 5


def test_announce82_again(app):
    _crew82(app)
    app.run("announce82_again")
    # Первая ушла без ответа, вторую человек подтвердил: обе отправлены.
    assert app.query("SELECT COUNT(*) FROM sent_originals") == [(2,)]


def test_announce82_voice(app):
    _crew82(app)
    app.run("announce82_voice")
    assert app.query("SELECT COUNT(*) FROM sent_originals") == [(0,)]


def test_announce82_worker(app):
    _send_worker_to_harvest(app)
    app.execute("UPDATE users SET lang = 'es' WHERE id = ?", app.seed["worker"]["id"])
    app.execute("UPDATE locations SET note = ? WHERE name = 'Поле 1 (север)'", _NOTE)
    _translated(app, _NOTE, es="La entrada está junto al canal, después de la casa blanca a la izquierda.")
    app.run("announce82_worker")
