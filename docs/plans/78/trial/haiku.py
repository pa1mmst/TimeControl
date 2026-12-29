"""#78 trial: transcript -> command via Claude Haiku 5.5 (through the existing Claude Code login, fictional data),
then the same checks ordinary app code would do. Usage: haiku.py <source> [...]  (source: truth | asr.<mode>.<cond>)"""
import json, os, re, subprocess, sys, time, glob
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
W = Path(__file__).resolve().parent; S = W.parent
sys.path.insert(0, str(W)); from corpus import CASES, PEOPLE, JOBS, ITEMS, ASK

def lst(d): return "\n".join(f"{k}: {v}" for k, v in d.items())
SYSTEM = f"""You turn one spoken command of a farm crew manager into JSON. The text comes from speech recognition of Russian, Ukrainian or Spanish: words and names may be misheard, cut, or written in another alphabet or grammatical case than in the lists.

PEOPLE (id: name)
{lst(PEOPLE)}
JOBS
{lst(JOBS)}
INVENTORY
{lst(ITEMS)}

Answer with JSON only, no other text:
{{"commands":[{{"type":"hours|give|return|assign","people":[ids],"everyone":false,"except":[ids],"job":id or null,"day":"today|yesterday|other","hours":number or null,"item":id or null,"qty":integer or null}}],"problems":[{{"kind":"which_person|unknown_person|unknown_item|unknown_job|unclear","heard":"words","candidates":[ids]}}]}}

Rules:
- hours: record hours worked. give: hand inventory to people. return: people bring inventory back. assign: put people on a job for the day, no hours.
- everyone=true when all people are meant (all on that job if job is set); then people=[]. Put excluded people in except.
- job: only if a job is said, else null. day: today unless another day is said.
- qty: per person, 1 if not said. A correction ("eight, no, seven") gives only the final value. Several different amounts give several commands.
- Match names by sound across alphabets and cases; accept a small recognition error when exactly one entry fits.
- Never guess. If two or more people fit (same first name or surname and nothing else tells them apart), report which_person with all candidates. If nobody or nothing fits, report unknown_person / unknown_item / unknown_job. If it is not a command of these four kinds or you cannot understand it, return commands [] and one problem of kind unclear."""

def call(text):
    env = dict(os.environ, MAX_THINKING_TOKENS="0", CLAUDE_CODE_DISABLE_CLAUDE_MDS="1")
    args = ["claude", "-p", "--model", "claude-haiku-5-5", "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config",
            "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands", "--output-format", "json"]
    for attempt in range(3):
        r = subprocess.run(args, input=text or "(тишина)", capture_output=True, encoding="utf-8", cwd=S/"empty", env=env, timeout=180)
        try:
            d = json.loads(r.stdout)
            if not d.get("is_error"): break
        except json.JSONDecodeError: d = None
        time.sleep(5)
    u = d["usage"]
    return {"result": d["result"], "api_ms": d["duration_api_ms"], "out": u["output_tokens"],
            "in": u["input_tokens"] + u["cache_creation_input_tokens"] + u["cache_read_input_tokens"]}

def check(raw):  # what the app's ordinary code would accept; anything else -> ASK
    try: d = json.loads(re.sub(r"^```(json)?|```$", "", raw.strip(), flags=re.M).strip())
    except json.JSONDecodeError: return ASK
    cmds = d.get("commands") or []
    if d.get("problems") or not cmds: return ASK
    out = []
    for c in cmds:
        t, p, ev = c.get("type"), sorted(set(c.get("people") or [])), bool(c.get("everyone"))
        ex, job, item = sorted(set(c.get("except") or [])), c.get("job"), c.get("item")
        day = c.get("day") or "today"
        if any(i not in PEOPLE for i in p + ex) or (job is not None and job not in JOBS) or not (p or ev): return ASK
        if day not in ("today", "yesterday"): return ASK
        if t == "hours":
            h = c.get("hours")
            if not isinstance(h, (int, float)) or not 0 < h <= 24: return ASK
            out.append({"intent": "hours", "hours": h, "people": [] if ev else p, "job": job, "everyone": ev, "except": ex, "day": day})
        elif t in ("give", "return"):
            q = c.get("qty") or 1
            if item not in ITEMS or ev or q < 1: return ASK
            x = {"intent": t, "item": item, "qty": q, "people": p}
            if t == "give": x["day"] = day
            out.append(x)
        elif t == "assign":
            if job is None or ev: return ASK
            out.append({"intent": "assign", "job": job, "people": p, "day": day})
        else: return ASK
    return out

def canon(cmds):
    cmds = [dict(c) for c in cmds]
    own = {p for c in cmds if c["intent"] == "hours" and not c["everyone"] for p in c["people"]}
    jobs = {c["job"] for c in cmds if c["intent"] == "hours" and c["everyone"]}
    for c in cmds:
        if c["intent"] == "hours" and c["everyone"]: c["except"] = [p for p in c["except"] if p not in own]
        elif c["intent"] == "hours" and c["job"] in jobs: c["job"] = None
    return sorted(json.dumps(c, sort_keys=True) for c in cmds)

def verdict(exp, got):
    if exp == ASK: return "ok" if got == ASK else "wrong"
    if got == ASK: return "asked"
    return "ok" if canon(exp) == canon(got) else "wrong"

def texts(source):
    if source == "truth": return {c["id"]: c["text"] for c in CASES}
    out = {}
    for f in glob.glob(str(W/f"{source}*.jsonl")):
        for line in open(f, encoding="utf-8"):
            d = json.loads(line)
            if "id" in d: out[d["id"]] = d["text"]
            else: out[Path(d["file"]).name.split(".")[0]] = " ".join(w["text"] for piece in d["pieces"] for w in ([piece] if isinstance(piece, dict) else piece)).strip()
    return out

if __name__ == "__main__":
    cache_f = W/"haiku_cache.json"
    cache = json.loads(cache_f.read_text(encoding="utf-8")) if cache_f.exists() else {}
    for source in sys.argv[1:]:
        t = texts(source)
        assert len(t) == len(CASES), (source, len(t))
        new = sorted(set(t.values()) - set(cache))
        with ThreadPoolExecutor(5) as ex:
            for k, v in zip(new, ex.map(call, new)): cache[k] = v
        cache_f.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        rows = []
        for c in CASES:
            r = cache[t[c["id"]]]; got = check(r["result"])
            rows.append({"id": c["id"], "lang": c["lang"], "text": t[c["id"]], "verdict": verdict(c["expected"], got), "got": got, "raw": r["result"], "api_ms": r["api_ms"], "in": r["in"], "out": r["out"]})
        (W/f"res.{source}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
        n = lambda v, l=None: sum(x["verdict"] == v and (l is None or x["lang"] == l) for x in rows)
        print(f"{source}: ok {n('ok')}/{len(rows)}  asked {n('asked')}  wrong {n('wrong')} | " + "  ".join(f"{l} ok {n('ok',l)} asked {n('asked',l)} wrong {n('wrong',l)}" for l in ("ru","uk","es")))
