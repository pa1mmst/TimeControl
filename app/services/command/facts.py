"""Ответ модели на вопрос и данные, из которых он взят (доска #81).

Модель сама решает, что спросить у копии данных (data), и сама пишет ответ словами. Здесь
обычный код проверяет, что каждое число ответа есть в том, что ей вернули запросы: верить
модели на слово нельзя, а неверную сумму человек от верной не отличит.
"""
import json
import re
from calendar import monthrange
from collections.abc import Callable, Iterable
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from app.bot.i18n import fmt_money, t_plain
from app.models import Lang
from app.services.command.data import TABLES, BadQuery, Snapshot

SHOWN = 12  # строк под ответом; остальные — «и ещё N»
_NUMBER = re.compile(r"\d+(?:[.,:\u00a0\u202f ]?\d+)*")
_ID = re.compile(r"(^|[_ ])id$", re.IGNORECASE)
_DAY = re.compile(r"\d{4}-\d\d-\d\d")
_STAMP = re.compile(r"(\d{4}-\d\d-\d\d) (\d\d:\d\d)")
_MONTHS = [re.compile(x, re.IGNORECASE) for x in (  # по порядку; целым словом: «червоний» — не червень
    r"январ[ьяе]|січ(?:ень|ня|ні)|enero", r"феврал[ьяе]|лют(?:ий|ого|ому)|febrero",
    r"март[ае]?|берез(?:ень|ня|ні)|marzo", r"апрел[ьяе]|квіт(?:ень|ня|ні)|abril",
    r"ма[йяе]|трав(?:ень|ня|ні)|mayo", r"июн[ьяе]|черв(?:ень|ня|ні)|junio",
    r"июл[ьяе]|лип(?:ень|ня|ні)|julio", r"август[ае]?|серп(?:ень|ня|ні)|agosto",
    r"сентябр[ьяе]|верес(?:ень|ня|ні)|septiembre", r"октябр[ьяе]|жовт(?:ень|ня|ні)|octubre",
    r"ноябр[ьяе]|листопад[аі]?|noviembre", r"декабр[ьяе]|груд(?:ень|ня|ні)|diciembre")]
# «21 декабря», «с 21 по 27 грудня 2026», «del 21 al 27 de diciembre»
_DATED = re.compile(
    r"\b(?P<days>\d{1,2}(?:-?(?:го|е|ого))?(?:(?:\s*[,–—-]\s*|\s+(?:и|по|до|та|і|й|y el|y|al|a)\s+)\d{1,2}(?:-?(?:го|е|ого))?)*)"
    r"\s+(?:de\s+)?(?P<month>"
    + "|".join(x.pattern for x in _MONTHS) + r")\b(?:\s+(?:de\s+)?(?P<year>\d{4}))?", re.IGNORECASE)
# «с 21 по 27» без месяца; «с 18 до 20 €» — это ставка
_SLASHED = re.compile(r"\b(\d{1,2})/(\d{1,2})(/\d{4})?\b")  # 21/12/2026
_RANGE = re.compile(r"\b(?:с|з|del)\s+(\d{1,2})\s+(?:по|al)\s+(\d{1,2})\b(?![.,]\d|\s*(?:€|%|[a-zа-яіїєґ]))",
                    re.IGNORECASE)
_THOUSANDS = re.compile(r"\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*(?:[.,]\d{1,2})?")
_MONTH_OF = re.compile(r"(\d{4})-(\d\d)(?!\d)")
# «Вы должны 50» о том, кому переплатили на 50, — неправда: минус в ответе должен быть слышен.
_LESS = re.compile(r"[-−]\s*\d|перепла|больше|лишн|меньше|минус|долж\w+ (?:вам|нам)|аванс|зайв|більше|менше|мінус|"
                   r"вин\w+ (?:вам|нам)|de más|más de lo|menos|adelant|le debe a usted|debe\w* .*a la (?:granja|finca)|"
                   r"negativ|отрицат|від.ємн|разниц|різниц|diferencia|сниз|\bупал|зниз|\bвпал|\bbaj(?:ó|a|ado|aron)\b", re.IGNORECASE)
_LITERAL = {Decimal(1), Decimal(2), Decimal(100)}  # «половина», проценты
# «Записала часы»: сама модель не пишет ничего, а команды человек ещё не подтвердил.
_CLAIMS = re.compile(
    r"\s*(?:(?:да|так|хорошо|добре|ок|sí|vale|ok)[,.!]? )?(?:"
    r"(?:записыва|добавля|удаля|созда|отмеча|назнача|отменя|запису|дода|видаля|створю|познача|признача|скасову)ю|"
    r"запишу|добавлю|удалю|создам|готово[.!]?$|"
    r"(?:записал|внес|вн[её]с|создал|добавил|удалил|убрал|отметил|назначил|поставил|отменил|выдал|выплатил|изменил|"
    r"исправил|сохранил|отправил|видалил|прибрал|додал|дода|створи|познач|признач|постави|скасува|видав|видал|"
    r"виплати|змін|збере)(?:а|ил|ила|в|ла|ив)?|"
    r"(?:lo |la |los |las |le )?(?:apunto|anoto|añado|elimino|borro|creo (?:el|la))|"
    r"(?:he )?(?:registré|apunté|anoté|añadí|creé|eliminé|borré|pagué|cambié|puse|"
    r"he (?:apuntado|anotado|añadido|creado|eliminado|borrado|registrado|pagado|cambiado|puesto)))(?!\w)", re.IGNORECASE)
_WRITTEN = re.compile(
    r"^\s*(?:готово|сделано|зроблено|listo|hecho)\b|(?<!\bне )(?<!\bno )\b(?:"
    r"(?:запис|добавл|удал|созд|отмеч|назнач|отмен|выд|измен|сохран|исправл|внес|выплач|поставл|дода|видал|створ|познач|"
    r"признач|скасова|змін|збереж|внес|виплач|поставл)(?:ан|[её]н|н)(?:[аоы]|[ео]?)|"
    r"(?:apuntad|anotad|añadid|cread|eliminad|borrad|registrad|guardad|pagad|cambiad)[oa]s?)\b", re.IGNORECASE)
_ASKED = re.compile(
    r"[?¿]|\b(?:кто|кого|кому|что|чего|когда|сколько|почему|где|как\w*|покажи|скажи|расскажи|назови|посмотри|есть ли|"
    r"последн\w*|список|истори\w*|"
    r"хто|кого|що|коли|скільки|чому|де|як\w*|чи|розкажи|назви|подивись|останн\w*|історі\w*|"
    r"qui[eé]n\w*|qu[eé]|cu[aá]nd?t?[oa]s?|por qu[eé]|d[oó]nde|c[oó]mo|cu[aá]l\w*|dime|enseña|cuéntame|muéstra\w*|"
    r"[uú]ltim[oa]s?|lista|historial)\b", re.IGNORECASE)
# «Запиши, что Ахмед отработал 8 часов» — не вопрос.
_ORDER = re.compile(
    r"\s*(?:пожалуйста,? |будь ласка,? |por favor,? )?(?:запиши|внеси|дай|выдай|выплати|заплати|поставь|убери|удали|"
    r"отмени|добавь|создай|отметь|измени|исправь|подними|назначь|верни|спиши|пригласи|"
    r"видай|виплати|постав|прибери|видали|скасуй|додай|створи|познач|зміни|підніми|признач|поверни|запроси|"
    r"anota|apunta|pon|paga|págal[ea]\w*|da|dale|quita|borra|elimina|añade|crea|cambia|sube|invita|anula|registra)\b",
    re.IGNORECASE)
_COMMENT = re.compile(r"/\*.*?\*/|--[^\n]*", re.DOTALL)
_TYPED = re.compile(r"\bselect\s+(?:distinct\s+)?(\d[\d.]*)(?=\s*(?:,|\bas\b|\bfrom\b|$))|"
                    r",\s*(\d[\d.]*)(?=\s*(?:\bas\b|\bfrom\b))", re.IGNORECASE)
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
    forms = {plain.replace(",", ".")}
    if m := _THOUSANDS.fullmatch(plain):
        forms.add(plain.replace(m[1], "").replace(",", "."))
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
        self.below: set[Decimal] = set()  # в данных это число с минусом
        self.long: list[str] = []  # телефоны: в ответе цифры бывают разбиты иначе
        for text in texts:
            self._text(_LISTED.sub("", text))
        for got in looks:
            self._dates(got["sql"])
            sql = _COMMENT.sub(" ", got["sql"])
            if self._made_up(sql):
                continue
            typed = self._typed(sql)
            self.numbers.add(Decimal(len(got["rows"])))
            for at, name in enumerate(got["columns"]):
                cells = {row[at] for row in got["rows"]}
                if len(cells) == 1 and isinstance(x := next(iter(cells)), int | float) and Decimal(str(x)) in typed:
                    continue
                self._text(name)
                for x in (row[at] for row in got["rows"]):
                    if isinstance(x, str):
                        self._text(x)
                    elif x is not None and not _ID.search(name):
                        x = Decimal(str(x))
                        (self.below if x < 0 else self.numbers).add(abs(x))

    def _made_up(self, sql: str) -> bool:
        """«SELECT 500» — число дала сама модель, а не данные. Счёт над уже найденным — можно."""
        said = {v for token in _NUMBER.findall(sql) for v in _values(token)}
        return not re.search(r"\bfrom\b", sql, re.IGNORECASE) \
            and not said <= self.numbers | self.below | _LITERAL

    def _typed(self, sql: str) -> set[Decimal]:
        """Числа, вписанные в запрос столбцом: «SELECT 500 FROM people», «…, 500 AS долг»."""
        return {v for m in _TYPED.finditer(sql) for v in _values(m[1] or m[2])} - self.numbers

    def _dates(self, text: str) -> str:
        """Запомнить дни и вернуть текст без них."""
        for x in _DAY.findall(text):
            if _real(x):
                self.days.add(date.fromisoformat(x))
                self.long.append(x.replace("-", ""))
        for year, month in _MONTH_OF.findall(text):  # «за декабрь» — это с 1 по 31
            if 1 <= int(month) <= 12 and int(year) > 1970:
                first = date(int(year), int(month), 1)
                self.days |= {first, first + timedelta(days=monthrange(first.year, first.month)[1] - 1)}
        return _DAY.sub(" ", text)

    def undated(self, text: str) -> str:
        """Ответ без дней, которые в данных есть: «с 21 по 27 декабря»."""
        days = {d.day for d in self.days}
        text = _SLASHED.sub(lambda m: " " if any(
            (d.day, d.month) == (int(m[1]), int(m[2])) and m[3] in (None, f"/{d.year}") for d in self.days)
            else m[0], text)

        def dated(m: re.Match) -> str:
            *early, last = (int(g) for g in _groups(m["days"]))
            month = next(n for n, x in enumerate(_MONTHS, 1) if x.fullmatch(m["month"]))
            there = any((d.day, d.month) == (last, month) and m["year"] in (None, str(d.year))
                        for d in self.days)
            return " " if there and set(early) <= days else m[0]
        text = _DATED.sub(dated, text)
        return _RANGE.sub(lambda m: " " if {int(m[1]), int(m[2])} <= days else m[0], text)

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


def ordered(phrase: str) -> bool:
    """Просьба сделать, а не вопрос."""
    return "?" not in phrase and _ORDER.match(phrase) is not None


def claims(text: str, phrase: str, *, looked: bool, beside: bool) -> bool:
    """Ответ уверяет, что уже записал. looked — смотрел данные; beside — рядом есть команды.

    «Удалил Павел», «Выдано 300 €» бывают и правдой: на вопрос — всегда, на «авансы за неделю» —
    если модель смотрела данные.
    """
    if _ASKED.search(phrase) and (beside or not ordered(phrase)):
        return False
    return bool(_CLAIMS.match(text) or (beside or not looked or ordered(phrase)) and _WRITTEN.search(text))


def strangers(answer: str, looks: Iterable[dict], texts: Iterable[str], today: date) -> list[str]:
    """Числа ответа, которых в данных нет."""
    known = _Known(looks, texts, today)
    if _LESS.search(answer):
        known.numbers |= known.below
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
