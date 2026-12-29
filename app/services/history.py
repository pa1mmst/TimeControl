"""
«Кто что менял» (доска #50, аудит #41, находка 16): журнал изменений словами.

Строка — кто, когда, что (`what`) и подробность (`detail`: было → стало, причина).
Тексты — на языке смотрящего (app/i18n, ключи log_*), значения в журнале от языка не
зависят. Только чтение.

Вещи и поля удаляются, а SQLite выдаёт их id заново: имя удалённого берётся из строки
«deleted» того же id, записанной позже, а не из того, что сейчас лежит под этим id.
"""
import re
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bot.i18n import fmt_date, fmt_money, fmt_number, t_plain
from app.models import (
    Advance,
    AuditLog,
    Client,
    InventoryItem,
    Location,
    Payout,
    Task,
    User,
    WorkEntry,
)
from app.tz import TZ

PAGE = 50
_PLACE_REASON = re.compile(r"user=(\d+) date=(\d{4}-\d{2}-\d{2})")
_LONG = 80  # описание и заметки показываем началом
# Язык называется сам на себя — переводить нечего.
_LANGS = {"ru": "Русский", "uk": "Українська", "es": "Español"}


class _Reader:
    """Одна страница журнала: имена читаются по разу и по мере надобности."""

    def __init__(self, db: Session, lang):
        self.db = db
        self.lang = lang
        self._seen: dict[tuple, object] = {}

    def t(self, key: str, **kwargs) -> str:
        return t_plain(self.lang, key, **kwargs)

    def get(self, model, record_id):
        key = (model, record_id)
        if key not in self._seen:
            self._seen[key] = self.db.get(model, record_id)
        return self._seen[key]

    def user(self, user_id) -> str:
        u = self.get(User, user_id)
        return u.name if u else f"#{user_id}"

    def job(self, task_id) -> str:
        task = self.get(Task, task_id)
        return task.title if task else f"#{task_id}"

    def client(self, client_id) -> str:
        c = self.get(Client, client_id)
        return c.name if c else f"#{client_id}"

    def deletable(self, row: AuditLog, model) -> str:
        """Имя вещи или поля на момент этой строки."""
        gone = self.db.scalar(
            select(AuditLog.old_value)
            .where(AuditLog.entity == row.entity, AuditLog.entity_id == row.entity_id,
                   AuditLog.field == "deleted", AuditLog.id >= row.id)
            .order_by(AuditLog.id).limit(1))
        if gone is not None:
            return gone.rsplit(" ×", 1)[0] if model is InventoryItem else gone
        record = self.get(model, row.entity_id)
        return record.name if record else f"#{row.entity_id}"

    def value(self, text: str | None) -> str:
        """Значение из журнала: число и дата — как в приложении."""
        if text is None or text == "":
            return "—"
        if text in ("True", "False"):
            return self.t("log_yes" if text == "True" else "log_no")
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            return fmt_date(self.lang, date.fromisoformat(text))
        if len(text) > _LONG:
            return text[:_LONG] + "…"
        return text

    def number(self, text: str | None) -> str:
        try:
            return fmt_number(Decimal(text))
        except (InvalidOperation, TypeError):
            return "—"

    def money(self, text: str | None) -> str:
        try:
            return fmt_money(self.lang, Decimal(text))
        except (InvalidOperation, TypeError):
            return "—"

    def change(self, row: AuditLog, shown=None) -> str:
        shown = shown or self.value
        return f"{shown(row.old_value)} → {shown(row.new_value)}"


# ---------- по видам записей: (что, подробность) ----------

def _hours(r: _Reader, row: AuditLog):
    entry = r.get(WorkEntry, row.entity_id)
    if entry is None:
        return r.t("log_other"), r.change(row)
    who = {"name": r.user(entry.user_id), "date": entry.work_date, "job": r.job(entry.task_id)}
    if row.field == "rate_snapshot":
        return r.t("log_hours_repriced", **who), r.change(row, r.money)
    detail = r.t("log_hours_value", old=r.number(row.old_value), new=r.number(row.new_value))
    if row.reason:
        detail += f" · {row.reason}"
    return r.t("log_hours", **who), detail


def _people(r: _Reader, row: AuditLog):
    name = r.user(row.entity_id)
    field, new = row.field, row.new_value
    if field == "created":
        return r.t("log_person_new", name=new or name), ""
    if field == "is_active":
        return r.t("log_person_back" if new == "True" else "log_person_off", name=name), ""
    if field == "tg_id":
        return r.t("log_tg_off" if new is None else "log_tg_on", name=name), ""
    if field == "invite":
        return r.t("log_invite" if new == "created" else "log_invite_off", name=name), ""
    if field == "hourly_rate":
        detail = r.change(row, r.money)
        if row.reason and row.reason.startswith("from "):
            since = date.fromisoformat(row.reason[5:])
            detail += " · " + r.t("log_since", date=since)
        return r.t("log_rate", name=name), detail
    if field == "is_manager":
        return r.t("log_person_manager", name=name), r.change(row)
    if field == "lang":
        # До доски #50 в журнал писалось «Lang.uk».
        return r.t("log_person", name=name), r.change(
            row, lambda v: _LANGS.get((v or "").removeprefix("Lang."), "—"))
    key = {"name": "log_person_name", "phone": "log_person_phone"}.get(field, "log_person")
    return r.t(key, name=name), r.change(row)


def _jobs(r: _Reader, row: AuditLog):
    job = r.job(row.entity_id)
    field, old, new = row.field, row.old_value, row.new_value
    if field == "created":
        return r.t("log_job_new", job=new or job), ""
    if field == "deleted":
        return r.t("log_job_deleted", job=old or job), ""
    if field == "status":
        key = {"done": "log_job_done", "cancelled": "log_job_cancelled"}.get(new)
        if key is None:
            key = "log_job_reopened" if old == "done" else "log_job_started"
        return r.t(key, job=job), ""
    if field == "keep_open":
        return r.t("log_job_kept", job=job), ""
    if field == "client_id":
        return r.t("log_job_client", job=job), r.change(row, lambda v: r.client(int(v)))
    key = {"title": "log_job_title", "description": "log_job_descr",
           "date_start": "log_job_start", "date_end": "log_job_end",
           "locations": "log_job_fields"}.get(field, "log_job")
    return r.t(key, job=job), r.change(row)


def _clients(r: _Reader, row: AuditLog):
    name = r.client(row.entity_id)
    if row.field == "created":
        return r.t("log_client_new", name=row.new_value or name), ""
    return r.t("log_client", name=name), r.change(row)


def _locations(r: _Reader, row: AuditLog):
    name = r.deletable(row, Location)
    if row.field == "created":
        return r.t("log_field_new", name=row.new_value or name), ""
    if row.field == "deleted":
        return r.t("log_field_deleted", name=row.old_value or name), ""
    key = {"lat": "log_field_point", "lon": "log_field_point", "note": "log_field_note",
           "place": "log_field_auto", "crop": "log_field_auto",
           "voice": "log_field_voice"}.get(row.field)
    if row.field == "voice" and row.new_value is None:
        key = "log_field_voice_off"
    if key in ("log_field_point", "log_field_auto", "log_field_voice", "log_field_voice_off"):
        # координаты и ключи культуры человеку ничего не говорят
        return r.t(key, name=name), ""
    return r.t(key or "log_field", name=name), r.change(row)


def _advances(r: _Reader, row: AuditLog):
    advance = r.get(Advance, row.entity_id)
    name = r.user(advance.user_id) if advance else "?"
    if row.field == "created":
        return r.t("log_advance", name=name), r.money(row.new_value)
    if row.field == "cancelled":
        return r.t("log_advance_cancelled", name=name), r.money(row.old_value)
    shown = r.money if row.field == "amount" else None
    detail = r.change(row, shown)
    if row.reason:
        detail += f" · {row.reason}"
    return r.t("log_advance_changed", name=name), detail


def _payouts(r: _Reader, row: AuditLog):
    payout = r.get(Payout, row.entity_id)
    name = r.user(payout.user_id) if payout else "?"
    if row.field == "payment":
        return r.t("log_paid", name=name), r.money(row.new_value)
    if row.field == "cancelled":
        return r.t("log_paid_cancelled", name=name), r.money(row.old_value)
    if row.field == "status":
        key = "log_paid_mark" if row.new_value == "paid" else "log_paid_unmark"
        return r.t(key, name=name), r.money(str(payout.net)) if payout else ""
    return r.t("log_payout_fixed", name=name), r.change(row, r.money)


def _inventory(r: _Reader, row: AuditLog):
    item = r.deletable(row, InventoryItem)
    old, new = row.old_value, row.new_value

    def side(v):
        return r.t("log_stock") if v == "stock" else r.value(v)

    if row.field == "created":
        return r.t("log_item_new", item=item), r.value(new)
    if row.field == "deleted":
        return r.t("log_item_deleted", item=item), r.value(old)
    if row.field == "write_off":
        return r.t("log_item_written_off", item=item), side((old or "").replace("stock ×", ""))
    if row.field == "restock":
        return r.t("log_item_restock", item=item), r.value(new)
    if row.field in ("give", "return"):
        key = "log_item_give" if row.field == "give" else "log_item_return"
        return r.t(key, item=item), f"{side(old)} → {side(new)}"
    return r.t("log_item", item=item), r.change(row)


def _settings(r: _Reader, row: AuditLog):
    days = r.t("log_weekdays").split(",")

    def day(v):
        return days[int(v)] if v and v.isdigit() and int(v) < len(days) else "—"

    return r.t("log_week_start"), r.change(row, day)


# Точка пишется в журнал двумя полями, место с культурой тоже: человеку это одна строка.
_FIELD_PAIRS = {"lat": "point", "lon": "point", "place": "auto", "crop": "auto"}

def _es_names(r: _Reader, row: AuditLog):
    return r.t("log_es_name", name=row.reason or "—"), r.change(row)


_KINDS = {
    "es_names": _es_names,
    "work_entries": _hours, "users": _people, "tasks": _jobs, "clients": _clients,
    "locations": _locations, "advances": _advances, "payouts": _payouts,
    "inventory": _inventory, "settings": _settings,
}


def _local(stamp: datetime) -> datetime:
    return stamp.replace(tzinfo=UTC).astimezone(TZ)


def changes(db: Session, lang, *, before: int | None = None, limit: int = PAGE) -> dict:
    """Страница журнала, новое сверху. next — с чего читать дальше, None — всё."""
    q = select(AuditLog).order_by(AuditLog.id.desc()).limit(limit + 1)
    if before is not None:
        q = q.where(AuditLog.id < before)
    rows = db.scalars(q).all()
    more, rows = len(rows) > limit, rows[:limit]

    r = _Reader(db, lang)
    items: list[dict] = []
    places: dict[tuple, dict] = {}  # расстановка: одно действие — одна строка
    paired: set[tuple] = set()  # то же с точкой и описанием поля (доска #55)
    for row in rows:
        stamp = _local(row.created_at)
        if row.entity == "locations" and row.field in _FIELD_PAIRS:
            pair = (row.actor_id, row.entity_id, _FIELD_PAIRS[row.field], f"{stamp:%Y%m%d%H%M}")
            if pair in paired:
                continue
            paired.add(pair)
        item = {
            "id": row.id,
            "who": r.user(row.actor_id),
            "when": f"{fmt_date(lang, stamp.date())}, {stamp:%H:%M}",
            "what": "",
            "detail": "",
        }
        if row.entity == "day_assignments":
            found = _PLACE_REASON.fullmatch(row.reason or "")
            if found:
                off = row.new_value is None
                task_id = int(row.old_value if off else row.new_value)
                day = date.fromisoformat(found[2])
                key = (row.actor_id, day, task_id, off, f"{stamp:%Y%m%d%H%M}")
                name = r.user(int(found[1]))
                if key in places:
                    places[key]["detail"] = f"{name}, {places[key]['detail']}"
                    continue
                item["what"] = r.t("log_unplaced" if off else "log_placed",
                                   job=r.job(task_id), date=day)
                item["detail"] = name
                places[key] = item
            else:
                item["what"] = r.t("log_other")
        elif row.entity in _KINDS:
            item["what"], item["detail"] = _KINDS[row.entity](r, row)
        else:
            item["what"], item["detail"] = r.t("log_other"), r.change(row)
        items.append(item)
    return {"items": items, "next": rows[-1].id if more else None}
