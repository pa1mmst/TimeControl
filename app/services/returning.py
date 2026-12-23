"""
Уволенный, которого добавляют снова (доска #48, аудит #41, находка 31).

Telegram остаётся на старой отключённой карточке: по новой человек войти не мог,
а бот отвечал «Доступ отключён». Поэтому по номеру телефона предлагаем вернуть
старую карточку — в ней его часы и деньги.
"""
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User
from app.services.audit import log_change
from app.services.invites import (
    PHONE_DIGITS,
    international_digits,
    phone_digits,
    phones_match,
)


def same_written_phone(a: str | None, b: str | None) -> bool:
    """Два номера, оба набранные руководителем: тот же человек?"""
    x, y = phone_digits(a), phone_digits(b)
    if len(x) < PHONE_DIGITS or len(y) < PHONE_DIGITS:
        return False
    full_a, full_b = international_digits(a), international_digits(b)
    if full_a and full_b:  # разные страны — разные люди
        return full_a == full_b
    return x[-PHONE_DIGITS:] == y[-PHONE_DIGITS:]


def left_with_phone(db: Session, phone: str | None, match=same_written_phone) -> list[User]:
    """Отключённые с этим номером: сначала те, у кого есть Telegram, потом новые.

    match=phones_match — когда номер прислал Telegram, а не набрал руководитель.
    """
    if len(phone_digits(phone)) < PHONE_DIGITS:
        return []
    rows = db.execute(
        select(User).where(User.is_active.is_(False), User.phone.is_not(None))
        .order_by(User.id.desc())
    ).scalars().all()
    found = [u for u in rows if match(u.phone, phone)]
    return sorted(found, key=lambda u: u.tg_id is None)


def _set_telegram(db: Session, *, actor: User, user: User, tg_id: int | None) -> None:
    if user.tg_id != tg_id:
        log_change(db, actor_id=actor.id, entity="users", entity_id=user.id,
                   field="tg_id", old_value=user.tg_id, new_value=tg_id)
        user.tg_id = tg_id


def free_old_telegram(db: Session, *, actor: User, phone: str | None) -> None:
    """Добавляют нового человека с номером уволенного: Telegram старой карточки
    отвязываем, иначе по новой не войти. Commit делает вызывающий код."""
    for old in left_with_phone(db, phone):
        _set_telegram(db, actor=actor, user=old, tg_id=None)
    db.flush()


def can_restore_for(user: User | None, telegram_phone: str) -> bool:
    """Можно ли отдать эту карточку приславшему этот номер."""
    return (user is not None and (not user.is_active or user.tg_id is None)
            and phones_match(user.phone, telegram_phone))


def restore(db: Session, *, actor: User, user: User, tg_id: int) -> None:
    """Вернуть старую карточку этому Telegram. Commit делает вызывающий код."""
    if not user.is_active:
        log_change(db, actor_id=actor.id, entity="users", entity_id=user.id,
                   field="is_active", old_value=False, new_value=True)
        user.is_active = True
    _set_telegram(db, actor=actor, user=user, tg_id=tg_id)
