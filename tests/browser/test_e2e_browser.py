"""Pytest-обёртка браузерных e2e-сценариев (Playwright + node).

Локально (node + playwright-core в node_modules) — реальные сценарии
в Chromium поверх поднятого uvicorn. В CI без Playwright каждый тест
помечается skip с понятной причиной, pytest остаётся зелёным.
"""

import os
import shutil
import subprocess

import pytest

from tests.browser.conftest import BASE  # noqa: F401  (общий server fixture)

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))

S1 = os.path.join(HERE, 's1_worker_hours.js')
S2 = os.path.join(HERE, 's2_worker_money.js')
S3 = os.path.join(HERE, 's3_manager_advance.js')
S4 = os.path.join(HERE, 's4_manager_close.js')

WORKER_TG = 555000222
MANAGER_TG = 555000111


def _node_ok() -> bool:
    if shutil.which('node') is None:
        return False
    try:
        proc = subprocess.run(['node', '-e', "require('playwright-core')"],
                              capture_output=True, text=True, timeout=30, cwd=ROOT)
        return proc.returncode == 0
    except Exception:
        return False


@pytest.mark.order(1)
def test_s1_worker_enters_hours(run_js):
    if not _node_ok():
        pytest.skip('node/playwright-core недоступны — браузерный сценарий пропущен')
    p = run_js(S1, WORKER_TG)
    assert p.returncode == 0, f's1 stdout:\n{p.stdout}\nstderr:\n{p.stderr}'


@pytest.mark.order(2)
def test_s2_worker_money(run_js):
    if not _node_ok():
        pytest.skip('node/playwright-core недоступны — браузерный сценарий пропущен')
    p = run_js(S2, WORKER_TG)
    assert p.returncode == 0, f's2 stdout:\n{p.stdout}\nstderr:\n{p.stderr}'


@pytest.mark.order(3)
def test_s3_manager_advance(run_js):
    if not _node_ok():
        pytest.skip('node/playwright-core недоступны — браузерный сценарий пропущен')
    p = run_js(S3, MANAGER_TG)
    assert p.returncode == 0, f's3 stdout:\n{p.stdout}\nstderr:\n{p.stderr}'


@pytest.mark.order(4)
def test_s4_manager_close_period(run_js):
    if not _node_ok():
        pytest.skip('node/playwright-core недоступны — браузерный сценарий пропущен')
    p = run_js(S4, MANAGER_TG)
    assert p.returncode == 0, f's4 stdout:\n{p.stdout}\nstderr:\n{p.stderr}'
