"""Загрузка переводов из app/i18n/*.json (SPEC: ни одной строки текста в коде)."""
import html
import json
from datetime import date
from decimal import Decimal
from pathlib import Path

_DIR = Path(__file__).resolve().parent.parent / "i18n"
_cache: dict[str, dict] = {}
_DEFAULT = "ru"


def _load(lang: str) -> dict:
    if lang not in _cache:
        path = _DIR / f"{lang}.json"
        if not path.exists():
            path = _DIR / f"{_DEFAULT}.json"
        _cache[lang] = json.loads(path.read_text(encoding="utf-8"))
    return _cache[lang]


def fmt_date(lang, day: date) -> str:
    """Как в приложении: «23 дек.», «23 груд.», «23 dic»."""
    return f"{day.day} {t_plain(lang, 'months_short').split(',')[day.month - 1]}"


def fmt_number(value: Decimal) -> str:
    """8.00 → «8», 7.50 → «7,5»: запятая на всех трёх языках."""
    return format(Decimal(value).normalize(), "f").replace(".", ",")


def fmt_money(lang, value) -> str:
    """Как в приложении: «1 234,50 €»; по-испански тысячи отделяют с пяти цифр."""
    number = Decimal(value).quantize(Decimal("0.01"))
    code = getattr(lang, "value", lang) or _DEFAULT
    grouped = f"{number:,.2f}"
    if code == "es" and abs(number) < 10_000:
        grouped = grouped.replace(",", "")
    mark = "." if code == "es" else "\u00a0"
    return grouped.replace(",", "\0").replace(".", ",").replace("\0", mark) + " €"


def _shown(lang, value):
    """Даты и числа (date, Decimal) — в том виде, в каком их показывает приложение."""
    if isinstance(value, date):
        return fmt_date(lang, value)
    if isinstance(value, Decimal):
        return fmt_number(value)
    return value


def t(lang, key: str, **kwargs) -> str:
    """t(user.lang, 'hours_saved_self', hours=8, task='Сбор урожая')

    Значения экранируются как HTML (сообщения отправляются с parse_mode=HTML):
    '<' в названии задания не ломает отправку и не позволяет вставить разметку.
    Даты и Decimal пишутся как в приложении (_shown).
    """
    code = getattr(lang, "value", lang) or _DEFAULT
    text = _load(code).get(key) or _load(_DEFAULT).get(key) or key
    if not kwargs:
        return text
    safe = {k: html.escape(str(_shown(code, v)), quote=False) for k, v in kwargs.items()}
    return text.format(**safe)


def t_plain(lang, key: str, **kwargs) -> str:
    """Как t(), но без HTML-экранирования: для detail в JSON-ответах API."""
    code = getattr(lang, "value", lang) or _DEFAULT
    text = _load(code).get(key) or _load(_DEFAULT).get(key) or key
    if not kwargs:
        return text
    return text.format(**{k: _shown(code, v) for k, v in kwargs.items()})
