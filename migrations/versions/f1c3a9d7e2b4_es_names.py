"""es_names: испанские названия для отчёта заказчику (доска #79).

Новая пустая таблица, существующие данные не меняются.

Revision ID: f1c3a9d7e2b4
Revises: e4b9a2c7f5d1
Create Date: 2026-12-29
"""
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = 'f1c3a9d7e2b4'
down_revision: str | Sequence[str] | None = 'e4b9a2c7f5d1'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'es_names',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('source', sa.String(length=200), nullable=False),
        sa.Column('es', sa.String(length=200), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('source', name='uq_es_name_source'),
    )


def downgrade() -> None:
    op.drop_table('es_names')
