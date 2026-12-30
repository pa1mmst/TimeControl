"""API заказчиков и их локаций. Локации всегда принадлежат заказчику.

Все эндпоинты — только для руководителя (аудит, п.1–3, п.6):
router-level dependency require_manager_dep; actor берётся из подписанного
initData. Изменения фиксируются в журнале (log_change).
"""
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bot.notifications import Pending
from app.db import get_db
from app.deps import require_manager_dep
from app.errors import AppError
from app.models import Client, Location, TaskLocation, User
from app.schemas import (
    ClientCreate,
    ClientOut,
    ClientUpdate,
    LocationCreate,
    LocationOut,
    LocationUpdate,
)
from app.services import once, translate
from app.services.access import lock_writes
from app.services.audit import log_change
from app.services.fields import field_use, release_field

router = APIRouter(
    prefix="/api/clients",
    tags=["clients"],
    dependencies=[Depends(require_manager_dep)],
)


# ---------- Заказчики ----------

@router.post("", response_model=ClientOut)
def create_client(
    data: ClientCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    if client := once.sent_before(db, data, Client):
        client.repeated = True
        return client
    client = Client(**data.model_dump(exclude={"request_id"}))
    db.add(client)
    db.flush()
    log_change(
        db, actor_id=actor.id, entity="clients", entity_id=client.id,
        field="created", old_value=None, new_value=client.name,
    )
    once.remember(db, data, Client, client.id)
    if done := once.commit(db, data, Client):
        done.repeated = True
        return done
    db.refresh(client)
    return client


@router.get("", response_model=list[ClientOut])
def list_clients(include_inactive: bool = False, db: Session = Depends(get_db)):
    q = db.query(Client)
    if not include_inactive:
        q = q.filter(Client.is_active == True)
    return q.order_by(Client.name).all()


@router.get("/{client_id}", response_model=ClientOut)
def get_client(client_id: int, db: Session = Depends(get_db)):
    client = db.get(Client, client_id)
    if not client:
        raise AppError(404, "err_client_not_found")
    return client


@router.patch("/{client_id}", response_model=ClientOut)
def update_client(
    client_id: int,
    data: ClientUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    lock_writes(db)
    client = db.get(Client, client_id)
    if not client:
        raise AppError(404, "err_client_not_found")
    for field, value in data.model_dump(exclude_unset=True).items():
        old = getattr(client, field)
        if str(old) != str(value):
            log_change(
                db, actor_id=actor.id, entity="clients", entity_id=client.id,
                field=field, old_value=old, new_value=value,
            )
            setattr(client, field, value)
    db.commit()
    db.refresh(client)
    return client


# ---------- Локации заказчика ----------

def _watch_places(db: Session, actor: User, location_id: int) -> Pending:
    """Точка и пометка — это «куда ехать» (доска #49): кто туда ставится, узнает о правке."""
    pending = Pending(actor.id)
    pending.watch_jobs(db, db.scalars(select(TaskLocation.task_id).where(
        TaskLocation.location_id == location_id)).all())
    return pending


@router.post("/{client_id}/locations", response_model=LocationOut)
def create_location(
    client_id: int,
    data: LocationCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    if not db.get(Client, client_id):
        raise AppError(404, "err_client_not_found")
    if loc := once.sent_before(db, data, Location, client_id=client_id):
        loc.repeated = True
        return loc
    loc = Location(client_id=client_id, **data.model_dump(exclude={"request_id"}))
    db.add(loc)
    db.flush()
    log_change(
        db, actor_id=actor.id, entity="locations", entity_id=loc.id,
        field="created", old_value=None, new_value=loc.name,
    )
    once.remember(db, data, Location, loc.id, client_id=client_id)
    if done := once.commit(db, data, Location, client_id=client_id):
        done.repeated = True
        return done
    db.refresh(loc)
    translate.later(loc.note)
    return loc


@router.get("/{client_id}/locations", response_model=list[LocationOut])
def list_locations(client_id: int, db: Session = Depends(get_db)):
    if not db.get(Client, client_id):
        raise AppError(404, "err_client_not_found")
    return (
        db.query(Location)
        .filter(Location.client_id == client_id)
        .order_by(Location.name)
        .all()
    )


@router.patch("/{client_id}/locations/{location_id}", response_model=LocationOut)
def update_location(
    client_id: int, location_id: int, data: LocationUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    lock_writes(db)
    loc = db.get(Location, location_id)
    if not loc or loc.client_id != client_id:
        raise AppError(404, "err_location_not_found")
    pending = _watch_places(db, actor, location_id)
    was_note = loc.note
    for field, value in data.model_dump(exclude_unset=True).items():
        old = getattr(loc, field)
        if str(old) != str(value):
            log_change(
                db, actor_id=actor.id, entity="locations", entity_id=loc.id,
                field=field, old_value=old, new_value=value,
            )
            setattr(loc, field, value)
    db.commit()
    pending.queue()
    db.refresh(loc)
    if loc.note != was_note:
        translate.later(loc.note)
    return loc


@router.get("/{client_id}/locations/{location_id}/use")
def location_use(client_id: int, location_id: int, db: Session = Depends(get_db)):
    """Что спросить перед удалением поля (services/fields.field_use)."""
    loc = db.get(Location, location_id)
    if not loc or loc.client_id != client_id:
        raise AppError(404, "err_location_not_found")
    return field_use(db, location_id)


@router.delete("/{client_id}/locations/{location_id}")
def delete_location(
    client_id: int, location_id: int, seen: str | None = None,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Удалить локацию заказчика. Связки с заданиями (task_locations)
    снимаются; локацию, по которой уже есть часы, удалять нельзя —
    иначе история часов потеряет место работы."""
    lock_writes(db)
    loc = db.get(Location, location_id)
    if not loc or loc.client_id != client_id:
        raise AppError(404, "err_location_not_found")
    if seen is not None and seen != field_use(db, location_id)["seen"]:
        db.rollback()
        raise AppError(409, "err_field_use_changed")
    if not release_field(db, location_id):
        db.rollback()
        raise AppError(400, "err_location_has_hours")
    name = loc.name
    pending = _watch_places(db, actor, location_id)
    db.query(TaskLocation).filter(
        TaskLocation.location_id == location_id
    ).delete(synchronize_session=False)
    db.delete(loc)
    once.forget(db, Location, location_id)
    log_change(
        db, actor_id=actor.id, entity="locations", entity_id=location_id,
        field="deleted", old_value=name, new_value=None,
    )
    db.commit()
    pending.queue()
    return {"ok": True}
