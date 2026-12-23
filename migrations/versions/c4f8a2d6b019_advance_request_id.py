"""advances.request_id: a resent advance is written once (board #42)

One new nullable column with a unique index; existing rows stay NULL.
No amounts or dates are touched in either direction.

Revision ID: c4f8a2d6b019
Revises: a9d4c2e8f105
Create Date: 2026-12-23 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c4f8a2d6b019'
down_revision: Union[str, Sequence[str], None] = 'a9d4c2e8f105'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("advances", sa.Column("request_id", sa.String(length=64), nullable=True))
    op.create_index("uq_advance_request", "advances", ["request_id"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_advance_request", table_name="advances")
    with op.batch_alter_table("advances") as batch:
        batch.drop_column("request_id")
