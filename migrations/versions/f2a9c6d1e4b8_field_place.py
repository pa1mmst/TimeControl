"""Место поля (доска #55): пометка работнику, место и культура из Catastro/SIGPAC, кэш ответов.

Только новые пустые колонки и новая таблица; имеющиеся данные не меняются.

Revision ID: f2a9c6d1e4b8
Revises: c8e1b4d7a320
Create Date: 2026-12-24
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'f2a9c6d1e4b8'
down_revision: str | Sequence[str] | None = 'c8e1b4d7a320'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column('locations', sa.Column('note', sa.Text(), nullable=True))
    op.add_column('locations', sa.Column('place', sa.String(200), nullable=True))
    op.add_column('locations', sa.Column('crop', sa.String(40), nullable=True))
    op.create_table(
        'geo_cache',
        sa.Column('key', sa.String(200), primary_key=True),
        sa.Column('value', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table('geo_cache')
    with op.batch_alter_table('locations') as batch:
        batch.drop_column('crop')
        batch.drop_column('place')
        batch.drop_column('note')
