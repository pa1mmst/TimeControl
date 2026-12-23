"""Инвентарь с количеством (доска #19, решение владельца 18.12.2026).

Предмет (InventoryItem) — вид вещи: «Секатор», «Перчатки (пары)». У него `stock` —
сколько штук на складе; у кого сколько — InventoryHolding (item, user, qty > 0).
Всего = склад + у людей.

Движения:
- add_item: новый предмет на склад (или сразу одному человеку); то же имя (без учёта
  регистра и лишних пробелов) — не дубль, а «докупили»: штуки добавляются к нему;
- give: со склада (или от человека) нескольким людям по N штук каждому — одним
  действием, всё или ничего;
- take_back: вернуть на склад часть или всё — от одного человека или от всех;
- restock: докупили N штук на склад;
- write_off: списать N штук (сломаны или потеряны) со склада или у человека;
- delete_item: убрать предмет из списка совсем (со всеми штуками); если что-то на руках —
  только с явным confirm_held.

Каждое движение — одна запись в журнале (audit_log, entity="inventory").
Коммит — здесь: роутер только вызывает.
"""
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session, selectinload

from app.errors import AppError
from app.models import InventoryHolding, InventoryItem, User
from app.services import once
from app.services.audit import log_change

MAX_QTY = 100_000


def _norm(name: str) -> str:
    return " ".join(name.split())


def _key(name: str) -> str:
    return _norm(name).casefold()


def _lock(db: Session) -> None:
    """Занять запись в базе до чтения остатков (доска #47, находка 33).

    Движение читает числа, считает и пишет: два телефона читали одно и то же, и запись
    одного затирала запись другого (из 10 штук получалось 14). UPDATE, который не меняет
    ни одной строки, всё равно открывает пишущую транзакцию SQLite: второй запрос ждёт
    commit первого (busy_timeout, app/db.py) и читает уже новые числа. В отличие от
    threading.Lock это держится и при нескольких процессах сервера.
    """
    try:
        db.execute(update(InventoryItem).where(InventoryItem.id == 0)
                   .values(stock=InventoryItem.stock))
    except OperationalError:
        db.rollback()
        raise AppError(409, "err_inventory_conflict") from None


def _load(db: Session, item_id: int) -> InventoryItem:
    item = db.get(InventoryItem, item_id)
    if not item:
        raise AppError(404, "err_item_not_found")
    return item


def _active_user(db: Session, user_id: int) -> User:
    u = db.get(User, user_id)
    if not u or not u.is_active:
        raise AppError(404, "err_worker_not_found_or_inactive")
    return u


def _holding(item: InventoryItem, user_id: int) -> InventoryHolding | None:
    return next((h for h in item.holdings if h.user_id == user_id), None)


def _add_to(item: InventoryItem, user_id: int, qty: int) -> None:
    h = _holding(item, user_id)
    if h:
        h.qty += qty
    else:
        item.holdings.append(InventoryHolding(user_id=user_id, qty=qty))


def _take_from(item: InventoryItem, user_id: int | None, qty: int, db: Session) -> None:
    """Убрать qty штук со склада (user_id=None) или у человека; не хватает — 400."""
    if user_id is None:
        if item.stock < qty:
            raise AppError(400, "err_inventory_not_enough_stock",
                           item=item.name, have=item.stock, need=qty)
        item.stock -= qty
        return
    h = _holding(item, user_id)
    have = h.qty if h else 0
    if have < qty:
        u = db.get(User, user_id)
        raise AppError(400, "err_inventory_not_enough_person",
                       item=item.name, name=u.name if u else f"#{user_id}", have=have, need=qty)
    h.qty -= qty
    if h.qty == 0:
        item.holdings.remove(h)


def _who(db: Session, user_id: int | None) -> str:
    if user_id is None:
        return "stock"
    u = db.get(User, user_id)
    return u.name if u else f"#{user_id}"


def _log(db: Session, actor: User, item: InventoryItem, field: str, old, new) -> None:
    log_change(db, actor_id=actor.id, entity="inventory", entity_id=item.id,
               field=field, old_value=old, new_value=new)


def item_out(item: InventoryItem) -> dict:
    holders = sorted(
        ({"user_id": h.user_id, "name": h.user.name, "qty": h.qty,
          "is_active": bool(h.user.is_active)} for h in item.holdings),
        key=lambda r: r["name"].lower(),
    )
    return {
        "id": item.id,
        "name": item.name,
        "notes": item.notes,
        "stock": item.stock,
        "given": sum(r["qty"] for r in holders),
        "total": item.stock + sum(r["qty"] for r in holders),
        "holders": holders,
    }


def list_items(db: Session) -> list[dict]:
    items = db.execute(
        select(InventoryItem).options(
            selectinload(InventoryItem.holdings).selectinload(InventoryHolding.user))
    ).scalars().all()
    return [item_out(i) for i in sorted(items, key=lambda i: (i.name.lower(), i.id))]


def held_by(db: Session, user_id: int) -> list[dict]:
    """Что на руках у человека: [{id, name, qty}] по имени предмета."""
    rows = db.execute(
        select(InventoryHolding).options(selectinload(InventoryHolding.item))
        .where(InventoryHolding.user_id == user_id)
    ).scalars().all()
    return sorted(({"id": h.item_id, "name": h.item.name, "qty": h.qty} for h in rows),
                  key=lambda r: r["name"].lower())


def _finish(db: Session, item: InventoryItem, sent=None, **what) -> dict:
    """what — что за движение: ключ отправки (sent) пишется той же транзакцией."""
    if sent is not None:
        once.remember(db, sent, InventoryItem, item.id, **what)
    try:
        # Ответ — до commit, пока запись наша: потом другой телефон мог уже удалить предмет,
        # и удавшееся действие ответило бы 500.
        db.flush()
        out = item_out(item)
        db.commit()
    except (IntegrityError, OperationalError):
        # База занята или не приняла запись: повторить — и экран покажет, что есть,
        # вместо 500.
        db.rollback()
        # Та же отправка пришла дважды сразу и первая уже записана — это не отказ (доска #46).
        if sent is not None and (done := once.sent_before(db, sent, InventoryItem, **what)):
            return {**item_out(done), "repeated": True}
        raise AppError(409, "err_inventory_conflict") from None
    return out


def add_item(db: Session, *, actor: User, name: str, qty: int = 1,
             holder_id: int | None = None, notes: str | None = None, sent=None) -> dict:
    """Новый предмет или «докупили» к тому же имени. Ответ: предмет + merged."""
    name = _norm(name or "")
    if not name:
        raise AppError(400, "err_item_name_empty")
    _lock(db)
    holder = _active_user(db, holder_id) if holder_id is not None else None
    notes = (notes or "").strip() or None
    same = next((i for i in db.execute(select(InventoryItem)).scalars()
                 if _key(i.name) == _key(name)), None)
    merged = same is not None
    item = same or InventoryItem(name=name, notes=notes, stock=0)
    if not merged:
        db.add(item)
        db.flush()
        _log(db, actor, item, "created", None, f"{name} ×{qty}")
    else:
        if notes and not item.notes:
            item.notes = notes
        _log(db, actor, item, "restock", item.stock + sum(h.qty for h in item.holdings),
             f"+{qty}")
    if holder:
        _add_to(item, holder.id, qty)
        _log(db, actor, item, "give", "stock", f"{holder.name} ×{qty}")
    else:
        item.stock += qty
    return {**_finish(db, item, sent), "merged": merged}


def update_item(db: Session, *, actor: User, item_id: int, name: str | None = None,
                notes: str | None = None, fields: set[str]) -> dict:
    """Переименовать / поменять заметку (fields — какие поля прислали)."""
    _lock(db)
    item = _load(db, item_id)
    if "name" in fields:
        new = _norm(name or "")
        if not new:
            raise AppError(400, "err_item_name_empty")
        if new != item.name:
            if any(_key(o.name) == _key(new) and o.id != item.id
                   for o in db.execute(select(InventoryItem)).scalars()):
                raise AppError(409, "err_item_name_taken", name=new)
            _log(db, actor, item, "name", item.name, new)
            item.name = new
    if "notes" in fields:
        new_notes = (notes or "").strip() or None
        if new_notes != item.notes:
            _log(db, actor, item, "notes", item.notes, new_notes)
            item.notes = new_notes
    return _finish(db, item)


def give(db: Session, *, actor: User, item_id: int, user_ids: list[int], qty: int,
         from_user_id: int | None = None, sent=None) -> dict:
    """Каждому из user_ids — по qty штук со склада (или от from_user_id). Всё или ничего."""
    _lock(db)
    item = _load(db, item_id)
    ids = list(dict.fromkeys(user_ids))  # без повторов, порядок как прислали
    if from_user_id is not None and from_user_id in ids:
        raise AppError(400, "err_inventory_same_person")
    people = [_active_user(db, uid) for uid in ids]
    if not people:
        raise AppError(400, "err_inventory_nobody")
    _take_from(item, from_user_id, qty * len(people), db)
    for u in people:
        _add_to(item, u.id, qty)
    _log(db, actor, item, "give", _who(db, from_user_id),
         ", ".join(f"{u.name} ×{qty}" for u in people))
    return _finish(db, item, sent, action="give", item_id=item_id)


def take_back(db: Session, *, actor: User, item_id: int, user_id: int | None = None,
              qty: int | None = None, everyone: bool = False, sent=None) -> dict:
    """На склад: от одного человека (qty=None — всё) или от всех (everyone=True)."""
    _lock(db)
    item = _load(db, item_id)
    if user_id is None and not everyone:
        raise AppError(400, "err_inventory_nobody")
    if everyone:
        if user_id is not None or qty is not None:
            raise AppError(400, "err_inventory_qty_needs_person")
        if not item.holdings:
            raise AppError(400, "err_inventory_nothing_to_return")
        back = ", ".join(f"{h.user.name} ×{h.qty}" for h in item.holdings)
        item.stock += sum(h.qty for h in item.holdings)
        item.holdings.clear()
        _log(db, actor, item, "return", back, "stock")
        return _finish(db, item, sent, action="return", item_id=item_id)
    h = _holding(item, user_id)
    if not h:
        raise AppError(400, "err_inventory_nothing_to_return")
    n = h.qty if qty is None else qty
    _take_from(item, user_id, n, db)
    item.stock += n
    _log(db, actor, item, "return", f"{_who(db, user_id)} ×{n}", "stock")
    return _finish(db, item, sent, action="return", item_id=item_id)


def restock(db: Session, *, actor: User, item_id: int, qty: int, sent=None) -> dict:
    _lock(db)
    item = _load(db, item_id)
    _log(db, actor, item, "restock", item.stock, f"+{qty}")
    item.stock += qty
    return _finish(db, item, sent, action="restock", item_id=item_id)


def write_off(db: Session, *, actor: User, item_id: int, qty: int,
              from_user_id: int | None = None, sent=None) -> dict:
    _lock(db)
    item = _load(db, item_id)
    _take_from(item, from_user_id, qty, db)
    _log(db, actor, item, "write_off", f"{_who(db, from_user_id)} ×{qty}", None)
    return _finish(db, item, sent, action="write_off", item_id=item_id)


def delete_item(db: Session, *, actor: User, item_id: int, confirm_held: bool = False) -> None:
    _lock(db)
    item = _load(db, item_id)
    held = sum(h.qty for h in item.holdings)
    if held and not confirm_held:
        raise AppError(409, "err_inventory_held", n=held)
    total = item.stock + held
    _log(db, actor, item, "deleted", f"{item.name} ×{total}", None)
    db.delete(item)
    once.forget(db, InventoryItem, item_id)
    db.commit()
