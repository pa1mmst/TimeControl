"""Какой коммит запущен (для проверки деплоя, тикет #26).

Коммит читается один раз при старте процесса прямо из файлов .git, без вызова git.
Поэтому /version показывает код, который реально работает, а не то, что лежит на диске:
если после деплоя процесс не перезапустился, здесь останется старый коммит.
"""
import re
from pathlib import Path

_SHA = re.compile(r"^[0-9a-f]{40}$")
_ROOT = Path(__file__).resolve().parent.parent


def _git_dir(root: Path) -> Path | None:
    dot = root / ".git"
    if dot.is_dir():
        return dot
    if dot.is_file():  # worktree: «gitdir: <путь>»
        text = dot.read_text(encoding="utf-8").strip()
        if text.startswith("gitdir:"):
            return (root / text[len("gitdir:"):].strip()).resolve()
    return None


def _common_dir(git_dir: Path) -> Path:
    common = git_dir / "commondir"  # у worktree ветки лежат в общей папке .git
    if common.is_file():
        return (git_dir / common.read_text(encoding="utf-8").strip()).resolve()
    return git_dir


def read_commit(root: Path = _ROOT) -> str | None:
    """SHA коммита HEAD в папке root или None, если узнать не удалось."""
    try:
        git_dir = _git_dir(root)
        if git_dir is None:
            return None
        head = (git_dir / "HEAD").read_text(encoding="utf-8").strip()
        if _SHA.match(head):  # detached HEAD
            return head
        if not head.startswith("ref:"):
            return None
        ref = head[len("ref:"):].strip()
        for base in (git_dir, _common_dir(git_dir)):
            loose = base / ref
            if loose.is_file():
                sha = loose.read_text(encoding="utf-8").strip()
                return sha if _SHA.match(sha) else None
        packed = _common_dir(git_dir) / "packed-refs"
        if packed.is_file():
            for line in packed.read_text(encoding="utf-8").splitlines():
                parts = line.split()
                if len(parts) == 2 and parts[1] == ref and _SHA.match(parts[0]):
                    return parts[0]
    except (OSError, UnicodeError):  # битый файл — не повод не запускать приложение
        return None
    return None


RUNNING_COMMIT = read_commit()
