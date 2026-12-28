"""week starts on Sunday (board #60)

The owner asked for the week to run Sunday to Saturday. Sets the existing setting once,
with an audit entry, the same way the app does it. No money record changes: debt and paid
sums do not depend on the week start. The manager can switch it back in «Деньги».
A database without a manager (a new install) keeps the default. Downgrade leaves the
setting alone: it may have been changed by hand since.

Revision ID: a6c2f0b9d160
Revises: d2f6b8e4a913
Create Date: 2026-12-28 16:00:00

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = 'a6c2f0b9d160'
down_revision: str | Sequence[str] | None = 'd2f6b8e4a913'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SUNDAY = "6"


def upgrade() -> None:
    conn = op.get_bind()
    boss = conn.execute(sa.text(
        "SELECT id FROM users WHERE is_manager = 1 ORDER BY is_active DESC, id LIMIT 1")).scalar()
    old = conn.execute(sa.text("SELECT value FROM settings WHERE key = 'week_start'")).scalar()
    if boss is None or old == SUNDAY:
        return
    conn.execute(sa.text(
        "INSERT INTO settings (key, value) VALUES ('week_start', :v) "
        "ON CONFLICT (key) DO UPDATE SET value = :v"), {"v": SUNDAY})
    conn.execute(sa.text(
        "INSERT INTO audit_log (actor_id, entity, entity_id, field, old_value, new_value, reason) "
        "VALUES (:boss, 'settings', 0, 'week_start', :old, :new, :reason)"),
        {"boss": boss, "old": old or "0", "new": SUNDAY,
         "reason": "board #60: owner asked for Sunday"})


def downgrade() -> None:
    pass
