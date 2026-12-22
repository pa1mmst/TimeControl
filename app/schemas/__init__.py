"""
Pydantic-схемы: формат данных, которые API принимает и отдаёт.
Отделены от models.py: модели — это база данных, схемы — это "анкеты"
для входящих и исходящих запросов.
"""
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.models import Lang, PayoutStatus, TaskStatus

# ---------- Сотрудники ----------

class UserCreate(BaseModel):
    """Что руководитель заполняет при создании сотрудника."""
    name: str
    phone: str | None = None
    lang: Lang = Lang.ru
    hourly_rate: Decimal = Decimal(0)
    is_manager: bool = False


class UserUpdate(BaseModel):
    """Все поля необязательные: меняем только то, что прислали."""
    name: str | None = None
    phone: str | None = None
    lang: Lang | None = None
    hourly_rate: Decimal | None = None
    is_manager: bool | None = None
    is_active: bool | None = None


class UserOut(BaseModel):
    """Что API отдаёт наружу."""
    model_config = ConfigDict(from_attributes=True)  # позволяет отдавать объекты SQLAlchemy

    id: int
    tg_id: int | None
    name: str
    phone: str | None
    lang: Lang
    hourly_rate: Decimal
    is_manager: bool
    is_active: bool
    created_at: datetime
    # joined (вошёл) | invited | expired | none — считает роутер (доска #24)
    invite_state: str = "none"


class InviteRequest(BaseModel):
    renew: bool = False  # выпустить новую ссылку вместо действующей


class InviteOut(BaseModel):
    link: str
    qr: str            # картинка QR-кода (data:image/svg+xml)
    message: str       # текст приглашения на языке человека, без ссылки
    phone: str
    phone_intl: str    # цифры с кодом страны для wa.me и sms:, "" — кода нет
    valid_until: date


# ---------- Заказчики ----------

class ClientCreate(BaseModel):
    name: str
    notes: str | None = None


class ClientUpdate(BaseModel):
    name: str | None = None
    notes: str | None = None
    is_active: bool | None = None


class LocationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    client_id: int
    name: str
    address: str | None
    map_url: str | None
    lat: float | None
    lon: float | None


class ClientOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    notes: str | None
    is_active: bool
    locations: list[LocationOut] = []


# ---------- Локации ----------

def _blank_to_none(value: str | None) -> str | None:
    return (value or "").strip() or None


def _web_url(value: str | None) -> str | None:
    """Ссылка на карту открывается у работника одним касанием — только http(s)."""
    value = _blank_to_none(value)
    if value is not None and not value.lower().startswith(("http://", "https://")):
        raise ValueError("map_url: only http(s) links")
    return value


Address = Annotated[str | None, AfterValidator(_blank_to_none)]
MapUrl = Annotated[str | None, AfterValidator(_web_url)]


class LocationCreate(BaseModel):
    name: str
    address: Address = None
    map_url: MapUrl = None
    lat: float | None = None
    lon: float | None = None


class LocationUpdate(BaseModel):
    name: str | None = None
    address: Address = None
    map_url: MapUrl = None
    lat: float | None = None
    lon: float | None = None


# ---------- Задания (модуль 4) ----------

class UserShort(BaseModel):
    """Короткая карточка человека для вложенных списков."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str


class TaskCreate(BaseModel):
    title: str
    description: str | None = None
    client_id: int
    # Список id локаций этого заказчика. Может быть пустым:
    # локация не всегда важна (SPEC п.2).
    location_ids: list[int] = []
    date_start: date | None = None
    date_end: date | None = None
    # Необязательно: если прислать "active" — задание сразу публикуется.
    # Не прислали — создаётся черновиком (старое поведение).
    status: TaskStatus | None = None
    created_by: int  # временно вручную; после авторизации возьмётся из Telegram


class TaskUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    status: TaskStatus | None = None
    date_start: date | None = None
    date_end: date | None = None
    # Если прислать список — состав локаций полностью заменится на него
    location_ids: list[int] | None = None


class AssignmentCreate(BaseModel):
    user_id: int


class AssignmentUpdate(BaseModel):
    """Перемещение человека: в группу (id) или в одиночки (null)."""
    group_id: int | None = None


class GroupCreate(BaseModel):
    reporter_id: int          # учётчик — должен быть назначен на задание
    member_ids: list[int] = []  # участники; учётчик добавится сам


class AssignmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user: UserShort
    group_id: int | None


class GroupOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    reporter: UserShort


class WorkerOut(BaseModel):
    """Сотрудник на задании — для дашборда руководителя."""
    user_id: int
    name: str
    is_reporter: bool = False


class TaskShortOut(BaseModel):
    """Для списка заданий."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    status: TaskStatus
    client_id: int
    date_start: date | None
    date_end: date | None
    # Дашборд руководителя: заполняются в list_tasks, дефолты —
    # чтобы не ломать других потребителей /api/tasks.
    client_name: str | None = None
    location_names: list[str] = []
    workers: list[WorkerOut] = []
    hours_today: Decimal = Decimal(0)


class TaskOut(BaseModel):
    """Полная карточка задания."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    description: str | None
    status: TaskStatus
    client_id: int
    date_start: date | None
    date_end: date | None
    created_by: int
    locations: list[LocationOut] = []
    groups: list[GroupOut] = []
    assignments: list[AssignmentOut] = []


# ---------- Модуль 8: авансы, выплаты, инвентарь ----------

class AdvanceCreate(BaseModel):
    user_id: int
    amount: Decimal
    date: date
    comment: str | None = None
    created_by: int


class AdvanceUpdate(BaseModel):
    """Исправление аванса. Деньги не удаляются — только правка с аудитом."""
    amount: Decimal | None = None
    comment: str | None = None
    actor_id: int
    reason: str | None = None


class AdvanceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    amount: Decimal
    date: date
    comment: str | None
    created_by: int


class PayrollRow(BaseModel):
    """Строка таблицы из SPEC п.17: Сотрудник | Часы | Начислено | Аванс | К выплате."""
    user_id: int
    name: str
    hours: Decimal
    gross: Decimal
    advances_total: Decimal
    net: Decimal


class OwedRow(BaseModel):
    """«Деньги»: сколько должны человеку сейчас (доска #11)."""
    user_id: int
    name: str
    is_active: bool
    rate: Decimal
    hours: Decimal            # часы открытого периода
    gross: Decimal            # начислено и ещё не рассчитано (с поправками)
    advances_total: Decimal   # авансы, ещё не учтённые в расчёте
    net: Decimal              # должны сейчас
    carried: Decimal          # из net: поправки задним числом к закрытым расчётам
    open: bool                # есть что закрывать


class OwedTotals(BaseModel):
    hours: Decimal
    gross: Decimal
    advances_total: Decimal
    net: Decimal
    carried: Decimal


class LastClose(BaseModel):
    date: date
    count: int
    net: Decimal


class UnpaidPayout(BaseModel):
    """Расчёт закрыт, деньги ещё не отданы."""
    user_id: int
    name: str
    date: date
    net: Decimal
    ids: list[int]


class OwedOut(BaseModel):
    period_start: date | None  # день после последнего расчёта; None — расчётов не было
    today: date
    rows: list[OwedRow]
    totals: OwedTotals
    last_close: LastClose | None
    unpaid: list[UnpaidPayout]


class PayrollClose(BaseModel):
    # period_start необязателен: расчёт закрывает всё, что должны по period_end
    # (поправки задним числом тоже). Если передан — проверяется пересечение.
    period_start: date | None = None
    period_end: date
    created_by: int | None = None
    # Что руководитель видел и подтвердил: {user_id: «должны сейчас»} по каждому,
    # кого закрываем. Если суммы или люди изменились — 409 err_close_stale.
    expected: dict[int, Annotated[Decimal, Field(max_digits=12, decimal_places=2)]] | None = None


Money = Annotated[Decimal, Field(max_digits=12, decimal_places=2)]


class PayrollPay(BaseModel):
    """«Выплатить»: сколько отдали каждому и сколько ему должны были на экране."""
    amounts: dict[int, Money]
    expected: dict[int, Money]
    week: date | None = None  # платят только эту неделю (её первый день)


class WeekStartIn(BaseModel):
    """С какого дня недели считаем расчёт: 0 — понедельник … 6 — воскресенье."""
    week_start: int = Field(ge=0, le=6)


class PayoutOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    period_start: date
    period_end: date
    gross: Decimal
    advances_total: Decimal
    net: Decimal
    status: PayoutStatus
    paid_at: datetime | None
    for_week: date | None = None


class PayoutStatusUpdate(BaseModel):
    status: PayoutStatus
    actor_id: int


class InventoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    qty: int = Field(default=1, ge=1, le=100_000)   # сколько штук купили
    holder_id: int | None = None   # null = на склад; иначе все штуки — этому человеку
    notes: str | None = None


class InventoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    notes: str | None = None


class InventoryGive(BaseModel):
    """Выдать / передать: каждому из user_ids по qty штук."""
    user_ids: list[int] = Field(min_length=1, max_length=500)
    qty: int = Field(default=1, ge=1, le=100_000)
    from_user_id: int | None = None   # null = со склада, иначе — от этого человека


class InventoryReturn(BaseModel):
    """На склад: от user_id (qty=null — всё, что у него) или от всех — только с all=true
    (пустой user_id сам по себе не значит «у всех»)."""
    user_id: int | None = None
    qty: int | None = Field(default=None, ge=1, le=100_000)
    all: bool = False


class InventoryQty(BaseModel):
    qty: int = Field(ge=1, le=100_000)


class InventoryWriteOff(BaseModel):
    qty: int = Field(ge=1, le=100_000)
    from_user_id: int | None = None   # null = со склада


class InventoryHolderOut(BaseModel):
    user_id: int
    name: str
    qty: int
    is_active: bool


class InventoryOut(BaseModel):
    id: int
    name: str
    notes: str | None
    stock: int          # на складе
    given: int          # у людей
    total: int          # всего
    holders: list[InventoryHolderOut]
