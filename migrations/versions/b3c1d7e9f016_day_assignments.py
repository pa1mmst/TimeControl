"""day_assignments: who works on which job on a given day (board #16)

Revision ID: b3c1d7e9f016
Revises: af675026fb58
Create Date: 2026-12-17 23:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b3c1d7e9f016'
down_revision: Union[str, Sequence[str], None] = 'af675026fb58'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('day_assignments',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('work_date', sa.Date(), nullable=False),
    sa.Column('user_id', sa.Integer(), nullable=False),
    sa.Column('task_id', sa.Integer(), nullable=False),
    sa.Column('created_by', sa.Integer(), nullable=False),
    sa.Column('all_hours', sa.Numeric(precision=4, scale=2), nullable=True),
    sa.Column('created_at', sa.DateTime(), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['task_id'], ['tasks.id'], ),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('work_date', 'user_id', name='uq_day_user')
    )
    with op.batch_alter_table('day_assignments', schema=None) as batch_op:
        batch_op.create_index('ix_day_task_date', ['task_id', 'work_date'], unique=False)
        batch_op.create_index(batch_op.f('ix_day_assignments_work_date'), ['work_date'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('day_assignments', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_day_assignments_work_date'))
        batch_op.drop_index('ix_day_task_date')
    op.drop_table('day_assignments')
