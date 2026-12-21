"""settings table: week start for weekly pay (board #29)

One new table, nothing existing changes. Downgrade drops it: the week start
falls back to Monday, no money data is touched.

Revision ID: f7b3a1d5c9e2
Revises: e5a1c9d3b7f2
Create Date: 2026-12-21 21:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f7b3a1d5c9e2'
down_revision: Union[str, Sequence[str], None] = 'e5a1c9d3b7f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "settings",
        sa.Column("key", sa.String(length=60), nullable=False),
        sa.Column("value", sa.String(length=200), nullable=False),
        sa.PrimaryKeyConstraint("key"),
    )


def downgrade() -> None:
    op.drop_table("settings")
