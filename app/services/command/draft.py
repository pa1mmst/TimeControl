"""Что предложила модель, в строгом виде. Лишнее поле, чужой тип или мусор — отказ целиком.

Номер (Ref) — id из списка, который модели дали. Отрицательный — то, чего в списке нет:
новая запись из этой же фразы (поле ref у *_new) или непонятое имя (unknown), о котором
приложение спросит. Чего человек не сказал, того в команде нет: не ноль и не пустая строка.
"""
import json
import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, model_validator

Ref = Annotated[int, Field(strict=True)]
Text = Annotated[str, Field(min_length=1, max_length=1000)]
Number = Annotated[Decimal, Field(ge=0, max_digits=9, decimal_places=2)]
Qty = Annotated[int, Field(strict=True, ge=1, le=100_000)]
People = Annotated[list[Ref], Field(max_length=500)]
Lang = Literal["ru", "uk", "es"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="before")
    @classmethod
    def _not_said(cls, data):
        """"note":"" модель пишет вместо «не сказали»; фразу из-за этого не выбрасываем."""
        return {k: v for k, v in data.items() if v != ""} if isinstance(data, dict) else data


class _Crew(_Strict):
    people: People = []
    everyone: bool = False
    # «except» — слово Python, в коде — but
    but: People = Field(default=[], alias="except")


class Hours(_Crew):
    type: Literal["hours"]
    job: Ref | None = None
    day: date | None = None
    hours: Number | None = None


class Assign(_Crew):
    type: Literal["assign"]
    job: Ref | None = None
    title: Text | None = None
    client: Ref | None = None
    field: Ref | None = None
    day: date | None = None


class Unassign(_Crew):
    type: Literal["unassign"]
    job: Ref | None = None
    day: date | None = None


class Repeat(_Strict):
    type: Literal["repeat"]
    job: Ref | None = None
    day: date | None = None


class JobEdit(_Strict):
    type: Literal["job_edit"]
    job: Ref | None = None
    title: Text | None = None
    note: Text | None = None
    start: date | None = None
    end: date | None = None
    client: Ref | None = None
    field: Ref | None = None
    done: bool | None = None


class ClientNew(_Strict):
    type: Literal["client_new"]
    ref: Ref
    name: Text | None = None
    note: Text | None = None


class ClientEdit(_Strict):
    type: Literal["client_edit"]
    client: Ref | None = None
    name: Text | None = None
    note: Text | None = None


class FieldNew(_Strict):
    type: Literal["field_new"]
    ref: Ref
    client: Ref | None = None
    name: Text | None = None
    note: Text | None = None


class FieldEdit(_Strict):
    type: Literal["field_edit"]
    field: Ref | None = None
    name: Text | None = None
    note: Text | None = None


class PersonNew(_Strict):
    type: Literal["person_new"]
    ref: Ref
    name: Text | None = None
    phone: Text | None = None
    rate: Number | None = None
    lang: Lang | None = None
    manager: bool | None = None


class PersonEdit(_Strict):
    type: Literal["person_edit"]
    person: Ref | None = None
    name: Text | None = None
    phone: Text | None = None
    rate: Number | None = None
    rate_from: date | None = None
    lang: Lang | None = None
    manager: bool | None = None


class PersonOff(_Strict):
    type: Literal["person_off"]
    person: Ref | None = None


class ItemNew(_Strict):
    type: Literal["item_new"]
    ref: Ref
    name: Text | None = None
    qty: Qty | None = None
    note: Text | None = None


class ItemEdit(_Strict):
    type: Literal["item_edit"]
    item: Ref | None = None
    name: Text | None = None
    note: Text | None = None


class Give(_Crew):
    type: Literal["give"]
    item: Ref | None = None
    qty: Qty | None = None
    giver: Ref | None = None  # от кого передают; не сказали — со склада


class Return(_Crew):
    type: Literal["return"]
    item: Ref | None = None
    qty: Qty | None = None


class Restock(_Strict):
    type: Literal["restock"]
    item: Ref | None = None
    qty: Qty | None = None


class WriteOff(_Strict):
    type: Literal["write_off"]
    item: Ref | None = None
    qty: Qty | None = None
    person: Ref | None = None


class Advance(_Crew):
    type: Literal["advance"]
    amount: Number | None = None
    day: date | None = None


class Pay(_Crew):
    type: Literal["pay"]
    amount: Number | None = None
    all: bool = False             # «всё, что должны»; ни суммы, ни «всё» — спросить
    week: date | None = None      # любой день недели, за которую платят; None — весь долг


class CancelMoney(_Strict):
    type: Literal["cancel_money"]
    person: Ref | None = None
    kind: Literal["advance", "payout"] | None = None
    amount: Number | None = None
    day: date | None = None


class Announce(_Strict):
    type: Literal["announce"]
    to: Literal["all", "job", "person"] | None = None
    job: Ref | None = None
    person: Ref | None = None
    text: Text | None = None      # само объявление словами руководителя


class WeekStart(_Strict):
    type: Literal["week_start"]
    weekday: Annotated[int, Field(strict=True, ge=0, le=6)]


Command = Annotated[
    Hours | Assign | Unassign | Repeat | JobEdit | ClientNew | ClientEdit | FieldNew | FieldEdit
    | PersonNew | PersonEdit | PersonOff | ItemNew | ItemEdit | Give | Return | Restock
    | WriteOff | Advance | Pay | CancelMoney | WeekStart | Announce,
    Field(discriminator="type")]

Kind = Literal["person", "job", "item", "client", "field"]


class Unknown(_Strict):
    """Имя, которое подходит двум или ни одному."""
    ref: Ref
    kind: Kind
    heard: Annotated[str, Field(max_length=200)] = ""
    options: Annotated[list[Ref], Field(max_length=100)] = []


class Draft(_Strict):
    commands: Annotated[list[Command], Field(max_length=20)] = []
    unknown: Annotated[list[Unknown], Field(max_length=20)] = []
    unclear: bool = False


_draft = TypeAdapter(Draft)


def read(raw: str) -> Draft | None:
    """Ответ модели → Draft; не разобрать — None (приложение попросит сказать ещё раз)."""
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip())
    try:
        draft = _draft.validate_python(json.loads(text, parse_float=Decimal))
    except (ValueError, ValidationError, RecursionError):
        return None
    # Отрицательный номер значит ровно одно: иначе человек ответил бы не на тот вопрос.
    refs = [u.ref for u in draft.unknown]
    refs += [c.ref for c in draft.commands if hasattr(c, "ref")]
    if any(r >= 0 for r in refs) or len(set(refs)) != len(refs):
        return None
    return draft
