"""payouts/advances: cancelled_at and cancelled_by (board #43)

A mistaken payment or advance is cancelled, not deleted. Two new nullable columns
on each table; existing rows stay NULL (= not cancelled). No amounts or dates are
touched in either direction.

Revision ID: d5e9b3a7c104
Revises: c4f8a2d6b019
Create Date: 2026-12-23 14:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd5e9b3a7c104'
down_revision: Union[str, Sequence[str], None] = 'c4f8a2d6b019'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    for table in ("payouts", "advances"):
        op.add_column(table, sa.Column("cancelled_at", sa.DateTime(), nullable=True))
        op.add_column(table, sa.Column("cancelled_by", sa.Integer(), nullable=True))


def downgrade() -> None:
    # Отменённые записи после отката снова считались бы настоящими: не даём сделать это молча.
    bind = op.get_bind()
    for table in ("payouts", "advances"):
        found = bind.execute(sa.text(
            f"SELECT COUNT(*) FROM {table} WHERE cancelled_at IS NOT NULL")).scalar()
        if found:
            raise RuntimeError(f"в {table} есть отменённые записи: откат вернул бы их в расчёт")
    for table in ("payouts", "advances"):
        with op.batch_alter_table(table) as batch:
            batch.drop_column("cancelled_by")
            batch.drop_column("cancelled_at")
