"""payouts.for_week: which week a payment is for (board #32)

One new nullable column, existing rows stay NULL ("not for a single week").
Downgrade drops it: those payments then close weeks oldest-first, like the rest.
Amounts are untouched in both directions.

Revision ID: a9d4c2e8f105
Revises: f7b3a1d5c9e2
Create Date: 2026-12-22 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a9d4c2e8f105'
down_revision: Union[str, Sequence[str], None] = 'f7b3a1d5c9e2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("payouts") as batch:
        batch.add_column(sa.Column("for_week", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("payouts") as batch:
        batch.drop_column("for_week")
