"""translations, sent_originals: тексты руководителя на языке человека (доска #82).

Две новые пустые таблицы, существующие данные не меняются.

Revision ID: a3e8d1f5c7b2
Revises: f1c3a9d7e2b4
Create Date: 2026-12-30
"""
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = 'a3e8d1f5c7b2'
down_revision: str | Sequence[str] | None = 'f1c3a9d7e2b4'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'translations',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('digest', sa.String(length=64), nullable=False),
        sa.Column('lang', sa.String(length=8), nullable=False),
        sa.Column('text', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('digest', 'lang', name='uq_translation'),
    )
    op.create_table(
        'sent_originals',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('recipients', sa.Text(), nullable=False),
        sa.Column('text', sa.Text(), nullable=False),
        sa.Column('created_by', sa.Integer(), nullable=True),
        sa.Column('created_at', sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['created_by'], ['users.id']),
        sa.PrimaryKeyConstraint('id'),
    )


def downgrade() -> None:
    op.drop_table('sent_originals')
    op.drop_table('translations')
