"""work_entries.job_fields: поля работы, какими они были, пока часы записывали (доска #50).

Колонка пустая; существующие часы, суммы и ставки не меняются.

Revision ID: c8e1b4d7a320
Revises: a1d7f4c9e3b5
Create Date: 2026-12-23
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'c8e1b4d7a320'
down_revision: str | Sequence[str] | None = 'a1d7f4c9e3b5'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('work_entries', sa.Column('job_fields', sa.String(200), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('work_entries') as batch:
        batch.drop_column('job_fields')
