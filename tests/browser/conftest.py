"""Браузерные e2e-сценарии (Playwright) поверх реального бэкенда.

Запускаются pytest'ом при наличии node + playwright (локально).
В CI (без Playwright) пропускаются — см. test_e2e_browser.py.
"""

import os
import subprocess
import sys
import time
import urllib.request

import pytest

from tests.browser._seed import seed

BASE_PORT = 8210
BASE = f'http://127.0.0.1:{BASE_PORT}'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '_e2e_browser.db')


def _load_bot_token() -> str:
    tok = os.environ.get('BOT_TOKEN', '')
    if tok:
        return tok.strip().strip('"\'')
    env_path = os.path.join(ROOT, '.env')
    if os.path.exists(env_path):
        with open(env_path, 'r', encoding='utf-8') as f:
            for line in f:
                if line.startswith('BOT_TOKEN='):
                    return line.split('=', 1)[1].strip().strip('"\'')
    return ''


def _wait_server(url: str, timeout: float = 20.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as r:
                return r.status == 200
        except Exception:
            time.sleep(0.3)
    return False


@pytest.fixture(scope='session')
def server():
    db_url = f'sqlite:///{DB_PATH}'
    seed(db_url)
    env = dict(os.environ)
    env['DATABASE_URL'] = db_url
    env['BOT_TOKEN'] = _load_bot_token() or '000:test-e2e'
    proc = subprocess.Popen(
        [sys.executable, '-m', 'uvicorn', 'app.main:app',
         '--port', str(BASE_PORT), '--host', '127.0.0.1'],
        env=env, cwd=ROOT,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        if not _wait_server(BASE + '/health'):
            raise RuntimeError(f'uvicorn не поднялся на порту {BASE_PORT}')
        yield BASE
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        if os.path.exists(DB_PATH):
            os.remove(DB_PATH)


@pytest.fixture(scope='session')
def run_js(server):
    """Запускает node-сценарий; BASE/тг-id/токен/БД приходят через env."""
    token = _load_bot_token() or '000:test-e2e'

    def _run(script_path: str, tg_id: int) -> subprocess.CompletedProcess:
        env = dict(os.environ)
        env.update({
            'E2E_BASE': server,
            'E2E_TG_ID': str(tg_id),
            'E2E_BOT_TOKEN': token,
            'E2E_DB': DB_PATH,
        })
        return subprocess.run(
            ['node', script_path], env=env, capture_output=True,
            text=True, timeout=180, cwd=ROOT)

    return _run
