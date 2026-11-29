"""Owner-scoped receipts for explicit reuse of ready recordings."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade():
    op.create_index("ix_recording_digest", "recordings", ["user_id", "sha256", "status"])
    op.create_table(
        "recording_reuse",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("request_key", sa.String(120), nullable=False),
        sa.Column("recording_id", sa.Uuid(), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "request_key"),
        sa.ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
    )
    op.create_index("ix_recording_reuse_recording_id", "recording_reuse", ["recording_id"])


def downgrade():
    op.drop_table("recording_reuse")
    op.drop_index("ix_recording_digest", table_name="recordings")
