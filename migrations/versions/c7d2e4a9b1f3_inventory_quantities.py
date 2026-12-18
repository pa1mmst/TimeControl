"""inventory with quantities: stock on the item + inventory_holdings (board #19)

Owner (2026-12-18): tools are bought in batches (20 secateurs, 30 pairs of gloves)
and handed out to a whole crew at once. One row = one piece no longer fits.

New model:
- inventory_items: name, notes, stock (pieces in the store);
- inventory_holdings: item_id, user_id, qty (> 0), one row per item and person.

Upgrade: old rows with the same name (trimmed, case-insensitive) become one item
(the smallest id is kept); a row with no holder adds 1 to stock, a row with a holder
adds 1 to that person's holding. Distinct notes are joined with "; ".
Downgrade: every piece becomes a row again (stock -> rows without holder, holdings ->
rows with that holder); the item keeps its id on its first row. Items with no pieces
at all (everything written off) are dropped: the old model had no way to keep them.

Revision ID: c7d2e4a9b1f3
Revises: b3c1d7e9f016
Create Date: 2026-12-18 15:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c7d2e4a9b1f3'
down_revision: Union[str, Sequence[str], None] = 'b3c1d7e9f016'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _merge_key(name: str | None) -> str:
    return " ".join((name or "").split()).casefold()


def upgrade() -> None:
    """Upgrade schema and turn one-row-per-piece into quantities."""
    conn = op.get_bind()
    rows = conn.execute(sa.text(
        "SELECT id, name, holder_id, notes FROM inventory_items ORDER BY id"
    )).fetchall()

    # keep_id -> {"stock": n, "holdings": {user_id: n}, "notes": [..]}
    items: dict[int, dict] = {}
    keep_of: dict[str, int] = {}
    dropped: list[int] = []
    for row_id, name, holder_id, notes in rows:
        key = _merge_key(name)
        keep = keep_of.setdefault(key, row_id)
        if keep != row_id:
            dropped.append(row_id)
        item = items.setdefault(keep, {"stock": 0, "holdings": {}, "notes": []})
        if holder_id is None:
            item["stock"] += 1
        else:
            item["holdings"][holder_id] = item["holdings"].get(holder_id, 0) + 1
        note = (notes or "").strip()
        if note and note not in item["notes"]:
            item["notes"].append(note)

    # Table rebuild first (SQLite batch: copy -> drop -> rename), while nothing
    # references inventory_items yet: holdings are created afterwards.
    with op.batch_alter_table('inventory_items', schema=None) as batch_op:
        batch_op.add_column(sa.Column('stock', sa.Integer(), nullable=False, server_default='0'))
        batch_op.drop_column('holder_id')
        batch_op.create_check_constraint('ck_inventory_stock', 'stock >= 0')

    op.create_table('inventory_holdings',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('item_id', sa.Integer(), nullable=False),
    sa.Column('user_id', sa.Integer(), nullable=False),
    sa.Column('qty', sa.Integer(), nullable=False),
    sa.CheckConstraint('qty > 0', name='ck_holding_qty'),
    sa.ForeignKeyConstraint(['item_id'], ['inventory_items.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('item_id', 'user_id', name='uq_holding_item_user')
    )
    with op.batch_alter_table('inventory_holdings', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_inventory_holdings_user_id'), ['user_id'], unique=False)

    for row_id in dropped:
        conn.execute(sa.text("DELETE FROM inventory_items WHERE id = :id"), {"id": row_id})
    for keep, item in items.items():
        conn.execute(
            sa.text("UPDATE inventory_items SET stock = :stock, notes = :notes WHERE id = :id"),
            {"stock": item["stock"], "notes": "; ".join(item["notes"]) or None, "id": keep},
        )
        for user_id, qty in item["holdings"].items():
            conn.execute(
                sa.text("INSERT INTO inventory_holdings (item_id, user_id, qty) "
                        "VALUES (:item, :user, :qty)"),
                {"item": keep, "user": user_id, "qty": qty},
            )


def downgrade() -> None:
    """Back to one row per piece."""
    conn = op.get_bind()
    items = conn.execute(sa.text(
        "SELECT id, name, notes, stock FROM inventory_items ORDER BY id"
    )).fetchall()
    holdings: dict[int, list[tuple[int, int]]] = {}
    for item_id, user_id, qty in conn.execute(sa.text(
        "SELECT item_id, user_id, qty FROM inventory_holdings ORDER BY item_id, user_id"
    )).fetchall():
        holdings.setdefault(item_id, []).append((user_id, qty))

    with op.batch_alter_table('inventory_holdings', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_inventory_holdings_user_id'))
    op.drop_table('inventory_holdings')

    with op.batch_alter_table('inventory_items', schema=None) as batch_op:
        batch_op.drop_constraint('ck_inventory_stock', type_='check')
        batch_op.add_column(sa.Column('holder_id', sa.Integer(), nullable=True))
        batch_op.create_foreign_key('fk_inventory_items_holder_id', 'users', ['holder_id'], ['id'])
        batch_op.drop_column('stock')

    for item_id, name, notes, stock in items:
        pieces: list[int | None] = [None] * (stock or 0)
        for user_id, qty in holdings.get(item_id, []):
            pieces += [user_id] * qty
        if not pieces:
            conn.execute(sa.text("DELETE FROM inventory_items WHERE id = :id"), {"id": item_id})
            continue
        conn.execute(sa.text("UPDATE inventory_items SET holder_id = :h WHERE id = :id"),
                     {"h": pieces[0], "id": item_id})
        for holder in pieces[1:]:
            conn.execute(
                sa.text("INSERT INTO inventory_items (name, holder_id, notes) "
                        "VALUES (:name, :h, :notes)"),
                {"name": name, "h": holder, "notes": notes},
            )
