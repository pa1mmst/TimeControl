"""Замена model.propose для пробы: та же модель, но через вход Claude Code, без ключа API.

look отдаётся ей как инструмент MCP по HTTP из этого же процесса, поэтому запросы модели идут
в настоящую копию данных (app/services/command/data.py), а ответ проверяет настоящий judge.
"""
import json
import os
import queue
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from app.services.command import model

PRICE = {"input_tokens": .10, "cache_creation_input_tokens": .125,
         "cache_read_input_tokens": .01, "output_tokens": .50}  # $ за миллион, 2026-12
EMPTY = Path(tempfile.mkdtemp())
TALKS: dict[str, queue.Queue] = {}


class _Mcp(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.send_response(405)
        self.end_headers()

    def do_POST(self):
        ask = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if "id" not in ask:
            self.send_response(202)
            self.end_headers()
            return
        if ask["method"] == "initialize":
            out = {"protocolVersion": ask["params"]["protocolVersion"], "capabilities": {"tools": {}},
                   "serverInfo": {"name": "app", "version": "1"}}
        elif ask["method"] == "tools/list":
            out = {"tools": [{"name": "look", "description": model.LOOK["description"],
                              "inputSchema": model.LOOK["input_schema"]}]}
        elif ask["method"] == "tools/call":
            back: queue.Queue = queue.Queue()
            TALKS[self.path.strip("/")].put(("look", ask["params"]["arguments"].get("sql", ""), back))
            text, bad = back.get()
            out = {"content": [{"type": "text", "text": text}], "isError": bad}
        else:
            out = {}
        body = json.dumps({"jsonrpc": "2.0", "id": ask["id"], "result": out}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


SERVER = ThreadingHTTPServer(("127.0.0.1", 0), _Mcp)
threading.Thread(target=SERVER.serve_forever, daemon=True).start()


def propose(system, phrase, *, look, judge, seen: dict) -> str:
    """seen — сюда пишется счёт: обращений, токены, цена, время."""
    key = str(id(seen))
    inbox = TALKS[key] = queue.Queue()
    config = {"mcpServers": {"app": {
        "type": "http", "url": f"http://127.0.0.1:{SERVER.server_port}/{key}"}}}
    file = EMPTY.parent / f"system-{key}.txt"
    file.write_text("\n\n".join(system), encoding="utf-8")
    work = EMPTY / key
    work.mkdir(exist_ok=True)
    p = subprocess.Popen(
        ["claude", "-p", "--model", model.MODEL, "--effort", model.EFFORT,
         "--system-prompt-file", str(file), "--tools", "", "--strict-mcp-config",
         "--mcp-config", json.dumps(config), "--allowedTools", "mcp__app__look",
         "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands",
         "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=work,
        env=dict(os.environ, CLAUDE_CODE_DISABLE_CLAUDE_MDS="1"), encoding="utf-8")

    def read():
        for line in p.stdout:
            inbox.put(("line", line, None))
        inbox.put(("end", "", None))

    threading.Thread(target=read, daemon=True).start()

    def say(text):
        p.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": text}}) + "\n")
        p.stdin.flush()

    say(phrase)
    raw, fixed = "", False
    seen.update(looks=[], usd=0.0, ms=0, fixed=False, tokens={k: 0 for k in PRICE})
    try:
        while True:
            kind, text, back = inbox.get(timeout=150)
            if kind == "look":
                got = look(text)
                seen["looks"].append({"sql": text, "got": got[0][:600]})
                back.put(got)
            elif kind == "end":
                raise RuntimeError("claude остановился")
            elif (x := json.loads(text)).get("type") == "result":
                if x.get("is_error"):
                    raise RuntimeError(str(x)[:300])
                raw = x["result"]
                seen["ms"] += x["duration_api_ms"]
                for name in PRICE:
                    seen["tokens"][name] = seen["tokens"][name] + x["usage"].get(name, 0)
                wrong = None if fixed else judge(raw)
                if not wrong:
                    break
                fixed = seen["fixed"] = True
                seen["wrong"] = wrong
                say(wrong)
    finally:
        p.kill()
        p.wait()
        file.unlink()
        del TALKS[key]
    seen["usd"] = sum(seen["tokens"][k] * v for k, v in PRICE.items()) / 1e6
    return raw
