"""worker notices (доска #49): очередь сообщений работнику

Revision ID: a1d7f4c9e3b5
Revises: b9f4c7a2e5d1
Create Date: 2026-12-23

Только новая таблица: записанные данные не меняются.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'a1d7f4c9e3b5'
down_revision: str | Sequence[str] | None = 'b9f4c7a2e5d1'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'worker_notices',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('kind', sa.String(length=8), nullable=False),
        sa.Column('ref', sa.String(length=32), nullable=False),
        sa.Column('was', sa.Text(), nullable=True),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('first_at', sa.DateTime(), nullable=False),
        sa.Column('due_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('user_id', 'kind', 'ref', name='uq_notice'),
    )
    op.create_index('ix_worker_notices_due_at', 'worker_notices', ['due_at'])


def downgrade() -> None:
    op.drop_index('ix_worker_notices_due_at', table_name='worker_notices')
    op.drop_table('worker_notices')
