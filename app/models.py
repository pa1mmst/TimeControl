"""
Модели данных (SQLAlchemy 2.0).

Ключевые принципы из SPEC.md:
- бригада НЕ бизнес-сущность: task_groups — только механизм группового ввода;
- учёт всегда индивидуальный: групповой ввод = N строк в work_entries;
- work_entries никогда не удаляются; изменение = UPDATE + запись в audit_log;
- rate_snapshot фиксирует ставку дня работы в момент записи (смена ставки не трогает историю);
- ставка с датой начала — user_rates (доска #44);
- Task <-> Location = many-to-many через task_locations;
- pay_type — задел под сдельную оплату (сейчас всегда 'hourly').
"""
import enum
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    Enum,
    ForeignKey,
    Index,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

# ---------- Перечисления (Enum) ----------

class TaskStatus(str, enum.Enum):
    draft = "draft"          # черновик — работники ещё не видят
    active = "active"        # выполняется
    done = "done"            # завершено
    cancelled = "cancelled"  # отменено


class PayType(str, enum.Enum):
    hourly = "hourly"        # почасовая (единственный тип в v1)
    # piecework = "piecework"  # задел под сдельную — раскомментировать позже


class PayoutStatus(str, enum.Enum):
    accrued = "accrued"      # начислено
    pending = "pending"      # ожидает выплаты
    paid = "paid"            # выплачено


class Lang(str, enum.Enum):
    ru = "ru"
    uk = "uk"
    es = "es"


# ---------- Пользователи ----------

class User(Base):
    """
    Один пользователь = один человек. Роли — флаги, не отдельные типы:
    руководитель может одновременно быть работником (SPEC п.1).
    Учётчик (бывш. "бригадир") — НЕ здесь: это флаг в TaskGroup.reporter_id,
    роль привязана к конкретному заданию, а не к человеку.
    """
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    # tg_id nullable: сотрудника можно завести до того, как он зашёл в бота
    tg_id: Mapped[int | None] = mapped_column(unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(32))
    lang: Mapped[Lang] = mapped_column(Enum(Lang), default=Lang.ru)
    # Numeric, не Float: деньги нельзя хранить во float (ошибки округления)
    hourly_rate: Mapped[Decimal] = mapped_column(Numeric(8, 2), default=0)
    is_manager: Mapped[bool] = mapped_column(default=False)
    is_active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    work_entries: Mapped[list["WorkEntry"]] = relationship(
        back_populates="user", foreign_keys="WorkEntry.user_id"
    )
    # что у человека на руках (доска #19: с количеством)
    inventory: Mapped[list["InventoryHolding"]] = relationship(
        back_populates="user"
    )


class UserRate(Base):
    """
    Ставка с датой начала (доска #44): часы за день считаются по ставке этого дня,
    когда бы их ни внесли. Пока человеку ставку не меняли, строк нет и действует
    users.hourly_rate; при первой смене прежняя записывается с RATE_EPOCH.
    users.hourly_rate — всегда ставка на сегодня (даты в будущем сервер не берёт).
    Что было и кто поменял — в audit_log.
    """
    __tablename__ = "user_rates"
    __table_args__ = (UniqueConstraint("user_id", "from_date", name="uq_rate_user_date"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    from_date: Mapped[date]
    rate: Mapped[Decimal] = mapped_column(Numeric(8, 2))
    # День, когда руководитель её ввёл. NULL — прежняя ставка, записанная при первой смене.
    entered_on: Mapped[date | None]


# ---------- Заказчики и локации ----------

class Client(Base):
    __tablename__ = "clients"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    notes: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(default=True)

    locations: Mapped[list["Location"]] = relationship(back_populates="client")


class Location(Base):
    __tablename__ = "locations"

    id: Mapped[int] = mapped_column(primary_key=True)
    client_id: Mapped[int] = mapped_column(ForeignKey("clients.id"))
    name: Mapped[str] = mapped_column(String(160))
    address: Mapped[str | None] = mapped_column(Text)
    # Ссылка на Google Maps (руководитель вставляет из "Поделиться").
    # На телефоне откроется в приложении карт автоматически.
    map_url: Mapped[str | None] = mapped_column(Text)
    # Точка на карте (доска #55): по ней «Открыть карту» у работника.
    lat: Mapped[float | None]
    lon: Mapped[float | None]
    # Что работнику надо знать: где въезд, когда ехать. Работник это видит.
    note: Mapped[str | None] = mapped_column(Text)
    # Из Catastro/SIGPAC для руководителя: место и ключ культуры (services/geo.py).
    # Свой текст руководителя — в address: он главнее этих двух.
    place: Mapped[str | None] = mapped_column(String(200))
    crop: Mapped[str | None] = mapped_column(String(40))

    client: Mapped["Client"] = relationship(back_populates="locations")
    voice: Mapped["FieldVoice | None"] = relationship(
        lazy="selectin", cascade="all, delete-orphan")


class FieldVoice(Base):
    """Голосовое «как проехать» (доска #55), одно на поле; звук читают только по просьбе."""
    __tablename__ = "field_voices"

    location_id: Mapped[int] = mapped_column(
        ForeignKey("locations.id", ondelete="CASCADE"), primary_key=True)
    rev: Mapped[int]  # меняется с каждой записью
    seconds: Mapped[int]
    audio: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


# ---------- Задания ----------

class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    client_id: Mapped[int] = mapped_column(ForeignKey("clients.id"))
    status: Mapped[TaskStatus] = mapped_column(
        Enum(TaskStatus), default=TaskStatus.draft
    )
    date_start: Mapped[date | None]
    date_end: Mapped[date | None]
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    # Удалена как созданная по ошибке (доска #65). Строка остаётся: SQLite выдал бы её id
    # следующей работе, и часы из телефона, ждавшие отправки, уехали бы туда. Статус у такой
    # работы cancelled; часы по ней не принимаются (services/ended.live_task).
    deleted_at: Mapped[datetime | None]

    client: Mapped["Client"] = relationship()
    # many-to-many: одно задание — несколько локаций (SPEC п.2, п.18)
    locations: Mapped[list["Location"]] = relationship(
        secondary="task_locations"
    )
    groups: Mapped[list["TaskGroup"]] = relationship(back_populates="task")
    assignments: Mapped[list["TaskAssignment"]] = relationship(
        back_populates="task"
    )


class TaskLocation(Base):
    """Связка задание <-> локация. Отдельная таблица — чтобы не зашивать 1:1."""
    __tablename__ = "task_locations"

    task_id: Mapped[int] = mapped_column(
        ForeignKey("tasks.id"), primary_key=True
    )
    location_id: Mapped[int] = mapped_column(
        ForeignKey("locations.id"), primary_key=True
    )
    # Флаг из SPEC п.4: отправлять ли локацию учётчику в уведомлении
    send_to_reporter: Mapped[bool] = mapped_column(default=True)


class TaskGroup(Base):
    """
    Группа внутри задания — механизм массового ввода часов, НЕ бизнес-сущность.
    reporter_id — учётчик группы (контактное лицо, вводит часы за всех).
    Несколько групп на одном задании — норма (SPEC п.11).
    """
    __tablename__ = "task_groups"

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"))
    reporter_id: Mapped[int] = mapped_column(ForeignKey("users.id"))

    task: Mapped["Task"] = relationship(back_populates="groups")
    reporter: Mapped["User"] = relationship()
    members: Mapped[list["TaskAssignment"]] = relationship(
        back_populates="group"
    )


class TaskAssignment(Base):
    """
    Назначение человека на задание.
    group_id = NULL означает "работает сам по себе" (одиночка при бригаде —
    SPEC п.3, п.11). Один человек не может быть назначен на задание дважды.
    """
    __tablename__ = "task_assignments"
    __table_args__ = (
        UniqueConstraint("task_id", "user_id", name="uq_task_user"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    group_id: Mapped[int | None] = mapped_column(ForeignKey("task_groups.id"))

    task: Mapped["Task"] = relationship(back_populates="assignments")
    user: Mapped["User"] = relationship()
    group: Mapped["TaskGroup"] = relationship(back_populates="members")


class DayAssignment(Base):
    """
    Кто на какой работе в этот день (доска #16): утром руководитель расставляет
    людей по работам, вечером пишет им часы. За день у человека может быть несколько
    работ: два-три поля (доска #57).
    Часы здесь не хранятся: они в work_entries. Расстановка — не деньги, её
    можно снимать (DELETE), но каждое изменение пишется в audit_log.
    """
    __tablename__ = "day_assignments"
    __table_args__ = (
        UniqueConstraint("work_date", "user_id", "task_id", name="uq_day_user_task"),
        Index("ix_day_task_date", "task_id", "work_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    work_date: Mapped[date] = mapped_column(index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"))
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    # Сколько этому человеку записала «Всем по N ч» на этой работе в этот день.
    # Часы, которые с этим не совпадают (нажал на человека, поправил в задании,
    # записал до расстановки), — отдельные: следующая «Всем по» их не меняет.
    all_hours: Mapped[Decimal | None] = mapped_column(Numeric(4, 2))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    user: Mapped["User"] = relationship(foreign_keys=[user_id])
    task: Mapped["Task"] = relationship()


# ---------- Учёт времени ----------

class WorkEntry(Base):
    """
    Одна запись = один человек + один день + одно задание (SPEC п.7).
    Если человек в один день работал на двух заданиях — будет две записи;
    сумма по дню собирается запросом.
    Групповой ввод учётчика создаёт N таких строк с одинаковым entered_by.
    Записи НИКОГДА не удаляются: правки только через UPDATE + AuditLog.
    """
    __tablename__ = "work_entries"
    __table_args__ = (
        # Одна запись = один человек + один день + одно задание (SPEC п.7).
        # Уникальность на уровне БД закрывает гонку при двойном нажатии
        # и при офлайн-синке (аудит, п.27).
        UniqueConstraint("user_id", "task_id", "work_date", name="uq_we_user_task_date"),
        Index("ix_we_user_date", "user_id", "work_date"),
        Index("ix_we_task_date", "task_id", "work_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"), index=True)
    location_id: Mapped[int | None] = mapped_column(ForeignKey("locations.id"))
    # Поля работы («3,5»), какими они были до их смены (services/fields, доска #50).
    # None — не меняли: действуют сегодняшние поля работы.
    job_fields: Mapped[str | None] = mapped_column(String(200))
    work_date: Mapped[date] = mapped_column(index=True)
    hours: Mapped[Decimal] = mapped_column(Numeric(4, 2))  # напр. 7.50
    # Снимок ставки на момент записи — смена ставки не меняет историю (SPEC п.16)
    rate_snapshot: Mapped[Decimal] = mapped_column(Numeric(8, 2))
    pay_type: Mapped[PayType] = mapped_column(
        Enum(PayType), default=PayType.hourly
    )
    # Кто фактически создал запись: сам работник или учётчик за группу (SPEC п.8)
    entered_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    user: Mapped["User"] = relationship(
        back_populates="work_entries", foreign_keys=[user_id]
    )
    task: Mapped["Task"] = relationship()
    location: Mapped["Location"] = relationship()


# ---------- Деньги ----------

class Advance(Base):
    """Аванс — вычитается при расчёте периода (SPEC п.17)."""
    __tablename__ = "advances"
    __table_args__ = (
        Index("ix_adv_user_date", "user_id", "date"),
        Index("uq_advance_request", "request_id", unique=True),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    date: Mapped[date]
    comment: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    # Ключ отправки формы (доска #42): повтор после потерянного ответа не второй аванс.
    request_id: Mapped[str | None] = mapped_column(String(64))
    # Отменён как ошибочный (доска #43): запись остаётся, но не входит ни в одну сумму.
    cancelled_at: Mapped[datetime | None]
    cancelled_by: Mapped[int | None]


class Payout(Base):
    """
    Расчёт за период для одного сотрудника.
    gross/advances_total/net сохраняются как числа на момент расчёта,
    чтобы выплата не "поплыла", если потом исправят часы задним числом.
    """
    __tablename__ = "payouts"
    __table_args__ = (
        Index("ix_payout_user_period", "user_id", "period_start"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    period_start: Mapped[date]
    period_end: Mapped[date]
    gross: Mapped[Decimal] = mapped_column(Numeric(10, 2))          # начислено
    advances_total: Mapped[Decimal] = mapped_column(Numeric(10, 2)) # авансы
    net: Mapped[Decimal] = mapped_column(Numeric(10, 2))            # к выплате
    status: Mapped[PayoutStatus] = mapped_column(
        Enum(PayoutStatus), default=PayoutStatus.accrued
    )
    paid_at: Mapped[datetime | None]
    # Первый день недели, за которую отдали деньги (доска #32). None — не за неделю:
    # весь долг, старые выплаты и расчёты.
    for_week: Mapped[date | None]
    # Отменена как ошибочная (доска #43): запись остаётся, но не входит ни в одну сумму.
    cancelled_at: Mapped[datetime | None]
    cancelled_by: Mapped[int | None]


# ---------- Инвентарь ----------

class InventoryItem(Base):
    """Предмет инвентаря с количеством (доска #19): stock — штук на складе,
    у кого сколько — InventoryHolding. Всего = stock + сумма у людей."""
    __tablename__ = "inventory_items"
    __table_args__ = (CheckConstraint("stock >= 0", name="ck_inventory_stock"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    notes: Mapped[str | None] = mapped_column(Text)
    stock: Mapped[int] = mapped_column(default=0, server_default="0")

    holdings: Mapped[list["InventoryHolding"]] = relationship(
        back_populates="item", cascade="all, delete-orphan",
        order_by="InventoryHolding.id",
    )


class InventoryHolding(Base):
    """Сколько штук предмета на руках у человека (qty > 0; 0 — строки нет)."""
    __tablename__ = "inventory_holdings"
    __table_args__ = (
        UniqueConstraint("item_id", "user_id", name="uq_holding_item_user"),
        CheckConstraint("qty > 0", name="ck_holding_qty"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("inventory_items.id", ondelete="CASCADE"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    qty: Mapped[int]

    item: Mapped["InventoryItem"] = relationship(back_populates="holdings")
    user: Mapped["User"] = relationship(back_populates="inventory")


# ---------- Заявки на доступ ----------

class AccessRequestStatus(str, enum.Enum):
    pending = "pending"    # ждёт решения руководителя
    approved = "approved"  # одобрено, User создан
    rejected = "rejected"  # отклонено


class AccessRequest(Base):
    """
    Заявка на доступ от незнакомца (SPEC §12/§28: человек сам делится номером,
    руководитель одобряет). Создаётся ботом, если телефона нет среди users.
    Один человек (tg_id) — одна активная заявка: повторный контакт не создаёт дубль.
    """
    __tablename__ = "access_requests"
    __table_args__ = (
        UniqueConstraint("tg_id", "status", name="uq_access_tg_status"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tg_id: Mapped[int] = mapped_column(unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str] = mapped_column(String(32))
    lang: Mapped[str] = mapped_column(Enum(Lang), default=Lang.ru)
    status: Mapped[AccessRequestStatus] = mapped_column(
        Enum(AccessRequestStatus), default=AccessRequestStatus.pending
    )
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    decided_at: Mapped[datetime | None]
    decided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))


# ---------- Приглашения по ссылке (доска #24) ----------

class Invite(Base):
    """
    Одноразовая ссылка `t.me/<бот>?start=<token>` для заранее заведённого
    человека. Ссылка сама не привязывает: бот ещё сверяет номер телефона
    (services/invites.py). Строки не удаляются.
    """
    __tablename__ = "invites"
    __table_args__ = (
        # у человека не больше одной неиспользованной и неотменённой ссылки
        Index("uq_invite_pending_user", "user_id", unique=True,
              sqlite_where=text("used_at IS NULL AND revoked_at IS NULL")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    token: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    used_at: Mapped[datetime | None]
    used_tg_id: Mapped[int | None]
    revoked_at: Mapped[datetime | None]

    user: Mapped["User"] = relationship(foreign_keys=[user_id])


class InviteOpening(Base):
    """
    Какой Telegram какую ссылку открыл последней (в боте или в приложении):
    номер он присылает отдельным сообщением, в котором кода уже нет.
    """
    __tablename__ = "invite_openings"

    tg_id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    invite_id: Mapped[int] = mapped_column(ForeignKey("invites.id"))
    # руководителю уже сказали, что номер не тот (не повторять на каждое нажатие)
    manager_told: Mapped[bool] = mapped_column(default=False, server_default="0")
    # последний присланный номер не подошёл — приложение показывает это человеку
    wrong_phone: Mapped[bool] = mapped_column(default=False, server_default="0")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------- Настройки (доска #29) ----------

class Setting(Base):
    """Настройка приложения «ключ — значение». Пока одна: week_start (расчёт по неделям)."""
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[str] = mapped_column(String(200))


# ---------- Испанские названия для отчёта заказчику (доска #79) ----------

class EsName(Base):
    """
    Как название, записанное кириллицей (работа, поле, заказчик), пишется по-испански.
    source — название в нижнем регистре без лишних пробелов (services/client_report.key_of).
    Пустое es — перевод убрали; строка остаётся, чтобы id не достался другому названию.
    """
    __tablename__ = "es_names"
    __table_args__ = (UniqueConstraint("source", name="uq_es_name_source"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    source: Mapped[str] = mapped_column(String(200))
    es: Mapped[str] = mapped_column(String(200))


# ---------- Аудит ----------

class AuditLog(Base):
    """
    Журнал изменений (SPEC п.9, п.25). Каждое исправление часов/денег
    обязано создавать запись здесь — это делает сервисный слой, не модель.
    entity + entity_id — универсальная ссылка: "work_entries", 17.
    old/new_value хранятся строками, чтобы одна таблица покрывала любые поля.
    """
    __tablename__ = "audit_log"
    __table_args__ = (
        Index("ix_audit_entity", "entity", "entity_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    entity: Mapped[str] = mapped_column(String(60), index=True)
    entity_id: Mapped[int] = mapped_column(index=True)
    field: Mapped[str] = mapped_column(String(60))
    old_value: Mapped[str | None] = mapped_column(Text)
    new_value: Mapped[str | None] = mapped_column(Text)
    reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------- Ключи отправки (доска #46) ----------

class SentRequest(Base):
    """
    Отправка из приложения, уже записанная в базу: повтор после потерянного ответа
    не создаёт вторую работу, человека, заказчика, поле или вещь (services/once).
    """
    __tablename__ = "sent_requests"

    request_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    entity: Mapped[str] = mapped_column(String(32))  # имя таблицы
    entity_id: Mapped[int]
    digest: Mapped[str] = mapped_column(String(64))  # что именно отправляли
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# ---------- Сообщения работнику (доска #49) ----------

class WorkerNotice(Base):
    """
    Что ещё не сказано человеку в Telegram: расстановка, часы, деньги. Строка копит
    правки и уходит одним сообщением, когда они затихли (app/bot/notifications).
    was — то, что человек знал до первой из этих правок (None — ничего): если к
    отправке стало так же, писать не о чем. Отправленные строки удаляются.
    """
    __tablename__ = "worker_notices"
    __table_args__ = (UniqueConstraint("user_id", "kind", "ref", name="uq_notice"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(8))    # place | task | hours | advance | payout
    ref: Mapped[str] = mapped_column(String(32))    # день или id записи
    was: Mapped[str | None] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)  # причина правки часов
    first_at: Mapped[datetime]                      # UTC
    due_at: Mapped[datetime] = mapped_column(index=True)


# ---------- Тексты руководителя на языке человека (доска #82) ----------

class Translation(Base):
    """
    Перевод, который уже сделала модель: тот же текст на тот же язык второй раз не
    заказываем (services/translate). digest — отпечаток оригинала. Неудачи сюда не пишутся.
    lang — строкой: новому языку миграция не нужна.
    """
    __tablename__ = "translations"
    __table_args__ = (UniqueConstraint("digest", "lang", name="uq_translation"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    digest: Mapped[str] = mapped_column(String(64))
    lang: Mapped[str] = mapped_column(String(8))
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class SentOriginal(Base):
    """
    Оригинал отправленного в переводе: объявление (created_by — кто писал) или пометки и
    причина из уведомления (created_by пуст). Кнопка «Оригинал» присылает его только тем,
    кто в recipients («3,7»). Строки не удаляются.
    """
    __tablename__ = "sent_originals"

    id: Mapped[int] = mapped_column(primary_key=True)
    recipients: Mapped[str] = mapped_column(Text)
    text: Mapped[str] = mapped_column(Text)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class GeoCache(Base):
    """Удачные ответы Catastro/SIGPAC: одно и то же дважды не спрашиваем (доска #55)."""
    __tablename__ = "geo_cache"

    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    value: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime]
