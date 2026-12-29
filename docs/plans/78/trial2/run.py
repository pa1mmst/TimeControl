"""#78, вторая проба: текст фразы → настоящие списки и разбор приложения → что записалось бы.

Haiku зовётся через вход Claude Code (без ключа API). База — временная, данные выдуманные.
    python docs/plans/78/trial2/run.py hear <clean|noisy> <папка>   # <папка>/audio → <папка>/clean.json
    python docs/plans/78/trial2/run.py <что> [папка с расшифровками]
    ... <что> <папка> again   # пересчитать прежние ответы модели
<что>: truth — точный текст; clean или noisy — расшифровка из <папка>/<что>.json {id: текст}.
"""
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
import time
import wave
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
sys.path[:0] = [str(ROOT), str(Path(__file__).parent)]
WORK = Path(tempfile.mkdtemp())
os.environ["DATABASE_URL"] = f"sqlite:///{(WORK / 'trial.db').as_posix()}"

from corpus import ASK, CASES

import app.tz

if os.environ.get("TRIAL_DAY"):  # день, когда получены сохранённые ответы: для again
    app.tz.today_local = lambda: date.fromisoformat(os.environ["TRIAL_DAY"])

import app.models  # noqa: F401
from app.db import Base, SessionLocal, engine
from app.models import (
    Advance,
    Client,
    DayAssignment,
    InventoryHolding,
    InventoryItem,
    Lang,
    Location,
    Task,
    TaskStatus,
    User,
    WorkEntry,
)
from app.services import speech
from app.services.command import draft, names, plan, prompt
from app.tz import today_local

TODAY = today_local()
DAYS = {TODAY.isoformat(): "T", (TODAY - timedelta(days=1)).isoformat(): "Y",
        (TODAY + timedelta(days=1)).isoformat(): "M"}
PEOPLE = ["Ahmed Benali", "Juan García", "Тарас Шевчук", "Олена Коваленко", "Mohamed El Idrissi",
          "Youssef Amrani", "José Martínez", "José Luis Fernández", "Андрій Мельник",
          "Сергій Мельник", "Fatima Zahra", "Микола Бондаренко", "Antonio López", "Rachid Ouali",
          "Ігор Ткаченко"]


def seed(db):
    boss = User(name="Босс", is_manager=True)
    people = {n: User(name=n, hourly_rate=Decimal(10)) for n in PEOPLE}
    pedro, lucia, coop = (Client(name=n) for n in ("Pedro Ruiz", "Lucía Vega", "Cooperativa Sol"))
    db.add_all([boss, *people.values(), pedro, lucia, coop])
    db.flush()
    jobs = {}
    for title, field, owner, crew in (
            ("Мандарины", "Huerta Norte", pedro, PEOPLE[:5]),
            ("Апельсины", "La Loma", pedro, PEOPLE[5:8]),
            ("Обрезка оливок", "El Pinar", lucia, PEOPLE[8:11]),
            ("Полив", "Las Palmas", lucia, PEOPLE[11:13]),
            ("Прополка", "Поле 3", coop, PEOPLE[13:14])):
        loc = Location(name=field, client_id=owner.id)
        t = jobs[title] = Task(title=title, client_id=owner.id, created_by=boss.id, locations=[loc],
                               status=TaskStatus.active, date_start=TODAY - timedelta(days=9))
        db.add_all([loc, t])
        db.flush()
        db.add_all(DayAssignment(work_date=TODAY, user_id=people[n].id, task_id=t.id,
                                 created_by=boss.id) for n in crew)
    yesterday = TODAY - timedelta(days=1)
    for n, title, h in (("Ahmed Benali", "Мандарины", 8), ("Youssef Amrani", "Апельсины", 8),
                        ("Fatima Zahra", "Обрезка оливок", 6)):
        db.add(WorkEntry(user_id=people[n].id, task_id=jobs[title].id, work_date=yesterday, hours=h,
                         rate_snapshot=10, entered_by=boss.id))
    db.add(Advance(user_id=people["Тарас Шевчук"].id, amount=40, date=yesterday, created_by=boss.id))
    items = {n: InventoryItem(name=n, stock=q) for n, q in {
        "Секаторы": 20, "Перчатки": 50, "Вёдра": 12, "Лестницы": 4, "Ящики": 200,
        "Опрыскиватель": 2}.items()}
    db.add_all(items.values())
    db.flush()
    db.add_all([InventoryHolding(item_id=items["Лестницы"].id, user_id=people["Antonio López"].id, qty=1),
                InventoryHolding(item_id=items["Вёдра"].id, user_id=people["Rachid Ouali"].id, qty=2)])
    db.commit()
    return boss.id


def ask_model(system, text):
    (WORK / "empty").mkdir(exist_ok=True)
    env = dict(os.environ, CLAUDE_CODE_DISABLE_CLAUDE_MDS="1")
    args = ["claude", "-p", "--model", "claude-haiku-5-5", "--effort", "low",
            "--system-prompt-file", str(system), "--tools", "", "--strict-mcp-config",
            "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands",
            "--output-format", "json"]
    for _ in range(3):
        r = subprocess.run(args, input=prompt.phrase(text), capture_output=True, encoding="utf-8",
                           cwd=WORK / "empty", env=env, timeout=120, check=False)
        try:
            out = json.loads(r.stdout)
            if not out.get("is_error"):
                return out
        except json.JSONDecodeError:
            pass
        time.sleep(3)
    raise RuntimeError(r.stdout[:300] + r.stderr[:300])


def effects(db, got):
    """Запросы шагов → строки, как в corpus."""
    made, out = {}, []

    def name(model, ref):
        return made.get(ref) or db.get(model, ref).name

    def num(x):
        return f"{Decimal(x).normalize():f}"

    for s in got["steps"]:
        for c in s["calls"]:
            b, path = c["body"] or {}, c["path"]
            day = DAYS.get(b.get("work_date") or b.get("date"), b.get("work_date") or b.get("date"))
            ref = c.get("save", {}).get("as")
            ids = re.findall(r"/(\d+|\$c\d+)", path)
            ids = [int(x) if x.isdigit() else x for x in ids]
            kind = re.sub(r"/(\d+|\$c\d+)", "/*", path)
            title = lambda t: made.get(t) or db.get(Task, t).title
            if kind == "/api/day/hours":
                out += [f"hours {name(User, int(u))} {title(b['task_id'])} {num(b['hours'])} {day}"
                        for u in b["seen"]]
            elif kind == "/api/day/person-hours":
                out.append(f"hours {name(User, b['user_id'])} {title(b['task_id'])} {num(b['hours'])} {day}")
            elif kind == "/api/day/assign":
                t = db.get(Task, b["task_id"])
                out += [f"assign {name(User, u)} {t.title} @ {t.locations[0].name} {day}"
                        for u in b["user_ids"]]
            elif kind == "/api/day/job":
                made[ref] = b["title"]
                where = name(Location, b["location_id"]) if b["location_id"] else "-"
                out += [f"assign {name(User, u)} {b['title']} @ {where} {day}" for u in b["user_ids"]]
            elif kind == "/api/payroll/advances":
                out.append(f"advance {name(User, b['user_id'])} {num(b['amount'])} {day}")
            elif kind == "/api/payroll/pay":
                out += [f"pay {name(User, int(u))} {num(a)}" for u, a in b["amounts"].items()]
            elif kind.endswith("/cancel"):
                a = db.get(Advance, ids[0])
                out.append(f"cancel {name(User, a.user_id)} {num(a.amount)}")
            elif kind == "/api/payroll/week-start":
                out.append(f"week {b['week_start']}")
            elif kind == "/api/users":
                made[ref] = b["name"]
                out.append(f"person {b['name']} {b['phone'] or '-'} {num(b['hourly_rate'])}")
            elif kind == "/api/users/*":
                who = name(User, ids[0])
                if c["method"] == "DELETE":
                    out.append(f"off {who}")
                if "hourly_rate" in b:
                    out.append(f"rate {who} {num(b['hourly_rate'])} {DAYS.get(b.get('rate_from'), '-')}")
                if "phone" in b:
                    out.append(f"phone {who} {b['phone']}")
                if "is_manager" in b:
                    out.append(f"manager {who}")
            elif kind == "/api/clients":
                made[ref] = b["name"]
                out.append(f"client {b['name']}")
            elif kind == "/api/clients/*/locations":
                made[ref] = b["name"]
                out.append(f"field {name(Client, ids[0])} / {b['name']} / {b['note']}")
            elif kind == "/api/clients/*/locations/*" and "note" in b:
                out.append(f"way {name(Location, ids[1])} / {b['note']}")
            elif kind == "/api/tasks/*" and b.get("status") == "done":
                out.append(f"done {title(ids[0])}")
            elif kind == "/api/inventory":
                out.append(f"item {b['name']} {b['qty']}")
            elif kind == "/api/inventory/*/restock":
                out.append(f"restock {name(InventoryItem, ids[0])} {b['qty']}")
            elif kind == "/api/inventory/*/write-off":
                who = name(User, b["from_user_id"]) if b["from_user_id"] else "-"
                out.append(f"writeoff {name(InventoryItem, ids[0])} {b['qty']} {who}")
            else:
                out.append(f"other {c['method']} {path} {json.dumps(b, ensure_ascii=False)}")
    return out


FREE = ("person", "client", "field", "way", "item", "assign")  # здесь есть новый свободный текст


def same(want, got):
    """exact | typo — новое имя или пометка записаны похоже, но не буква в букву | no."""
    want, got = ([x.casefold().rstrip(".") for x in xs] for xs in (want, got))
    if sorted(want) == sorted(got):
        return "exact"
    if len(want) != len(got):
        return "no"
    for a, b in zip(sorted(want), sorted(got), strict=True):
        x, y = a.split(), b.split()
        numbers = [w for w in x if re.fullmatch(r"[+\d.]+|[tym-]", w)], \
            [w for w in y if re.fullmatch(r"[+\d.]+|[tym-]", w)]
        if a == b:
            continue
        if x[0] != y[0] or x[0] not in FREE or numbers[0] != numbers[1]:
            return "no"
        if x[0] == "assign":  # человек и поле совпали буква в букву, работа названа похоже
            (a, field), (b, other) = a.split(" @ "), b.split(" @ ")
            if field != other or a.split()[:3] != b.split()[:3]:
                return "no"
            a, b = (" ".join(v.split()[2:]) for v in (a, b))
        heard = names.words(b)
        known = names.words(a)[1:]
        near = [w for w in known if any(names._alike(w, h) for h in heard)]
        # «Сбор хурмы» и «Хурма» — одна работа; имя и пометка должны совпасть почти целиком
        if not any(len(w) > 4 for w in near) if x[0] == "assign" else len(near) < 0.6 * len(known):
            return "no"
    return "typo"


def hear(cond, folder):
    """Звук → текст той же программой, что и на сервере, с настоящей подсказкой имён."""
    Base.metadata.create_all(engine)
    db = SessionLocal()
    seed(db)
    known = prompt.hints(db, TODAY).encode()

    def one(case):
        cid, lang = case[:2]
        with wave.open(str(Path(folder) / "audio" / f"{cid}.{cond}.wav")) as w:
            pcm = w.readframes(w.getnframes())
        r = subprocess.run(
            ["wsl", "-e", "sh", "-c", 'cd ~/timecontrol-voice && exec ./asr "$0" "$1" "$2"',
             speech.MODELS[lang], speech.VAD, lang],
            input=struct.pack("<I", len(known)) + known + pcm, capture_output=True, check=True)
        pieces = [json.loads(line) for line in r.stdout.decode().splitlines() if line.strip()]
        return cid, " ".join(w["text"].strip() for piece in pieces for w in piece).strip()

    with ThreadPoolExecutor(4) as pool:
        heard = dict(pool.map(one, CASES))
    (Path(folder) / f"{cond}.json").write_text(
        json.dumps(heard, ensure_ascii=False, indent=1), encoding="utf-8")


def main(what, folder=None, again=None):
    Base.metadata.create_all(engine)
    db = SessionLocal()
    boss = seed(db)
    text = {c[0]: c[2] for c in CASES} if what == "truth" else json.loads(
        (Path(folder) / f"{what}.json").read_text(encoding="utf-8"))
    system = WORK / "system.txt"
    system.write_text(prompt.system(db, TODAY, 0), encoding="utf-8")
    out = Path(folder or WORK) / f"result.{what}.json"
    if again:  # разобрать прежние ответы модели новым кодом, не спрашивая её снова
        answers = {r["id"]: {"result": r["raw"], "duration_api_ms": r["ms"], "usage": r["usage"]}
                   for r in json.loads(out.read_text(encoding="utf-8"))}
    else:
        with ThreadPoolExecutor(6) as pool:
            answers = dict(zip(text, pool.map(lambda t: ask_model(system, t), text.values()),
                               strict=True))
    rows = []
    for cid, lang, _, want in CASES:
        actor = db.get(User, boss)
        actor.lang = Lang(lang)
        a = answers[cid]
        d = draft.read(a["result"])
        got = {"status": "unclear", "steps": [], "questions": []} if d is None else plan.Planner(
            db, actor, d, text=text[cid], key="0" * 16, answers={}).run()
        eff = effects(db, got) if got["status"] == "check" else []
        if want == ASK:
            verdict = "wrong" if eff else "ok"
        elif not eff:
            verdict = "asked"
        else:
            verdict = {"exact": "ok", "typo": "typo", "no": "wrong"}[same(want, eff)]
        rows.append({"id": cid, "lang": lang, "verdict": verdict, "text": text[cid], "want": want,
                     "got": eff, "status": got["status"], "bad_json": d is None,
                     "ask": [q["text"] for q in got["questions"]] or [
                         s["stop"] or [r["note"] for r in s["rows"]] for s in got["steps"] if not eff],
                     "raw": a["result"], "ms": a["duration_api_ms"], "usage": a["usage"]})
    db.rollback()
    out.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    count = lambda v, lang=None: sum(
        r["verdict"] == v and lang in (None, r["lang"]) for r in rows)
    for lang in (None, "ru", "uk", "es"):
        print(what, lang or "all", {v: count(v, lang) for v in ("ok", "typo", "asked", "wrong")})
    for r in rows:
        if r["verdict"] != "ok":
            print(r["id"], r["verdict"].upper(), "|", r["text"], "| want", r["want"], "| got", r["got"],
                  "|", r["status"], r["ask"], "BAD" if r["bad_json"] else "", r["raw"][:300])
    ms = sorted(r["ms"] for r in rows)
    print("ms median", ms[len(ms) // 2], "p90", ms[len(ms) * 9 // 10], "| out tokens",
          sum(r["usage"]["output_tokens"] for r in rows) / len(rows))


if __name__ == "__main__":
    if sys.argv[1] == "hear":
        hear(*sys.argv[2:])
    else:
        main(*sys.argv[1:])
