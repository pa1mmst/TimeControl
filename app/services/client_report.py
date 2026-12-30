"""
Отчёт заказчику на испанском (доска #79): дни, люди, часы. Денег и ставок здесь нет.

Считается из записанных часов так же, как «Отчёты»: заказчик часов — тот, чьё поле
(fields.client_of), записи с 0 ч не в счёт. Из одного расчёта (build) берутся и текст
сообщения (as_text), и PDF (client_report_pdf), поэтому они не расходятся.

Названия, записанные кириллицей (заказчик, работа, поле), заменяются испанскими:
сохранёнными руководителем или подсказкой для частой работы. Имена работников пишутся
латиницей по их языку.
"""
import hashlib
import re
from datetime import date
from decimal import Decimal

from sqlalchemy.orm import Session, selectinload

from app.bot.i18n import fmt_number
from app.models import Client, EsName, Lang, Task, WorkEntry
from app.services.access import lock_writes
from app.services.audit import log_change
from app.services.fields import client_of, entry_fields, field_clients, field_names, fields_of
from app.services.forgotten import without_hours
from app.tz import today_local

NO_FIELD = "Sin parcela"
MONTHS = ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
          "septiembre", "octubre", "noviembre", "diciembre")
WEEKDAYS = ("Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo")

# Подсказки для частых работ; остальное руководитель вписывает сам.
_JOBS = {
    "Recogida": ("сбор урожая", "збір урожаю", "сбор", "збір"),
    "Recogida de mandarinas": ("сбор мандаринов", "збір мандаринів"),
    "Recogida de naranjas": ("сбор апельсинов", "збір апельсинів"),
    "Recogida de limones": ("сбор лимонов", "збір лимонів"),
    "Recogida de kiwis": ("сбор киви", "збір ківі"),
    "Recogida de caquis": ("сбор хурмы", "збір хурми"),
    "Recogida de aceitunas": ("сбор оливок", "збір оливок"),
    "Vendimia": ("сбор винограда", "збір винограду"),
    "Poda": ("обрезка", "обрезка деревьев", "обрізка", "обрізка дерев"),
    "Retirada de ramas": ("уборка веток", "прибирання гілок"),
    "Aclareo": ("прореживание", "проріджування"),
    "Deshierbe": ("прополка", "прополювання"),
    "Riego": ("полив",),
    "Plantación": ("посадка", "висадка"),
    "Abonado": ("удобрение", "подкормка", "підживлення"),
    "Fumigación": ("опрыскивание", "обприскування"),
}

_CYRILLIC = re.compile("[Ѐ-ԯ]")
_RU = dict(zip(
    "абвгдежзийклмнопрстуфхцчшщъыьэюяёіїєґўј",
    ("a", "b", "v", "g", "d", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r", "s",
     "t", "u", "f", "kh", "ts", "ch", "sh", "shch", "", "y", "", "e", "yu", "ya", "yo", "i",
     "yi", "ye", "g", "u", "y"), strict=True))
_UK = _RU | {"г": "h", "ґ": "g", "и": "y", "є": "ie", "ї": "i", "й": "i", "ю": "iu", "я": "ia"}
# В начале слова украинские буквы пишутся иначе.
_UK_FIRST = {"є": "ye", "ї": "yi", "й": "y", "ю": "yu", "я": "ya"}


def needs_name(name: str) -> bool:
    """Кириллицу заказчик не прочитает: такому названию нужно испанское."""
    return bool(_CYRILLIC.search(name))


def latin(name: str, lang) -> str:
    """«Олена Щербак» → «Olena Shcherbak»: кириллицу заказчик не прочитает."""
    if not _CYRILLIC.search(name):
        return name
    uk = lang == Lang.uk
    table = _UK if uk else _RU
    out: list[str] = []
    for i, ch in enumerate(name):
        low = ch.lower()
        start = i == 0 or not (name[i - 1].isalpha() or name[i - 1] in "'’ʼ")
        if uk and ch in "'’ʼ" and i and _CYRILLIC.match(name[i - 1]):
            continue  # апостроф внутри слова латиницей не пишется
        new = (_UK_FIRST.get(low) if uk and start else None) or table.get(low, low)
        if ch != low:
            after = name[i + 1:i + 2]
            new = new.upper() if after.isalpha() and after.isupper() else new.capitalize()
        out.append(new)
    return "".join(out)


def key_of(name: str) -> str:
    """Один и тот же перевод для «Полив», «полив » и «ПОЛИВ»."""
    return " ".join(name.split()).casefold()


_SUGGESTED = {key_of(ru): es for es, words in _JOBS.items() for ru in words}


class _Names:
    """Испанские названия одного отчёта и список того, что пришлось переводить."""

    def __init__(self, db: Session):
        self.saved = {row.source: row.es for row in db.query(EsName) if row.es}
        self.asked: dict[str, dict] = {}

    def es(self, name: str, job: bool = False) -> str:
        if not _CYRILLIC.search(name):
            return name
        key = key_of(name)
        saved = self.saved.get(key)
        found = saved or (_SUGGESTED.get(key) if job else None)
        row = self.asked.setdefault(key, {"source": " ".join(name.split()),
                                          "es": found or "", "saved": bool(saved)})
        if found and not row["es"]:  # то же название уже встречалось как поле
            row["es"] = found
        return row["es"] or name


def _missing(db: Session, client_id: int, start: date, end: date, owners: dict) -> list[dict]:
    """Дни, где людей на работу этого заказчика поставили, а часы не записали."""
    last = min(end, today_local())
    if start > last:
        return []
    days: dict[date, set[int]] = {}
    for row in without_hours(db, start, last):
        found = {owners[i] for i in fields_of(None, None, row.task) if i in owners}
        if (found.pop() if len(found) == 1 else row.task.client_id) == client_id:
            days.setdefault(row.work_date, set()).add(row.user_id)
    return [{"date": d, "people": len(days[d])} for d in sorted(days)]


def build(db: Session, client_id: int, start: date, end: date) -> dict | None:
    """Дни заказчика за даты: работы, поля, люди, часы. None — такого заказчика нет."""
    client = db.get(Client, client_id)
    if not client:
        return None
    owners, field_name = field_clients(db), field_names(db)
    entries = [
        e for e in db.query(WorkEntry)
        .filter(WorkEntry.hours > 0, WorkEntry.work_date >= start, WorkEntry.work_date <= end)
        .options(selectinload(WorkEntry.task).selectinload(Task.locations),
                 selectinload(WorkEntry.user))
        .order_by(WorkEntry.work_date, WorkEntry.id)
        if client_of(e, owners) == client_id
    ]
    names = _Names(db)
    client_es = names.es(client.name)

    days: dict[date, dict[tuple, dict]] = {}
    jobs: set[str] = set()
    places: set[str] = set()
    for e in entries:
        ids = tuple(i for i in entry_fields(e) if i in field_name)
        title = names.es(e.task.title, job=True)
        spots = [names.es(field_name[i]) for i in ids] or [NO_FIELD]
        jobs.add(title)
        places.update(spots)
        # Одна и та же работа на тех же полях — одна строка дня, хоть бы и из двух заданий.
        job = days.setdefault(e.work_date, {}).setdefault(
            (key_of(e.task.title), ids), {"title": title, "place": ", ".join(spots), "people": {}})
        person = job["people"].setdefault(e.user_id, {"user": e.user, "hours": Decimal(0)})
        person["hours"] += e.hours

    def job_row(job: dict) -> dict:
        workers = sorted(
            ((latin(p["user"].name, p["user"].lang), p["hours"], user_id)
             for user_id, p in job["people"].items()),
            key=lambda w: (w[0].casefold(), w[2]))
        return {
            "title": job["title"], "place": job["place"], "people": len(job["people"]),
            "hours": sum((w[1] for w in workers), Decimal(0)),
            "workers": [(name, hours) for name, hours, _ in workers],
        }

    rows = []
    for day in sorted(days):
        found = sorted(days[day].values(), key=lambda j: (j["title"].casefold(), j["place"]))
        day_jobs = [job_row(j) for j in found]
        rows.append({
            "date": day,
            "people": len({user_id for j in found for user_id in j["people"]}),
            "hours": sum((j["hours"] for j in day_jobs), Decimal(0)),
            "jobs": day_jobs,
        })
    return {
        "client": {"id": client.id, "name": client.name},
        "client_es": client_es,
        "start": start, "end": end,
        "jobs": sorted(jobs, key=str.casefold),
        "places": sorted(places, key=str.casefold),
        "days": rows,
        "total": sum((d["hours"] for d in rows), Decimal(0)),
        "names": list(names.asked.values()),
        "missing": _missing(db, client_id, start, end, owners),
    }


# ---------- слова отчёта: всегда по-испански, на каком бы языке ни был руководитель ----------

def _day_month(d: date, year: bool) -> str:
    return f"{d.day} de {MONTHS[d.month - 1]}" + (f" de {d.year}" if year else "")


def period_es(start: date, end: date) -> str:
    if start == end:
        return _day_month(start, True)
    if (start.year, start.month) == (end.year, end.month):
        first = str(start.day)
    else:
        first = _day_month(start, start.year != end.year)
    return f"Del {first} al {_day_month(end, True)}"


def day_es(report: dict, d: date) -> str:
    year = report["start"].year != report["end"].year
    return f"{WEEKDAYS[d.weekday()]} {_day_month(d, year)}"


def people_es(n: int) -> str:
    return "1 persona" if n == 1 else f"{n} personas"


def total_es(hours: Decimal) -> str:
    return "Total: " + ("1 hora" if hours == 1 else f"{fmt_number(hours)} horas")


def workers_es(job: dict) -> str:
    return ", ".join(f"{name} {fmt_number(hours)} h" for name, hours in job["workers"])


def job_es(job: dict, day: dict) -> str:
    """Строка работы; люди и часы у неё свои, только когда работ в этот день несколько."""
    line = f"{job['title']} ({job['place']})"
    if len(day["jobs"]) > 1:
        line += f": {people_es(job['people'])}, {fmt_number(job['hours'])} h"
    return line


def as_text(report: dict) -> str:
    """Сообщение заказчику. Пусто — часов за эти даты нет."""
    if not report["days"]:
        return ""
    out = [
        "Informe de trabajo",
        f"Cliente: {report['client_es']}",
        period_es(report["start"], report["end"]),
        "",
        "Trabajos: " + ", ".join(report["jobs"]),
        "Parcelas: " + " · ".join(report["places"]),
    ]
    for day in report["days"]:
        out += ["", f"{day_es(report, day['date'])} — {people_es(day['people'])}, {fmt_number(day['hours'])} h"]
        for job in day["jobs"]:
            out += [f"• {job_es(job, day)}", "   " + workers_es(job)]
    out += ["", total_es(report["total"])]
    return "\n".join(out)


def digest(text: str) -> str:
    """Отпечаток того, что человек видел: PDF уходит, только если это не изменилось."""
    return hashlib.sha256(text.encode()).hexdigest()


def save_name(db: Session, actor_id: int, source: str, es: str, only_new: bool = False) -> None:
    """Запомнить испанское название. Пустое — забыть (строка остаётся пустой).

    only_new — это подсказка приложения, а не набранное: уже записанное она не трогает.
    """
    key, es = key_of(source), " ".join(es.split())
    lock_writes(db)
    row = db.query(EsName).filter(EsName.source == key).first()
    old = (row.es if row else "") or ""
    if old == es or (only_new and old):
        return
    if row is None:
        row = EsName(source=key, es=es)
        db.add(row)
        db.flush()
    else:
        row.es = es
    log_change(db, actor_id=actor_id, entity="es_names", entity_id=row.id, field="es",
               old_value=old or None, new_value=es or None, reason=" ".join(source.split()))
    db.commit()
