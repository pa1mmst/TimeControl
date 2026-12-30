"""Голосом: инвентарь (доска #78)."""
from app.services.command import draft as d
from app.services.command.plan import Planner, Step, Thing, handles, same_text


def _have(p: Planner, item: Thing, who: int | str | None) -> int:
    """Сколько на складе (who=None) или у человека, с учётом уже сказанного в этой фразе."""
    if (item.ref, who) not in p.stock:
        if item.new:
            n = 0
        elif who is None:
            n = item.row.stock
        else:
            n = sum(h.qty for h in item.row.holdings if h.user_id == who)
        p.stock[(item.ref, who)] = n
    return p.stock[(item.ref, who)]


def _move(p: Planner, item: Thing, who: int | str | None, n: int) -> None:
    p.stock[(item.ref, who)] = _have(p, item, who) + n


def _pcs(p: Planner, n: int) -> str:
    return p.t("cmd_pcs", n=n)


@handles("item_new")
def item_new(p: Planner, c: d.ItemNew, i: int) -> None:
    ref = f"$c{i}"
    name = p.text(i, "name", c.name, p.t("cmd_q_name_item"))
    qty = int(p.number(i, "qty", c.qty, p.t("cmd_q_qty"), unit=p.t("cmd_pcs_unit"), whole=True))
    old = next((x for x in p.all("item").values() if same_text(x.name, name)), None)
    s = p.step(i)
    if old:  # то же имя сервер прибавит к старому предмету
        p.add("item", c.ref, old)
        s.notes.append(p.t("cmd_note_same_item", name=old.name))
        _move(p, old, None, qty)
    else:
        item = Thing(ref, name)
        p.add("item", c.ref, item)
        _move(p, item, None, qty)
    s.row(name, _pcs(p, qty), note=c.note or "", big=True)
    s.call("POST", "/api/inventory", {
        "name": name, "qty": qty, "notes": c.note, "request_id": p.sent(i)}, save=ref)


@handles("item_edit")
def item_edit(p: Planner, c: d.ItemEdit, i: int) -> None:
    item = p.one("item", c.item, i)
    if item.new:
        raise p.stop("cmd_no_change")
    s = p.step(i, item.name)
    body = {}
    if c.name:
        if any(same_text(x.name, c.name) and x.ref != item.ref for x in p.all("item").values()):
            raise p.stop("err_item_name_taken", name=c.name)
        s.row(p.t("cmd_name"), c.name, was=item.name)
        body["name"] = c.name
    if c.note:
        s.row(p.t("cmd_note"), c.note, was=item.row.notes or "")
        body["notes"] = c.note
    elif c.clear and item.row.notes:
        s.row(p.t("cmd_note"), p.t("cmd_none"), was=item.row.notes)
        body["notes"] = None
    if not body:
        raise p.stop("cmd_no_change")
    s.call("PATCH", f"/api/inventory/{item.ref}", body)


@handles("item_delete")
def item_delete(p: Planner, c: d.ItemDelete, i: int) -> None:
    item = p.one("item", c.item, i)
    if item.new:
        raise p.stop("cmd_no_change")
    held = item.row.holdings
    s = p.step(i)
    s.gone = True
    s.row(item.name, _pcs(p, item.row.stock + sum(h.qty for h in held)), big=True)
    if held:
        # Как на экране: сначала всё на склад. Выдадут ещё, пока думали, — сервер не удалит.
        s.notes.append(p.t("cmd_note_item_held", names=", ".join(
            f"{h.user.name} ×{h.qty}" for h in held)))
        s.call("POST", f"/api/inventory/{item.ref}/return",
               {"all": True, "request_id": p.sent(i)})
    s.call("DELETE", f"/api/inventory/{item.ref}")


@handles("give")
def give(p: Planner, c: d.Give, i: int) -> None:
    item = p.one("item", c.item, i)
    giver = None if c.giver is None else p.one("person", c.giver, i)
    people = [w for w in p.people(c, i) if giver is None or w.ref != giver.ref]
    if not people:
        raise p.stop("err_inventory_same_person")
    qty = int(p.number(i, "qty", c.qty or 1, p.t("cmd_q_qty"), whole=True))
    source = giver.ref if giver else None
    have, need = _have(p, item, source), qty * len(people)
    if have < need:
        if giver:
            raise p.stop("err_inventory_not_enough_person",
                         item=item.name, name=giver.name, have=have, need=need)
        raise p.stop("err_inventory_not_enough_stock", item=item.name, have=have, need=need)
    s = p.step(i, item.name)
    s.notes.append(p.t("cmd_note_from_person", name=giver.name) if giver
                   else p.t("cmd_note_from_stock", n=have - need))
    _move(p, item, source, -need)
    for w in people:
        s.row(w.name, _pcs(p, qty))
        _move(p, item, w.ref, qty)
    s.call("POST", f"/api/inventory/{item.ref}/give", {
        "user_ids": [w.ref for w in people], "qty": qty, "from_user_id": source,
        "request_id": p.sent(i)})


@handles("return")
def take_back(p: Planner, c: d.Return, i: int) -> None:
    item = None if c.item is None else p.one("item", c.item, i)

    def holders() -> list[Thing]:
        ids = {h.user_id: h.user.name for x in ([item] if item else p.all("item").values())
               if not x.new for h in x.row.holdings}
        return [Thing(uid, name, row=uid) for uid, name in
                sorted(ids.items(), key=lambda x: x[1].lower())]

    people = p.people(c, i, holders)
    s = p.step(i, item.name if item else "")
    for w in people:
        items = [item] if item else [x for x in p.all("item").values() if _have(p, x, w.ref)]
        if not items:
            s.row(w.name, note=p.t("cmd_note_holds_none"), off=True)
        for x in items:
            _return(p, s, i, w, x, c.qty, named=item is not None)
    if not s.rows:
        raise p.stop("err_inventory_nothing_to_return")


def _return(p: Planner, s: Step, i: int, w: Thing, x: Thing, qty: int | None, *,
            named: bool) -> None:
    have = _have(p, x, w.ref)
    n = qty or have
    what = "" if named else f"{x.name}, "
    if not have:
        s.row(w.name, note=p.t("cmd_note_holds_none"), off=True)
    elif n > have:
        s.row(w.name, what + _pcs(p, n), note=p.t("cmd_note_holds_only", n=have), off=True)
    else:
        s.row(w.name, what + _pcs(p, n))
        _move(p, x, w.ref, -n)
        _move(p, x, None, n)
        s.call("POST", f"/api/inventory/{x.ref}/return", {
            "user_id": w.ref, "qty": n, "request_id": p.sent(i, w.ref, x.ref)},
            who=f"{w.name}, {x.name}")


@handles("restock")
def restock(p: Planner, c: d.Restock, i: int) -> None:
    item = p.one("item", c.item, i)
    qty = int(p.number(i, "qty", c.qty, p.t("cmd_q_qty"), unit=p.t("cmd_pcs_unit"), whole=True))
    s = p.step(i)
    have = _have(p, item, None)
    s.row(item.name, f"+{_pcs(p, qty)}", big=True, note=p.t("cmd_note_will_be", n=have + qty))
    _move(p, item, None, qty)
    s.call("POST", f"/api/inventory/{item.ref}/restock", {"qty": qty, "request_id": p.sent(i)})


@handles("write_off")
def write_off(p: Planner, c: d.WriteOff, i: int) -> None:
    item = p.one("item", c.item, i)
    qty = int(p.number(i, "qty", c.qty or 1, p.t("cmd_q_qty"), whole=True))
    who = None if c.person is None else p.one("person", c.person, i)
    if who is None and _have(p, item, None) < qty and not item.new:
        # На складе столько нет: значит, сломалось у кого-то из тех, кто держит.
        holds = [Thing(h.user_id, h.user.name, _pcs(p, h.qty), h) for h in item.row.holdings
                 if h.qty >= qty]
        if holds:
            who = p.choose(f"c{i}.person", i, "person",
                           p.t("cmd_q_whose", item=item.name), among=holds)
    have = _have(p, item, who.ref if who else None)
    if have < qty:
        if who:
            raise p.stop("err_inventory_not_enough_person",
                         item=item.name, name=who.name, have=have, need=qty)
        raise p.stop("err_inventory_not_enough_stock", item=item.name, have=have, need=qty)
    s = p.step(i)
    s.row(item.name, f"−{_pcs(p, qty)}", big=True,
          note=p.t("cmd_note_from_person", name=who.name) if who
          else p.t("cmd_note_from_stock", n=have - qty))
    _move(p, item, who.ref if who else None, -qty)
    s.call("POST", f"/api/inventory/{item.ref}/write-off", {
        "qty": qty, "from_user_id": who.ref if who else None, "request_id": p.sent(i)})
