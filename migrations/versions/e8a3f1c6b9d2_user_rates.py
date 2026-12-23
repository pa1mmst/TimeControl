"""user_rates: rate with a start date (board #44)

A new table only. No rows are written and no existing data is touched: a person with no
history rows keeps users.hourly_rate for every day, and recorded hours keep their
rate_snapshot.

Revision ID: e8a3f1c6b9d2
Revises: d5e9b3a7c104
Create Date: 2026-12-23 18:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e8a3f1c6b9d2'
down_revision: Union[str, Sequence[str], None] = 'd5e9b3a7c104'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "user_rates",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("from_date", sa.Date(), nullable=False),
        sa.Column("rate", sa.Numeric(precision=8, scale=2), nullable=False),
        sa.Column("entered_on", sa.Date(), nullable=True),
        sa.UniqueConstraint("user_id", "from_date", name="uq_rate_user_date"),
    )
    op.create_index("ix_user_rates_user_id", "user_rates", ["user_id"])


def downgrade() -> None:
    # Записанные часы и текущая ставка остаются; теряются только даты смены ставок.
    op.drop_table("user_rates")
