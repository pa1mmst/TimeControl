"""Ответ модели на вопрос и данные, из которых он взят (доска #81).

Модель сама решает, что спросить у копии данных (data), и сама пишет ответ словами. Здесь
обычный код проверяет, что каждое число ответа есть в том, что ей вернули запросы: верить
модели на слово нельзя, а неверную сумму человек от верной не отличит.
"""
import json
import re
from collections.abc import Callable, Iterable
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from app.bot.i18n import fmt_money, t_plain
from app.models import Lang
from app.services.command.data import TABLES, BadQuery, Snapshot

SHOWN = 12  # строк под ответом; остальные — «и ещё N»
_NUMBER = re.compile(r"\d+(?:[.,:\u00a0\u202f ]?\d+)*")
_ID = re.compile(r"(^|[_ ])id$", re.IGNORECASE)
_DAY = re.compile(r"\d{4}-\d\d-\d\d")
_STAMP = re.compile(r"(\d{4}-\d\d-\d\d) (\d\d:\d\d)")
# «21 декабря», «с 21 по 27 грудня 2026», «del 21 al 27 de diciembre», «с 21 по 27»
_MONTH = (r"(?:январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр|"
          r"січн|лют|берез|квітн|трав|черв|лип|серп|верес|жовт|листопад|груд|"
          r"enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)")
_DATED = re.compile(
    r"(?P<days>\b\d{1,2}(?:(?:\s*[,–—-]\s*|\s+(?:и|по|до|та|і|й|y|al|a)\s+)\d{1,2})*)\s+(?:de\s+)?" + _MONTH
    + r"\w*(?:\s+(?:de\s+)?\d{4})?|\b(?:с|з|від|del)\s+(?P<range>\d{1,2}\s+(?:по|до|al)\s+\d{1,2})\b",
    re.IGNORECASE)
_LISTED = re.compile(r"^\d+: ", re.MULTILINE)  # номер записи в списках prompt
_EURO = re.compile(r"(\d)[.,](\d{1,2})(?=[\u00a0\u202f ]?€)")
_MONEY = re.compile(r",\s*€")  # «Долг, €»; «Часов по 0 €» — это часы
_RAW = {x.strip() for cols, _ in TABLES.values() for x in cols.split(",")}
# Слова таблиц, у которых есть перевод (cmd_v_*).
_WORDS = {"advance", "payout", "due", "paid", "settled", "none", "active", "done", "draft",
          "cancelled", "joined", "invited", "expired"}
FROM_START = "1970-01-01"  # ставка «с самого начала» (rates)


class Looks:
    """Что модель уже посмотрела, по порядку."""

    def __init__(self, copy: Callable[[], Snapshot]):
        self.copy, self.snap = copy, None  # копию собирает первый запрос: командам она не нужна
        self.done: list[dict] = []

    def ask(self, sql: str) -> tuple[str, bool]:
        """(текст для модели, ошибка ли)."""
        self.snap = self.snap or self.copy()
        try:
            got = self.snap.ask(sql)
        except BadQuery as why:
            return f"SQL error: {why}", True
        self.done.append(got | {"sql": sql})
        out = {"lookup": len(self.done), **got, "count": len(got["rows"])}
        if got["more"]:
            out["warning"] = "cut: more rows exist. Aggregate in SQL instead of reading them all"
        return json.dumps(out, ensure_ascii=False, separators=(",", ":")), False

    def close(self) -> None:
        if self.snap:
            self.snap.close()

    def ids(self) -> set[int]:
        """Номера, которые вернули запросы: команда может быть только о них."""
        return {row[at] for got in self.done for at, name in enumerate(got["columns"])
                if _ID.search(name) for row in got["rows"] if type(row[at]) is int}


# ---------- числа ----------

def _values(token: str) -> set[Decimal]:
    """Что может значить запись: «1 234,50», испанское «1.234», «12.5»."""
    plain = re.sub(r"[\u00a0\u202f ]", "", token)
    forms = {plain.replace(",", "."), plain.replace(".", "").replace(",", "."),
             plain.replace(",", "")}
    out = set()
    for x in forms:
        try:
            out.add(Decimal(x))
        except InvalidOperation:
            continue
    return out


def _groups(text: str) -> list[str]:
    return re.findall(r"\d+", text)


class _Known:
    """Числа, которые в ответе законны: из данных, из вопроса, из имён («Поле 7»).

    Номера записей и дни — не числа ответа: иначе «4 человека» подтвердило бы любое 4 декабря.
    День законен только как день (_DATED).
    """

    def __init__(self, looks: Iterable[dict], texts: Iterable[str], today: date):
        self.numbers, self.days = {Decimal(today.year)}, {today}
        self.long: list[str] = []  # телефоны: в ответе цифры бывают разбиты иначе
        for got in looks:
            self.numbers.add(Decimal(len(got["rows"])))
            self._dates(got["sql"])
            for at, name in enumerate(got["columns"]):
                self._text(name)
                for x in (row[at] for row in got["rows"]):
                    if isinstance(x, str):
                        self._text(x)
                    elif x is not None and not _ID.search(name):
                        self.numbers.add(abs(Decimal(str(x))))
        for text in texts:
            self._text(_LISTED.sub("", text))

    def _dates(self, text: str) -> str:
        """Запомнить дни и вернуть текст без них."""
        for x in _DAY.findall(text):
            if _real(x):
                self.days.add(date.fromisoformat(x))
                self.long.append(x.replace("-", ""))
        return _DAY.sub(" ", text)

    def undated(self, text: str) -> str:
        """Ответ без дней, которые в данных есть: «с 21 по 27 декабря»."""
        known = {d.day for d in self.days}

        def out(m: re.Match) -> str:
            days = [int(g) for g in _groups(m["days"] or m["range"])]
            return " " if set(days) <= known else m[0]
        return _DATED.sub(out, text)

    def _text(self, text: str) -> None:
        text = self._dates(text)
        for token in _NUMBER.findall(text):
            self.numbers |= _values(token)
        self.numbers |= {Decimal(g) for g in _groups(text)}
        self.long.append("".join(_groups(text)))

    def has(self, token: str) -> bool:
        if _values(token) & self.numbers:
            return True
        parts = _groups(token)
        digits = "".join(parts)
        if len(digits) >= 7 and any(digits in x for x in self.long):
            return True
        if len(parts) == 3 and "." in token and self._day(parts[:2]):
            return True
        # «23.12.2026», «14:05», «8, 9» — каждое число само по себе. «1 234» — нет: это одно.
        split = re.search(r"[.:,]", token) and not re.fullmatch(
            r"\d{1,3}([.,\u00a0\u202f ]\d{3})+", token)
        whole = re.fullmatch(r"\d+[.,]\d{1,2}", token)  # «96,94» — это сумма, а не 96 и 94
        return bool(split and not whole and all(Decimal(p) in self.numbers for p in parts)) \
            or bool(whole and self._day(parts))

    def _day(self, parts: list[str]) -> bool:
        """«23.12» — день из данных, а не сумма."""
        day, month = parts
        return len(month) == 2 and any(
            (int(day), int(month)) == (d.day, d.month) for d in self.days)


def strangers(answer: str, looks: Iterable[dict], texts: Iterable[str], today: date) -> list[str]:
    """Числа ответа, которых в данных нет."""
    known = _Known(looks, texts, today)
    out = []
    for token in _NUMBER.findall(known.undated(answer)):
        # Пробел склеивает и разные числа: «в 2026 12 человек».
        if known.has(token) or (" " in token and all(known.has(p) for p in token.split(" "))
                                and not re.fullmatch(r"\d{1,3}( \d{3})+([.,]\d+)?", token)):
            continue
        out.append(token)
    return out


_LATIN = re.compile(r"\b[a-z]{3,}\b")
_CYRILLIC = re.compile(r"\b[а-яёіїєґ]{3,}\b")
_LETTERS = {Lang.ru: re.compile(r"\b\w*[іїєґ]\w*\b", re.IGNORECASE),
            Lang.uk: re.compile(  # буквы, которых в украинском нет, и частые русские слова ответа
                r"\b(?:\w*[ыэёъ]\w*|часа|часов|отработал\w*|(?:январ|феврал|апрел|июн|июл|сентябр|октябр|"
                r"ноябр|декабр)\w*)\b", re.IGNORECASE)}


def foreign(answer: str, looks: Iterable[dict], texts: Iterable[str], lang: Lang) -> list[str]:
    """Слова не на языке человека: «назначен, but 0 часов». Имена и слова из данных не в счёт."""
    known = " ".join([*texts, *(str(x) for got in looks for row in got["rows"] for x in row)]).lower()
    found = _CYRILLIC.findall(answer) if lang == Lang.es else \
        _LATIN.findall(answer) + _LETTERS[lang].findall(answer)
    return [w for w in dict.fromkeys(found) if w.lower() not in known]


# ---------- строки под ответом ----------

def _cell(lang: Lang, name: str, x, today: date) -> str:
    if x is None or x == "":
        return "—"
    if isinstance(x, str):
        if x in _WORDS:
            return t_plain(lang, f"cmd_v_{x}")
        if x == FROM_START:
            return t_plain(lang, "cmd_from_start")
        if m := _STAMP.fullmatch(x):
            return f"{_day(lang, date.fromisoformat(m[1]), today)}, {m[2]}"
        return _day(lang, date.fromisoformat(x), today) if _DAY.fullmatch(x) and _real(x) else x
    if _MONEY.search(name):
        return fmt_money(lang, Decimal(str(x)))
    return t_plain(lang, "cmd_number", n=Decimal(str(x)))


def _real(x: str) -> bool:
    try:
        return bool(datetime.fromisoformat(x))
    except ValueError:
        return False


def _day(lang: Lang, day: date, today: date) -> str:
    return t_plain(lang, "cmd_date", d=day) if day.year == today.year \
        else t_plain(lang, "cmd_day", d=day, year=day.year)


def _raw(name: str, lang: Lang) -> bool:
    """Колонку назвали как в таблице, а не словами человека: «works_now» он не поймёт."""
    return "_" in name or name.strip().lower() in _RAW \
        or lang != Lang.es and not re.search("[а-яіїєґ]", name, re.IGNORECASE)


def said(text: str) -> str:
    """Ответ модели, как его пишет приложение: без разметки, «888.5 €» — «888,50 €»."""
    text = " ".join(text.replace("**", "").split())
    text = _EURO.sub(lambda m: f"{m[1]},{m[2]:0<2}", text)
    return re.sub(r"(?<=\d) €", "\u00a0€", text)  # знак не уходит на другую строку


def table(got: dict, lang: Lang, today: date, *, must: bool = False) -> dict | None:
    """Строки данных для показа под ответом: их пишет база, а не модель.

    Не названы ли первые две колонки словами — человек не поймёт, что перед ним: таких строк не
    показываем. must — кроме строк, показать нечего.
    """
    keep = [i for i, c in enumerate(got["columns"]) if not _ID.search(c)]
    names = [_MONEY.sub("", got["columns"][i]).strip() for i in keep]
    if not keep or not got["rows"]:
        return None

    def cell(row, k: int) -> str:
        return _cell(lang, got["columns"][keep[k]], row[keep[k]], today)

    plain = [not _raw(got["columns"][i], lang) for i in keep]
    if len(got["rows"]) == 1:  # один итог: каждая колонка — своей строкой
        row = got["rows"][0]
        lines = [_line(names[k], cell(row, k)) for k in range(len(keep)) if plain[k]]
        return {"head": "", "rows": lines, "more": ""} if len(lines) > (0 if must else 1) else None
    if not all(plain[:2]) and not must:
        return None
    rows = [_line(cell(row, 0), cell(row, 1) if len(keep) > 1 else "", "; ".join(
        f"{names[k]}: {cell(row, k)}" for k in range(2, len(keep))
        if plain[k] and row[keep[k]] not in (None, ""))) for row in got["rows"][:SHOWN]]
    rest = len(got["rows"]) - SHOWN
    more = t_plain(lang, "cmd_more_many") if got["more"] and rest > 0 else \
        t_plain(lang, "cmd_more", n=rest) if rest > 0 else ""
    return {"head": " — ".join(names[:2]) if all(plain[:2]) else "", "rows": rows, "more": more}


def _line(name: str, value: str, note: str = "") -> dict:
    return {"name": name, "value": value, "was": "", "note": note, "big": False, "off": False}
