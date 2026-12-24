"""Голосовое «как проехать» к полю (доска #55): пишет руководитель, слушает и работник."""
import secrets

from fastapi import APIRouter, Body, Depends, Response
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import require_actor, require_manager_dep
from app.errors import AppError
from app.models import FieldVoice, Location, User
from app.routers.aggregates import today_tasks
from app.schemas import VoiceOut
from app.services import voice
from app.services.access import lock_writes
from app.services.audit import log_change
from app.tz import today_local

router = APIRouter(prefix="/api/voice", tags=["voice"])


@router.put("/{location_id}", response_model=VoiceOut)
def save_voice(
    location_id: int,
    data: bytes = Body(media_type="audio/wav"),
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Новая запись заменяет прежнюю. Повтор после потерянного ответа ничего не портит."""
    seconds = voice.seconds_of(data)
    lock_writes(db)
    loc = db.get(Location, location_id)
    if not loc:
        raise AppError(404, "err_location_not_found")
    row = loc.voice
    if row is None:
        row = loc.voice = FieldVoice()
        was = None
    elif row.audio == data:
        return row
    else:
        was = row.seconds
    # rev — не порядковый номер: после удаления новая запись не должна совпасть со старой,
    # которую телефон ещё помнит.
    row.rev, row.seconds, row.audio = secrets.randbelow(2**31 - 1) + 1, seconds, data
    log_change(db, actor_id=actor.id, entity="locations", entity_id=location_id,
               field="voice", old_value=was, new_value=seconds)
    db.commit()
    return row


@router.delete("/{location_id}")
def delete_voice(
    location_id: int,
    rev: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    lock_writes(db)
    row = db.get(FieldVoice, location_id)
    if row is None:
        return {"ok": True}  # уже удалено
    if row.rev != rev:  # пока смотрели, записали новое: его не удаляем
        raise AppError(409, "err_voice_changed")
    log_change(db, actor_id=actor.id, entity="locations", entity_id=location_id,
               field="voice", old_value=row.seconds, new_value=None)
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.get("/{location_id}")
def listen(
    location_id: int,
    db: Session = Depends(get_db),
    actor: User = Depends(require_actor),
):
    # Работнику — только поля, что стоят у него на экране «Сегодня».
    if not actor.is_manager and not any(
            loc.id == location_id
            for task in today_tasks(db, actor, today_local())
            for loc in task.locations):
        raise AppError(404, "err_voice_not_found")
    row = db.get(FieldVoice, location_id)
    if row is None:
        raise AppError(404, "err_voice_not_found")
    return Response(row.audio, media_type="audio/wav",
                    headers={"Cache-Control": "no-store"})
