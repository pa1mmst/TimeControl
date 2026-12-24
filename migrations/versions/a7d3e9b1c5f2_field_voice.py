"""Голосовое «как проехать» к полю (доска #55). Отдельная таблица: имеющиеся данные не меняются.

Revision ID: a7d3e9b1c5f2
Revises: f2a9c6d1e4b8
Create Date: 2026-12-24
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'a7d3e9b1c5f2'
down_revision: str | Sequence[str] | None = 'f2a9c6d1e4b8'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'field_voices',
        sa.Column('location_id', sa.Integer(),
                  sa.ForeignKey('locations.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('rev', sa.Integer(), nullable=False),
        sa.Column('seconds', sa.Integer(), nullable=False),
        sa.Column('audio', sa.LargeBinary(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table('field_voices')
