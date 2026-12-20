"""invite links for new people (board #24)

Two new tables, nothing existing changes:
- invites: one-time deep link for a pre-added person (7 days, can be revoked);
  a partial unique index keeps at most one unused, unrevoked link per person;
- invite_openings: which Telegram account opened which link (the phone number
  arrives in a separate message without the code).

Downgrade drops both tables: links already sent stop working, linked accounts stay.

Revision ID: e5a1c9d3b7f2
Revises: c7d2e4a9b1f3
Create Date: 2026-12-20 16:30:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e5a1c9d3b7f2'
down_revision: Union[str, Sequence[str], None] = 'c7d2e4a9b1f3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "invites",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("token", sa.String(length=64), nullable=False),
        sa.Column("created_by", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("used_at", sa.DateTime(), nullable=True),
        sa.Column("used_tg_id", sa.Integer(), nullable=True),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_invites_user_id", "invites", ["user_id"])
    op.create_index("ix_invites_token", "invites", ["token"], unique=True)
    op.create_index(
        "uq_invite_pending_user", "invites", ["user_id"], unique=True,
        sqlite_where=sa.text("used_at IS NULL AND revoked_at IS NULL"),
    )
    op.create_table(
        "invite_openings",
        sa.Column("tg_id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("invite_id", sa.Integer(), nullable=False),
        sa.Column("manager_told", sa.Boolean(), server_default="0", nullable=False),
        sa.Column("wrong_phone", sa.Boolean(), server_default="0", nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["invite_id"], ["invites.id"]),
        sa.PrimaryKeyConstraint("tg_id"),
    )


def downgrade() -> None:
    op.drop_table("invite_openings")
    op.drop_table("invites")
