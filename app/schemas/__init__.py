"""
Pydantic-схемы: формат данных, которые API принимает и отдаёт.
Отделены от models.py: модели — это база данных, схемы — это "анкеты"
для входящих и исходящих запросов.
"""
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator
from pydantic_core import PydanticCustomError

from app.limits import MAX_AMOUNT, MAX_RATE
from app.models import Lang, PayoutStatus, TaskStatus
from app.services import geo

CENT = Decimal("0.01")

# ---------- Проверки значений (доска #42) ----------
# Тип ошибки — ключ из app/i18n: validation_error_handler отдаёт его текстом
# на языке человека (app/errors.py).


def _invalid(key: str, **params):
    raise PydanticCustomError(key, key, params)


def _required(value):
    """Поле можно не присылать, но прислать пустым (null) — нельзя."""
    if value is None:
        _invalid("err_field_required")
    return value


def _filled(value: str | None) -> str:
    value = _required(value).strip()
    if not value:
        _invalid("err_field_required")
    return value


def _rate(value: Decimal | None) -> Decimal:
    value = _required(value)
    if not 0 <= value <= MAX_RATE or value != value.quantize(CENT):
        _invalid("err_rate_range", max=int(MAX_RATE))
    return value


def _amount(value: Decimal | None) -> Decimal:
    value = _required(value)
    if not 0 < value <= MAX_AMOUNT or value != value.quantize(CENT):
        _invalid("err_amount_range", max=int(MAX_AMOUNT))
    return value


Name = Annotated[str, AfterValidator(_filled)]
NewName = Annotated[str | None, AfterValidator(_filled)]  # в правке: не прислали — не меняем
Rate = Annotated[Decimal, AfterValidator(_rate)]
Amount = Annotated[Decimal, AfterValidator(_amount)]

# Ключ отправки формы: повтор после потерянного ответа не создаёт вторую запись
# (доска #46, services/once).
RequestId = Annotated[str | None, Field(min_length=1, max_length=64)]


class Sendable(BaseModel):
    request_id: RequestId = None


# ---------- Сотрудники ----------

class UserCreate(Sendable):
    """Что руководитель заполняет при создании сотрудника."""
    name: Name
    phone: str | None = None
    lang: Lang = Lang.ru
    hourly_rate: Rate = Decimal(0)
    is_manager: bool = False
    # Номер как у отключённого: без этого флага сервер предложит вернуть его (доска #48)
    add_anyway: bool = False


class UserUpdate(BaseModel):
    """Все поля необязательные: меняем только то, что прислали."""
    name: NewName = None
    phone: str | None = None
    lang: Annotated[Lang | None, AfterValidator(_required)] = None
    hourly_rate: Annotated[Decimal | None, AfterValidator(_rate)] = None
    rate_from: date | None = None  # с какого дня новая ставка; не прислали — с сегодняшнего
    shown_on: date | None = None  # в какой день показали «ставка на все дни» (доска #78)
    is_manager: Annotated[bool | None, AfterValidator(_required)] = None
    is_active: Annotated[bool | None, AfterValidator(_required)] = None


class ZeroRateRecalc(BaseModel):
    """Что руководитель видел на экране, когда нажал «Пересчитать» (доска #44)."""
    hours: Decimal
    amount: Decimal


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
    # День отключения (доска #45): за дни до него часы ещё записываются.
    left_on: date | None = None
    repeated: bool = False  # эта отправка уже была записана раньше (доска #46)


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

class ClientCreate(Sendable):
    name: Name
    notes: str | None = None


class ClientUpdate(BaseModel):
    name: NewName = None
    notes: str | None = None
    is_active: Annotated[bool | None, AfterValidator(_required)] = None


class VoiceOut(BaseModel):
    """Голосовое поля без звука (доска #55): звук отдаёт /api/voice."""
    model_config = ConfigDict(from_attributes=True)

    rev: int
    seconds: int


class LocationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    client_id: int
    name: str
    address: str | None
    map_url: str | None
    lat: float | None
    lon: float | None
    note: str | None
    place: str | None
    crop: str | None
    voice: VoiceOut | None = None
    repeated: bool = False


class ClientOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    notes: str | None
    is_active: bool
    locations: list[LocationOut] = []
    repeated: bool = False


# ---------- Локации ----------

def _blank_to_none(value: str | None) -> str | None:
    return (value or "").strip() or None


def _web_url(value: str | None) -> str | None:
    """Ссылка на карту открывается у работника одним касанием — только http(s)."""
    value = _blank_to_none(value)
    if value is not None and not value.lower().startswith(("http://", "https://")):
        raise ValueError("map_url: only http(s) links")
    return value


def _known_crop(value: str | None) -> str | None:
    value = _blank_to_none(value)
    if value is not None and value not in geo.CROPS:
        raise ValueError("unknown crop")
    return value


Address = Annotated[str | None, AfterValidator(_blank_to_none)]
MapUrl = Annotated[str | None, AfterValidator(_web_url)]
Lat = Annotated[float | None, Field(ge=-90, le=90, allow_inf_nan=False)]
Lon = Annotated[float | None, Field(ge=-180, le=180, allow_inf_nan=False)]
Note = Annotated[str | None, Field(max_length=1000), AfterValidator(_blank_to_none)]
Place = Annotated[str | None, Field(max_length=200), AfterValidator(_blank_to_none)]
Crop = Annotated[str | None, AfterValidator(_known_crop)]


class _Point(BaseModel):
    lat: Lat = None
    lon: Lon = None

    @model_validator(mode="after")
    def _both(self):
        """Точка — это широта и долгота вместе: половина увела бы работника не туда."""
        if ("lat" in self.model_fields_set) != ("lon" in self.model_fields_set) or \
                (self.lat is None) != (self.lon is None):
            raise ValueError("lat and lon go together")
        return self


class LocationCreate(Sendable, _Point):
    name: Name
    address: Address = None
    map_url: MapUrl = None
    note: Note = None
    place: Place = None
    crop: Crop = None


class LocationUpdate(_Point):
    name: NewName = None
    address: Address = None
    map_url: MapUrl = None
    note: Note = None
    place: Place = None
    crop: Crop = None


# ---------- Задания (модуль 4) ----------

class UserShort(BaseModel):
    """Короткая карточка человека для вложенных списков."""
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str


class TaskCreate(Sendable):
    title: Name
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
    # Кто едет: назначаются вместе с заданием, чтобы обрыв связи посередине не
    # оставил задание без людей (доска #46).
    user_ids: list[int] = Field(default=[], max_length=500)


class CrewIn(BaseModel):
    """«Назначить работу» (доска #57): что делаем, где и кто едет. Ключа отправки нет:
    повтор находит ту же работу и ставит на неё тех же людей."""
    work_date: date | None = None
    title: Name
    client_id: int
    location_id: int | None = None  # без поля — только заказчик
    user_ids: list[int] = Field(min_length=1, max_length=500)


class TaskUpdate(BaseModel):
    title: NewName = None
    description: str | None = None
    status: Annotated[TaskStatus | None, AfterValidator(_required)] = None
    date_start: date | None = None
    date_end: date | None = None
    client_id: Annotated[int | None, AfterValidator(_required)] = None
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
    repeated: bool = False
    # Только руководителю в GET /api/tasks/{id} (доска #65): можно ли удалить и отпечаток
    # того, о чём спросить перед удалением.
    has_hours: bool | None = None
    delete_seen: str | None = None


# ---------- Модуль 8: авансы, выплаты, инвентарь ----------

class AdvanceCreate(BaseModel):
    user_id: int
    amount: Amount
    date: date
    comment: str | None = None
    created_by: int
    # Ключ отправки формы: повтор после потерянного ответа не создаёт второй аванс.
    request_id: str | None = Field(default=None, min_length=1, max_length=64)


class AdvanceUpdate(BaseModel):
    """Исправление аванса. Деньги не удаляются — только правка с аудитом."""
    amount: Annotated[Decimal | None, AfterValidator(_amount)] = None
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
    repeated: bool = False  # этот аванс уже был записан раньше, второй не создан
    cancelled_at: datetime | None = None


class PayrollRow(BaseModel):
    """Строка таблицы из SPEC п.17: Сотрудник | Часы | Начислено | Аванс | К выплате.

    Часы, начислено, авансы и отданное — за выбранные даты; «К выплате» — долг сейчас,
    тот же, что в «Деньгах» (доска #43)."""
    user_id: int
    name: str
    hours: Decimal
    gross: Decimal
    advances_total: Decimal
    paid: Decimal
    owed_now: Decimal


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


Money = Annotated[Decimal, Field(max_digits=12, decimal_places=2)]


class PayrollPay(Sendable):
    """«Выплатить»: сколько отдали каждому и сколько ему должны были на экране."""
    amounts: dict[int, Money]
    expected: dict[int, Money]
    week: date | None = None  # платят только эту неделю (её первый день)


class EsNameIn(BaseModel):
    """Как название пишется по-испански (доска #79); пустое es — забыть."""
    source: str = Field(min_length=1, max_length=2000)  # длина названий работ не ограничена
    es: str = Field(max_length=200)
    only_new: bool = False   # запомнить подсказку приложения: ответ человека она не заменяет


class ClientPdfIn(BaseModel):
    start: date
    end: date
    seen: str = Field(max_length=64)   # отпечаток текста, который был на экране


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
    cancelled_at: datetime | None = None


class PayoutStatusUpdate(BaseModel):
    status: PayoutStatus
    actor_id: int


class InventoryCreate(Sendable):
    name: str = Field(min_length=1, max_length=160)
    qty: int = Field(default=1, ge=1, le=100_000)   # сколько штук купили
    holder_id: int | None = None   # null = на склад; иначе все штуки — этому человеку
    notes: str | None = None


class InventoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    notes: str | None = None


class InventoryGive(Sendable):
    """Выдать / передать: каждому из user_ids по qty штук."""
    user_ids: list[int] = Field(min_length=1, max_length=500)
    qty: int = Field(default=1, ge=1, le=100_000)
    from_user_id: int | None = None   # null = со склада, иначе — от этого человека


class InventoryReturn(Sendable):
    """На склад: от user_id (qty=null — всё, что у него) или от всех — только с all=true
    (пустой user_id сам по себе не значит «у всех»)."""
    user_id: int | None = None
    qty: int | None = Field(default=None, ge=1, le=100_000)
    all: bool = False


class InventoryQty(Sendable):
    qty: int = Field(ge=1, le=100_000)


class InventoryWriteOff(Sendable):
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
    repeated: bool = False
