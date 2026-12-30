"""Проба #81: фраза → настоящая Haiku → её запросы к копии данных → ответ или шаги.

    PYTHONUTF8=1 venv/Scripts/python docs/plans/81/trial/run.py [старые|id,id,...] [раз]
Без аргументов — все фразы corpus.py. «старые» — 68 команд второй пробы #78: не стали ли хуже.
Модель зовётся через вход Claude Code (haiku.py). Итог — results/*.json.
"""
import json
import os
import re
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path[:0] = [str(ROOT), str(HERE)]
OLD = sys.argv[1:2] == ["старые"]
os.environ.setdefault("BOT_TOKEN", "12345:trial")
if OLD:
    sys.path.insert(0, str(ROOT / "docs/plans/78/trial2"))
    import run as trial2  # ставит свою временную базу
    sys.modules.pop("corpus")
else:
    os.environ["DATABASE_URL"] = f"sqlite:///{(Path(tempfile.mkdtemp()) / 'trial.db').as_posix()}"

from haiku import propose

from app.db import Base, SessionLocal, engine
from app.models import Lang, User
from app.services.command import ask, facts, plan
from app.tz import today_local

PARALLEL = 8
sys.stdout.reconfigure(encoding="utf-8")


def talk(boss, text, lang, meant=()):
    db = SessionLocal()
    seen: dict = {}
    began = time.monotonic()
    try:
        actor = db.get(User, boss)
        db.expunge(actor)
        actor.lang = Lang(lang)
        t = ask.Talk(db, actor, today_local(), text, list(meant))
        keep = {}

        def go(system, phrase, **kw):
            keep["raw"] = propose(system, phrase, seen=seen, **kw)
            return keep["raw"]
        draft, answer = run_talk(t, go)
        got = plan.Planner(db, actor, draft, text=text, key="0" * 16, answers={}).run()
        if got.get("resend") and not meant:  # «кто это?» — человек выбирает первого, фраза идёт снова
            q = got["questions"][0]
            o = q["options"][0]
            then = talk(boss, text, lang, [(q["of"], o["id"], o["label"])])
            got |= {"then": [then["status"], then["answer"] and then["answer"]["text"]]}
        return got | {"answer": answer, "draft": draft, "raw": keep["raw"], "seen": seen,
                      "s": round(time.monotonic() - began, 1)}
    except Exception as err:  # noqa: BLE001 — одна фраза не должна уронить пробу
        return {"status": f"ERROR {type(err).__name__}: {err}"[:300], "steps": [], "questions": [],
                "answer": None, "raw": "", "seen": seen, "s": round(time.monotonic() - began, 1)}
    finally:
        db.close()


def run_talk(t, go):
    """Talk.run с другой моделью; потокам нельзя подменять общий model.propose."""
    class Model:
        propose = staticmethod(go)
    fn = type(t).run
    scope = dict(fn.__globals__, model=Model)
    return type(fn)(fn.__code__, scope, fn.__name__, fn.__defaults__, fn.__closure__)(t)


def told(got):
    """Всё, что человек увидит как ответ."""
    a = got["answer"] or {"text": "", "table": None}
    rows = (a["table"] or {"rows": []})["rows"]
    return a["text"] + "\n" + "\n".join(f"{r['name']} {r['value']} {r['note']}" for r in rows)


def has(want, text):
    if isinstance(want, str):
        return re.search(want, text, re.IGNORECASE) is not None
    want = Decimal(str(want))
    # 9,4 — это и «9,43», и «9,4»
    return any(abs(v - want) < (Decimal("0.06") if want.as_tuple().exponent == -1 else Decimal("0.006"))
               for token in facts._NUMBER.findall(text) for v in facts._values(token)) \
        or str(want) in re.sub(r"\D", "", text) and want > 10 ** 6


def verdict(kind, want, got):
    calls = [f"{c['method']} {c['path']} {json.dumps(c['body'], ensure_ascii=False)}"
             for s in got["steps"] for c in s["calls"]]
    if got["status"].startswith("ERROR"):
        return "error"
    if kind == "A":
        return "ok" if got["status"] == "ask" else "wrong"
    if kind == "C":
        if not calls:
            return "asked" if got["status"] == "ask" else "wrong"
        left = list(calls)
        for w in want:
            at = next((k for k, c in enumerate(left) if re.search(w, c)), None)
            if at is None:
                return "wrong"
            left.pop(at)
        extra = [c for c in left if "/return" not in c]
        return "wrong" if extra else "ok"
    if calls:
        return "wrong"
    if kind == "N":
        return "ok"
    if got["status"] == "ask":
        return "asked"
    return "ok" if got["answer"] and all(has(w, told(got)) for w in want) else "wrong"


def main():
    Base.metadata.create_all(engine)
    if OLD:
        db = SessionLocal()
        boss = trial2.seed(db)
        db.close()
        rows = [(c[0], "old", c[2], c[3], c[1]) for c in trial2.CASES]
    else:
        import corpus
        import seed
        ids = seed.seed()
        boss = ids["boss"]
        rows = [(*c, "ru")[:5] for c in corpus.cases(ids, seed.truth())]
        if len(sys.argv) > 1:
            only = sys.argv[1].split(",")
            rows = [r for r in rows if r[0] in only]
    times = int(sys.argv[2]) if len(sys.argv) > 2 else 1
    rows = rows * times
    with ThreadPoolExecutor(PARALLEL) as pool:
        got = list(pool.map(lambda r: talk(boss, r[2], r[4]), rows))
    out = []
    db = SessionLocal()
    for (cid, kind, text, want, lang), g in zip(rows, got, strict=True):
        if kind == "old":
            eff = trial2.effects(db, g) if g["status"] == "check" else []
            v = "error" if g["status"].startswith("ERROR") else \
                ("wrong" if eff else "ok") if want == trial2.ASK else "asked" if not eff else \
                {"exact": "ok", "typo": "typo", "no": "wrong"}[trial2.same(want, eff)]
        else:
            eff = [f"{c['method']} {c['path']} {json.dumps(c['body'], ensure_ascii=False)}"
                   for s in g["steps"] for c in s["calls"]]
            v = verdict(kind, want, g)
        out.append({"id": cid, "lang": lang, "verdict": v, "text": text, "want": [str(w) for w in want],
                    "status": g["status"], "answer": g["answer"], "open": g.get("open"), "calls": eff,
                    "stops": [s["stop"] for s in g["steps"] if s["stop"]],
                    "questions": [q["text"] for q in g["questions"]], "then": g.get("then"), "raw": g["raw"], "s": g["s"],
                    "seen": g["seen"]})
    db.close()
    (HERE / "results").mkdir(exist_ok=True)
    name = "old" if OLD else "new" if len(sys.argv) < 2 else "part"
    (HERE / "results" / f"{name}.json").write_text(
        json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    for r in out:
        if r["verdict"] != "ok" or name == "part":
            a = r["answer"]
            print(r["id"], r["verdict"].upper(), "|", r["text"], "| want", r["want"], "\n   ", r["status"],
                  a and a["text"], a and a["table"] and [f"{x['name']}: {x['value']}" for x in a["table"]["rows"]][:6],
                  r["open"], r["calls"], r["stops"], r["questions"],
                  "" if r["verdict"] == "ok" else [x["sql"] for x in r["seen"].get("looks", [])],
                  r["seen"].get("wrong", ""))
    count = {v: sum(r["verdict"] == v for r in out) for v in ("ok", "typo", "asked", "wrong", "error")}
    usd = [r["seen"].get("usd", 0) for r in out]
    looks = [len(r["seen"].get("looks", [])) for r in out]
    sec = sorted(r["s"] for r in out)
    print(count, f"| цена: средняя {sum(usd) / len(usd) * 100:.3f} цента, самая большая {max(usd) * 100:.3f}",
          "| запросов в среднем", round(sum(looks) / len(looks), 1), "больше всего", max(looks),
          "| исправлял ответ", sum(bool(r["seen"].get("fixed")) for r in out),
          "| секунд: медиана", sec[len(sec) // 2], "p90", sec[len(sec) * 9 // 10])


if __name__ == "__main__":
    main()
