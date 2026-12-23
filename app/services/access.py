"""
Кто может лишить руководителя доступа (доска #48, аудит #41, находки 18 и 37).

Правило: отключить, разжаловать или отвязать Telegram руководителя может только
другой действующий руководитель. Тогда хотя бы один — тот, кто нажал, — остаётся
всегда. Чтобы это держалось и при двух нажатиях сразу, запись в базе занимается
до того, как заново прочитать нажавшего.
"""
from sqlalchemy import update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models import User


def lock_writes(db: Session) -> None:
    """Занять запись до чтения того, что попадёт в журнал как «было» (доска #50).

    Два запроса читают одно и то же старое значение, и журнал врёт. UPDATE, не меняющий
    строк, открывает пишущую транзакцию SQLite: второй ждёт commit первого. Прочитанное
    до этого забывается, чтобы читать уже то, что тот записал. Звать до первого изменения.
    """
    try:
        db.execute(update(User).where(User.id == 0).values(is_active=User.is_active))
    except OperationalError:
        db.rollback()
        raise AppError(409, "err_try_again") from None
    db.expire_all()


def lock_access(db: Session, actor: User) -> None:
    """Занять запись и проверить, что actor всё ещё руководитель со своим Telegram.

    UPDATE, не меняющий строк, открывает пишущую транзакцию SQLite (как в
    services/inventory): второй такой запрос ждёт commit первого и читает уже то,
    что тот записал. Двое отключают друг друга — проходит только первый.
    """
    signed_in_as = actor.tg_id
    try:
        db.execute(update(User).where(User.id == 0).values(is_active=User.is_active))
    except OperationalError:
        db.rollback()
        raise AppError(409, "err_people_conflict") from None
    db.refresh(actor)
    if not (actor.is_active and actor.is_manager and actor.tg_id == signed_in_as):
        db.rollback()
        raise AppError(403, "err_manager_only")
