"""/version: коммит запущенного процесса, по нему деплой проверяет, что работает новый код (#26)."""
import re
import subprocess
from pathlib import Path

from app.version import RUNNING_COMMIT, read_commit

SHA_A = "a" * 40
SHA_B = "b" * 40


def test_version_endpoint_reports_running_commit(client):
    r = client.get("/version")
    assert r.status_code == 200
    assert r.json() == {"commit": RUNNING_COMMIT}


def test_version_keeps_startup_commit(client, monkeypatch):
    """Коммит берётся из памяти процесса, а не с диска: иначе пропущенный перезапуск не виден."""
    monkeypatch.setattr("app.main.RUNNING_COMMIT", SHA_A)
    assert client.get("/version").json() == {"commit": SHA_A}


def test_running_commit_matches_git_head():
    root = Path(__file__).resolve().parent.parent
    head = subprocess.run(["git", "rev-parse", "HEAD"], check=False, cwd=root, capture_output=True, text=True)
    if head.returncode:  # нет git (архив без .git) — тогда и коммита нет
        assert RUNNING_COMMIT is None
    else:
        assert re.fullmatch(r"[0-9a-f]{40}", RUNNING_COMMIT)
        assert RUNNING_COMMIT == head.stdout.strip()


def _repo(tmp_path: Path, head: str) -> Path:
    (tmp_path / ".git" / "refs" / "heads").mkdir(parents=True)
    (tmp_path / ".git" / "HEAD").write_text(head + "\n", encoding="utf-8")
    return tmp_path


def test_branch_ref(tmp_path):
    root = _repo(tmp_path, "ref: refs/heads/master")
    (root / ".git" / "refs" / "heads" / "master").write_text(SHA_A + "\n", encoding="utf-8")
    assert read_commit(root) == SHA_A


def test_packed_ref(tmp_path):
    root = _repo(tmp_path, "ref: refs/heads/master")
    (root / ".git" / "packed-refs").write_text(
        f"# pack-refs with: peeled fully-peeled sorted\n{SHA_B} refs/heads/master\n", encoding="utf-8")
    assert read_commit(root) == SHA_B


def test_loose_ref_wins_over_packed(tmp_path):
    root = _repo(tmp_path, "ref: refs/heads/master")
    (root / ".git" / "refs" / "heads" / "master").write_text(SHA_A + "\n", encoding="utf-8")
    (root / ".git" / "packed-refs").write_text(f"{SHA_B} refs/heads/master\n", encoding="utf-8")
    assert read_commit(root) == SHA_A


def test_detached_head(tmp_path):
    assert read_commit(_repo(tmp_path, SHA_A)) == SHA_A


def test_worktree(tmp_path):
    main = _repo(tmp_path / "main", "ref: refs/heads/master")
    wt_git = main / ".git" / "worktrees" / "wt"
    wt_git.mkdir(parents=True)
    (wt_git / "HEAD").write_text("ref: refs/heads/feature\n", encoding="utf-8")
    (wt_git / "commondir").write_text("../..\n", encoding="utf-8")
    (main / ".git" / "refs" / "heads" / "feature").write_text(SHA_B + "\n", encoding="utf-8")
    wt = tmp_path / "wt"
    wt.mkdir()
    (wt / ".git").write_text(f"gitdir: {wt_git}\n", encoding="utf-8")
    assert read_commit(wt) == SHA_B


def test_unknown_is_none(tmp_path):
    assert read_commit(tmp_path) is None  # нет .git
    assert read_commit(_repo(tmp_path / "x", "ref: refs/heads/missing")) is None
    root = _repo(tmp_path / "y", "ref: refs/heads/master")
    (root / ".git" / "refs" / "heads" / "master").write_text("garbage\n", encoding="utf-8")
    assert read_commit(root) is None
    (root / ".git" / "HEAD").write_bytes(b"\xff\xfe")  # не UTF-8
    assert read_commit(root) is None
