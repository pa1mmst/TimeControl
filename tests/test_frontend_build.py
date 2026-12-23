"""webapp/app.js собран из актуальных webapp/src/*.js и webapp/i18n.json.

Сервер отдаёт именно app.js, поэтому правка исходников без пересборки
(`python tools/build_webapp.py`) не дошла бы до пользователя.
"""
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_app_js_is_fresh_build():
    proc = subprocess.run(
        [sys.executable, str(ROOT / "tools" / "build_webapp.py"), "--check"],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace",
        env=dict(os.environ, PYTHONIOENCODING="utf-8"), timeout=60, check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_pages_have_no_inline_scripts():
    """CSP приложения (app/headers.py, script-src без 'unsafe-inline') не выполняет
    встроенные скрипты и onclick= — такая страница осталась бы пустой."""
    pages = list((ROOT / "webapp").glob("*.html"))
    assert pages
    for page in pages:
        html = re.sub(r"<!--.*?-->", "", page.read_text(encoding="utf-8"), flags=re.DOTALL)
        for attrs, body in re.findall(r"<script\b([^>]*)>(.*?)</script>", html, flags=re.DOTALL):
            assert "src=" in attrs and not body.strip(), f"встроенный скрипт в {page.name}"
        assert not re.search(r"<[^>]*\son[a-z]+\s*=", html), f"onclick= и т.п. в {page.name}"
