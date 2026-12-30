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

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
    field_validator,
    model_validator,
)

Ref = Annotated[int, Field(strict=True, ge=-2**31, le=2**31)]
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
    clear: list[Literal["note", "start", "end", "field"]] = []  # убрать записанное
    job: Ref | None = None
    title: Text | None = None
    note: Text | None = None
    start: date | None = None
    end: date | None = None
    client: Ref | None = None
    field: Ref | None = None
    fields: People = []  # несколько полей сразу
    done: bool | None = None


class JobDelete(_Strict):
    type: Literal["job_delete"]
    job: Ref | None = None


class JobKeep(_Strict):
    """«Ещё не закончили» — ответ на вопрос приложения о работе."""
    type: Literal["job_keep"]
    job: Ref | None = None


class ClientNew(_Strict):
    type: Literal["client_new"]
    ref: Ref
    name: Text | None = None
    note: Text | None = None


class ClientEdit(_Strict):
    type: Literal["client_edit"]
    clear: list[Literal["note"]] = []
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
    clear: list[Literal["note", "address"]] = []
    field: Ref | None = None
    name: Text | None = None
    note: Text | None = None
    address: Text | None = None


class FieldDelete(_Strict):
    type: Literal["field_delete"]
    field: Ref | None = None


class VoiceDelete(_Strict):
    """Голосовое «как проехать»; записать его можно только в карточке поля."""
    type: Literal["voice_delete"]
    field: Ref | None = None


class EsName(_Strict):
    """Как название пишется в отчёте заказчику."""
    type: Literal["es_name"]
    job: Ref | None = None
    field: Ref | None = None
    client: Ref | None = None
    es: Annotated[str, Field(min_length=1, max_length=200)] | None = None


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


class PersonBack(_Strict):
    type: Literal["person_back"]
    person: Ref | None = None


class InviteCancel(_Strict):
    type: Literal["invite_cancel"]
    person: Ref | None = None


class TelegramOff(_Strict):
    type: Literal["telegram_off"]
    person: Ref | None = None


class ItemNew(_Strict):
    type: Literal["item_new"]
    ref: Ref
    name: Text | None = None
    qty: Qty | None = None
    note: Text | None = None


class ItemEdit(_Strict):
    type: Literal["item_edit"]
    clear: list[Literal["note"]] = []
    item: Ref | None = None
    name: Text | None = None
    note: Text | None = None


class ItemDelete(_Strict):
    type: Literal["item_delete"]
    item: Ref | None = None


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


class RecalcZero(_Crew):
    """Часы, записанные по 0 €, — по ставке их дней."""
    type: Literal["recalc_zero"]


class MarkPaid(_Crew):
    """Старый расчёт закрыт, а отметки «Выплачено» нет."""
    type: Literal["mark_paid"]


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
    | WriteOff | Advance | Pay | CancelMoney | WeekStart
    | JobDelete | JobKeep | FieldDelete | VoiceDelete | EsName | PersonBack | InviteCancel
    | TelegramOff | ItemDelete | RecalcZero | MarkPaid | Announce,
    Field(discriminator="type")]

Kind = Literal["person", "job", "item", "client", "field"]


class Unknown(_Strict):
    """Имя, которое подходит двум или ни одному."""
    ref: Ref
    kind: Kind
    heard: Annotated[str, Field(max_length=200)] = ""
    options: Annotated[list[Ref], Field(max_length=100)] = []


Screen = Literal[
    "today", "day", "jobs", "job", "money", "person", "people", "invite", "clients", "client",
    "client_report", "inventory", "item", "payments", "reports", "changes"]


class Open(_Strict):
    """Экран под ответом: кнопка, а не переход."""
    screen: Screen
    id: Ref | None = None
    day: date | None = None    # day, money, person — день или любой день недели; начало отчёта
    until: date | None = None  # конец отчёта заказчику


class About(_Strict):
    kind: Kind
    id: Ref


class Answer(_Strict):
    """Ответ на вопрос. Числа в text сверяет facts, строки под ответом — из запроса show."""
    text: Annotated[str, Field(min_length=1, max_length=2000)]
    about: Annotated[list[About], Field(max_length=20)] = []
    show: int | None = None
    open: Open | None = None

    @field_validator("open", mode="before")
    @classmethod
    def _no_such_screen(cls, value):
        """Экрана нет — нет и кнопки: сам ответ из-за неё не выбрасываем."""
        try:
            return Open.model_validate(value)
        except ValidationError:
            return None


Ids = dict[Kind, Annotated[list[Ref], Field(max_length=1000)]]


class Draft(_Strict):
    commands: Annotated[list[Command], Field(max_length=60)] = []
    unknown: Annotated[list[Unknown], Field(max_length=20)] = []
    unclear: bool = False
    # Кого команды взяли из данных приложения, а не из слов («всем, кто вчера работал»).
    found: Ids = {}
    # Кого человек уже выбрал в ответ на вопрос.
    sure: Ids = {}
    answer: Answer | None = None

    @model_validator(mode="before")
    @classmethod
    def _beside(cls, data):
        """show и open модель нередко кладёт рядом с answer, а не внутрь; рядом с командами — пустой answer."""
        if not isinstance(data, dict) or not isinstance(data.get("answer"), dict):
            return data
        beside = {k: data[k] for k in ("show", "open") if k in data}
        rest = {k: v for k, v in data.items() if k not in beside and k != "answer"}
        answer = beside | data["answer"]
        if data.get("commands") and not answer.get("text") and not answer.get("open"):
            return rest
        return rest | {"answer": answer}


_draft = TypeAdapter(Draft)


def read(raw: str) -> Draft | None:
    """Ответ модели → Draft; не разобрать — None (приложение попросит сказать ещё раз)."""
    return parse(raw)[0]


def parse(raw: str) -> tuple[Draft | None, str]:
    """(Draft, "") или (None, что в ответе не так — чтобы модель исправила)."""
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip())
    try:
        draft = _draft.validate_python(json.loads(text, parse_float=Decimal))
    except ValidationError as err:
        return None, "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}"
                               for e in err.errors(include_input=False)[:3])
    except (ValueError, RecursionError):
        return None, "this is not one JSON object"
    # Отрицательный номер значит ровно одно: иначе человек ответил бы не на тот вопрос.
    refs = [u.ref for u in draft.unknown]
    refs += [c.ref for c in draft.commands if hasattr(c, "ref")]
    if any(r >= 0 for r in refs):
        return None, "ref must be negative"
    if len(set(refs)) != len(refs):
        return None, "one negative number is used for two things"
    return draft, ""
