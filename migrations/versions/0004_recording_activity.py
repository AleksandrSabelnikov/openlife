"""Durable recording progress and idempotent manual retries."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "recording_activity",
        sa.Column("recording_id", sa.Uuid(), nullable=False),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("generation", sa.Integer(), nullable=False),
        sa.Column("sequence", sa.BigInteger(), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False),
        sa.Column("cancel_requested", sa.Boolean(), nullable=False),
        sa.Column("events", JSONB(), nullable=False),
        sa.ForeignKeyConstraint(["recording_id"], ["recordings.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("recording_id"),
    )
    op.create_table(
        "recording_retries",
        sa.Column("recording_id", sa.Uuid(), nullable=False),
        sa.Column("command_id", sa.Uuid(), nullable=False),
        sa.Column("previous_run_id", sa.Uuid(), nullable=False),
        sa.Column("snapshot", JSONB(), nullable=False),
        sa.ForeignKeyConstraint(["recording_id"], ["recordings.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("recording_id", "command_id"),
        sa.UniqueConstraint("recording_id", "previous_run_id"),
    )
    # Observe the existing queue once. Don't invent phases or completion times for historical recordings.
    op.execute("""
        INSERT INTO recording_activity
            (recording_id, run_id, generation, sequence, attempt, cancel_requested, events)
        SELECT id, id, 1, CASE WHEN status = 'queued' THEN 1 ELSE 0 END, attempts, false,
               CASE WHEN status = 'queued' THEN jsonb_build_array(jsonb_build_object(
                   'sequence', 1, 'stage', 'queued', 'at', CURRENT_TIMESTAMP, 'attempt', attempts
               )) ELSE '[]'::jsonb END
        FROM recordings
    """)


def downgrade():
    op.drop_table("recording_retries")
    op.drop_table("recording_activity")
