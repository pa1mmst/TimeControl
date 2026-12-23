"""Повтор после потерянного ответа не создаёт второй раз (доска #46).

Приложение присылает request_id — ключ отправки — и повторяет с ним же, пока не
получит ответ. Тот же ключ с теми же данными отдаёт уже записанное; с другими —
отказ: молча выбросить поправленное или завести вторую запись хуже, чем спросить.
Авансы делают это своей колонкой advances.request_id (доска #42).
"""
import hashlib
import json

from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models import SentRequest


def _digest(data: BaseModel, extra: dict) -> str:
    body = data.model_dump(mode="json", exclude={"request_id"})
    text = json.dumps([body, extra], sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(text.encode()).hexdigest()


def sent_before(db: Session, data: BaseModel, model, **extra):
    """Запись, уже созданная (или изменённая) этой отправкой, или None."""
    if not data.request_id:
        return None
    row = db.get(SentRequest, data.request_id)
    if row is None:
        return None
    if row.entity != model.__tablename__ or row.digest != _digest(data, extra):
        raise AppError(409, "err_already_created")
    return db.get(model, row.entity_id)


def remember(db: Session, data: BaseModel, model, entity_id: int, **extra) -> None:
    """Добавить в ту же транзакцию, что и само изменение."""
    if data.request_id:
        db.add(SentRequest(request_id=data.request_id, entity=model.__tablename__,
                           entity_id=entity_id, digest=_digest(data, extra)))


def commit(db: Session, data: BaseModel, model, **extra):
    """Записать. Тот же ключ пришёл дважды одновременно — отдать записанное первым."""
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        if done := sent_before(db, data, model, **extra):
            return done
        raise
    return None


def forget(db: Session, model, entity_id: int) -> None:
    """Запись удалена: SQLite может выдать её id другой, ключ на неё больше не указывает."""
    db.query(SentRequest).filter(
        SentRequest.entity == model.__tablename__, SentRequest.entity_id == entity_id
    ).delete(synchronize_session=False)
