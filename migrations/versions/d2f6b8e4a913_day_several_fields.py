"""day_assignments: человек может быть на нескольких полях в день (доска #57).

Уникальность была «день + человек», стала «день + человек + работа». Строки не меняются:
каждая прежняя расстановка новому правилу уже отвечает.

Revision ID: d2f6b8e4a913
Revises: a7d3e9b1c5f2
Create Date: 2026-12-28
"""
from collections.abc import Sequence

from alembic import op

revision: str = 'd2f6b8e4a913'
down_revision: str | Sequence[str] | None = 'a7d3e9b1c5f2'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table('day_assignments') as batch:
        batch.drop_constraint('uq_day_user', type_='unique')
        batch.create_unique_constraint('uq_day_user_task', ['work_date', 'user_id', 'task_id'])


def downgrade() -> None:
    # Если кто-то уже стоит на двух полях в один день, откат остановится с ошибкой:
    # какую расстановку выбросить, миграция не решает.
    # Копия таблицы от такой остановки мешала бы повторить.
    op.execute('DROP TABLE IF EXISTS _alembic_tmp_day_assignments')
    with op.batch_alter_table('day_assignments') as batch:
        batch.drop_constraint('uq_day_user_task', type_='unique')
        batch.create_unique_constraint('uq_day_user', ['work_date', 'user_id'])
