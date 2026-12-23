"""Инвентарь с количеством (SPEC п.20, доска #19): сколько на складе, у кого сколько.

Все эндпоинты — только для руководителя (аудит, п.1–3, п.6):
router-level dependency require_manager_dep; actor из подписанного initData.
Логика и журнал — app/services/inventory.py.
"""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import require_manager_dep
from app.models import InventoryItem, User
from app.schemas import (
    InventoryCreate,
    InventoryGive,
    InventoryOut,
    InventoryQty,
    InventoryReturn,
    InventoryUpdate,
    InventoryWriteOff,
)
from app.services import inventory as svc
from app.services import once

router = APIRouter(
    prefix="/api/inventory",
    tags=["inventory"],
    dependencies=[Depends(require_manager_dep)],
)


class InventoryCreated(InventoryOut):
    merged: bool  # такое имя уже было — штуки добавлены к нему («докупили»)


def _sent(db: Session, data, action: str, item_id: int) -> dict | None:
    """Это движение уже записано (ответ не дошёл) — отдать предмет, не двигая штуки."""
    item = once.sent_before(db, data, InventoryItem, action=action, item_id=item_id)
    return {**svc.item_out(item), "repeated": True} if item else None


@router.get("", response_model=list[InventoryOut])
def list_items(db: Session = Depends(get_db)):
    return svc.list_items(db)


@router.post("", response_model=InventoryCreated)
def create_item(
    data: InventoryCreate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Новый предмет: qty штук на склад (или все — holder_id). То же имя — докупили."""
    if item := once.sent_before(db, data, InventoryItem):
        return {**svc.item_out(item), "merged": False, "repeated": True}
    return svc.add_item(db, actor=actor, name=data.name, qty=data.qty,
                        holder_id=data.holder_id, notes=data.notes, sent=data)


@router.patch("/{item_id}", response_model=InventoryOut)
def update_item(
    item_id: int,
    data: InventoryUpdate,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Переименовать или поменять заметку. Количество — через give/return/…"""
    fields = set(data.model_dump(exclude_unset=True))
    return svc.update_item(db, actor=actor, item_id=item_id, name=data.name,
                           notes=data.notes, fields=fields)


@router.post("/{item_id}/give", response_model=InventoryOut)
def give(
    item_id: int,
    data: InventoryGive,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Выдать со склада (или передать от человека) каждому по qty — одним действием."""
    if done := _sent(db, data, "give", item_id):
        return done
    return svc.give(db, actor=actor, item_id=item_id, user_ids=data.user_ids,
                    qty=data.qty, from_user_id=data.from_user_id, sent=data)


@router.post("/{item_id}/return", response_model=InventoryOut)
def take_back(
    item_id: int,
    data: InventoryReturn,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Вернуть на склад: часть или всё, от человека или от всех."""
    if done := _sent(db, data, "return", item_id):
        return done
    return svc.take_back(db, actor=actor, item_id=item_id,
                         user_id=data.user_id, qty=data.qty, everyone=data.all, sent=data)


@router.post("/{item_id}/restock", response_model=InventoryOut)
def restock(
    item_id: int,
    data: InventoryQty,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Докупили: qty штук на склад."""
    if done := _sent(db, data, "restock", item_id):
        return done
    return svc.restock(db, actor=actor, item_id=item_id, qty=data.qty, sent=data)


@router.post("/{item_id}/write-off", response_model=InventoryOut)
def write_off(
    item_id: int,
    data: InventoryWriteOff,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Списать qty штук (сломаны или потеряны) со склада или у человека."""
    if done := _sent(db, data, "write_off", item_id):
        return done
    return svc.write_off(db, actor=actor, item_id=item_id, qty=data.qty,
                         from_user_id=data.from_user_id, sent=data)


@router.delete("/{item_id}")
def delete_item(
    item_id: int,
    confirm_held: bool = False,
    db: Session = Depends(get_db),
    actor: User = Depends(require_manager_dep),
):
    """Убрать предмет из списка совсем (со всеми штуками). Если что-то на руках —
    409, пока не передан confirm_held=true (доска #47, находка 44)."""
    svc.delete_item(db, actor=actor, item_id=item_id, confirm_held=confirm_held)
    return {"ok": True}
