"""tasks.deleted_at: удалённая по ошибке работа (доска #65).

Одна новая пустая колонка, существующие строки не меняются.

Revision ID: e4b9a2c7f5d1
Revises: d2f6b8e4a913
Create Date: 2026-12-28
"""
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = 'e4b9a2c7f5d1'
down_revision: str | Sequence[str] | None = 'd2f6b8e4a913'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('tasks', sa.Column('deleted_at', sa.DateTime(), nullable=True))


def downgrade() -> None:
    # Удалённые работы остаются отменёнными (status = cancelled) и в списках не видны.
    with op.batch_alter_table('tasks') as batch:
        batch.drop_column('deleted_at')
