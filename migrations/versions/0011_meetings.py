"""Meetings sidecars only: preserve the shared recording, transcript and task tables."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "meeting_workspaces",
        sa.Column("recording_id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("info", JSONB, nullable=False),
        sa.Column("edits", JSONB, nullable=False),
        sa.Column("protocol", JSONB, nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("archived", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
    )
    op.create_index("ix_meeting_workspaces_user_id", "meeting_workspaces", ["user_id"])
    op.create_table(
        "meeting_changes",
        sa.Column(
            "recording_id",
            sa.Uuid(),
            sa.ForeignKey("meeting_workspaces.recording_id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("version", sa.Integer(), primary_key=True),
        sa.Column("operation", sa.String(32), nullable=False),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("delta", JSONB, nullable=False),
    )
    op.create_table(
        "meeting_templates",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("spec", JSONB, nullable=False),
    )
    op.create_index("ix_meeting_templates_user_id", "meeting_templates", ["user_id"])


def downgrade():
    if op.get_bind().scalar(
        sa.text("select exists(select from meeting_workspaces) or exists(select from meeting_templates)")
    ):
        raise RuntimeError("meeting workspaces or templates exist; refusing lossy downgrade")
    for table in ("meeting_changes", "meeting_workspaces", "meeting_templates"):
        op.drop_table(table)
