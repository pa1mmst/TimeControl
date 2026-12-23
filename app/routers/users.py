"""API сотрудников: создание, список, карточка, изменение, деактивация.

Все эндпоинты — только для руководителя (аудит, п.1–3, п.6):
router-level dependency require_manager_dep; actor берётся из подписанного
initData, fallback на X-Actor-Id удалён.
"""
from datetime import UTC

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.bot.i18n import t_plain
from app.bot.telegram import bot_has_main_app, bot_username
from app.db import get_db
from app.deps import require_manager_dep
from app.errors import AppError
from app.models import User
from app.schemas import (
    InviteOut,
    InviteRequest,
    UserCreate,
    UserOut,
    UserUpdate,
    ZeroRateRecalc,
)
from app.services import invites, once, rates
from app.services import payroll as payroll_service
from app.services.audit import log_change
from app.services.ended import left_days
from app.tz import TZ

router = APIRouter(
    prefix="/api/users",
    tags=["users"],
    dependencies=[Depends(require_manager_dep)],
)


def _with_state(db: Session, *users: User) -> None:
    """Проставить invite_state для ответа (UserOut), одним запросом."""
    states = invites.states(db, list(users))
    left = left_days(db, list(users))
    for u in users:
        u.invite_state = states[u.id]
        u.left_on = left.get(u.id)


def _get(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if not user:
        raise AppError(404, "err_worker_not_found")
    return user


@router.post("", response_model=UserOut)
def create_user(
    data: UserCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    if user := once.sent_before(db, data, User):
        _with_state(db, user)
        user.repeated = True
        return user
    user = User(**data.model_dump(exclude={"request_id"}))
    db.add(user)
    db.flush()  # получаем user.id до коммита, чтобы записать аудит
    rates.record_first(db, user)
    log_change(
        db, actor_id=actor.id, entity="users", entity_id=user.id,
        field="created", old_value=None, new_value=user.name,
    )
    once.remember(db, data, User, user.id)
    if done := once.commit(db, data, User):
        done.repeated = True
        user = done
    db.refresh(user)
    _with_state(db, user)
    return user


@router.get("", response_model=list[UserOut])
def list_users(include_inactive: bool = False, db: Session = Depends(get_db)):
    """По умолчанию показываем только активных (SPEC п.14)."""
    q = db.query(User)
    if not include_inactive:
        q = q.filter(User.is_active == True)
    users = q.order_by(User.name).all()
    _with_state(db, *users)
    return users


@router.get("/{user_id}", response_model=UserOut)
def get_user(user_id: int, db: Session = Depends(get_db)):
    user = _get(db, user_id)
    _with_state(db, user)
    return user


@router.patch("/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    data: UserUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """
    Изменение сотрудника, в т.ч. ставки.
    Новая ставка действует с rate_from (по умолчанию — сегодня); старые work_entries
    хранят rate_snapshot и не пересчитываются (SPEC п.16, доска #44).
    Каждое изменённое поле фиксируется в журнале (аудит, п.6).
    """
    with rates.LOCK:
        return _update_user(db, user_id, data, actor)


def _update_user(db: Session, user_id: int, data: UserUpdate, actor: User) -> User:
    user = db.get(User, user_id)
    if not user:
        raise AppError(404, "err_worker_not_found")
    # Свою карточку уже прочитала проверка входа, до LOCK: берём то, что в базе сейчас.
    db.refresh(user)
    # exclude_unset: трогаем только присланные поля
    changes = data.model_dump(exclude_unset=True)
    since = changes.pop("rate_from", None)
    if "hourly_rate" in changes:
        rates.set_rate(db, actor=actor, user=user, rate=changes.pop("hourly_rate"), since=since)
    for field, value in changes.items():
        old = getattr(user, field)
        if str(old) != str(value):
            log_change(
                db, actor_id=actor.id, entity="users", entity_id=user.id,
                field=field, old_value=old, new_value=value,
            )
            setattr(user, field, value)
            if field == "phone":
                invites.forget_wrong_phone_notice(db, user=user)
    if data.is_active is False:
        # старая ссылка не должна ожить, если человека потом вернут в список
        invites.revoke_pending(db, actor=actor, user=user)
    db.commit()
    db.refresh(user)
    _with_state(db, user)
    return user


@router.delete("/{user_id}", response_model=UserOut)
def deactivate_user(
    user_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """
    НЕ удаляем: у сотрудника есть история часов и денег.
    Деактивация скрывает его из списков (SPEC п.14).
    Защита (аудит, п.6): нельзя деактивировать самого себя и
    последнего активного руководителя.
    """
    user = db.get(User, user_id)
    if not user:
        raise AppError(404, "err_worker_not_found")
    if actor.id == user_id:
        raise AppError(400, "err_deactivate_self")
    if user.is_manager and user.is_active:
        active_managers = (
            db.query(User)
            .filter(User.is_manager == True, User.is_active == True)
            .count()
        )
        if active_managers <= 1:
            raise AppError(400, "err_last_manager")
    # Повторное отключение в журнал не пишем: день отключения остаётся первым.
    if user.is_active:
        user.is_active = False
        log_change(
            db, actor_id=actor.id, entity="users", entity_id=user.id,
            field="is_active", old_value=True, new_value=False,
        )
    invites.revoke_pending(db, actor=actor, user=user)
    db.commit()
    db.refresh(user)
    _with_state(db, user)
    return user


@router.post("/{user_id}/recalc-zero-rate")
def recalc_zero_rate(
    user_id: int,
    data: ZeroRateRecalc,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Часы, записанные по 0 €, пересчитать по ставке их дней (доска #44).

    hours и amount — то, что руководитель видел: если уже другое (двойное нажатие,
    второй телефон), — 409 и ничего не меняется.
    """
    user = _get(db, user_id)
    done = payroll_service.recalc_zero_hours(
        db, user.id, actor_id=actor.id, hours=data.hours, amount=data.amount)
    return payroll_service.money_json(done)


# ---------- Приглашение по ссылке (доска #24) ----------

@router.post("/{user_id}/invite", response_model=InviteOut)
def create_invite(
    user_id: int,
    data: InviteRequest,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Действующая ссылка человека (повторный вызов — та же) или новая (renew)."""
    user = _get(db, user_id)
    invites.check_can_invite(user)
    bot = bot_username()
    if not bot:
        raise AppError(503, "err_invite_no_bot")
    invite = invites.get_or_create(db, actor=actor, user=user, renew=data.renew)
    # startapp открывает приложение сразу; без главного Mini App — через чат бота
    param = "startapp" if bot_has_main_app() else "start"
    link = f"https://t.me/{bot}?{param}={invite.token}"
    return InviteOut(
        link=link,
        qr=invites.qr_data_uri(link),
        # через чат бота есть ещё один шаг — кнопка Telegram внизу экрана
        message=t_plain(user.lang,
                        "invite_message" if param == "startapp" else "invite_message_bot",
                        name=user.name, phone=user.phone),
        phone=user.phone,
        phone_intl=invites.international_digits(user.phone),
        valid_until=invite.expires_at.replace(tzinfo=UTC).astimezone(TZ).date(),
    )


@router.delete("/{user_id}/invite", response_model=UserOut)
def revoke_invite(
    user_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    user = _get(db, user_id)
    invites.revoke(db, actor=actor, user=user)
    _with_state(db, user)
    return user


@router.delete("/{user_id}/telegram", response_model=UserOut)
def disconnect_telegram(
    user_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Отвязать Telegram: вошёл не тот или человек сменил аккаунт."""
    user = _get(db, user_id)
    invites.disconnect_telegram(db, actor=actor, user=user)
    _with_state(db, user)
    return user
