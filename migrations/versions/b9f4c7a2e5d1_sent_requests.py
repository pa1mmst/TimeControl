"""sent_requests: a resent create is written once (board #46)

One new table that holds the send key of a create or an inventory movement.
No existing rows are touched in either direction.

Revision ID: b9f4c7a2e5d1
Revises: e8a3f1c6b9d2
Create Date: 2026-12-23 14:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b9f4c7a2e5d1'
down_revision: Union[str, Sequence[str], None] = 'e8a3f1c6b9d2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "sent_requests",
        sa.Column("request_id", sa.String(length=64), nullable=False),
        sa.Column("entity", sa.String(length=32), nullable=False),
        sa.Column("entity_id", sa.Integer(), nullable=False),
        sa.Column("digest", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("request_id"),
    )


def downgrade() -> None:
    op.drop_table("sent_requests")
