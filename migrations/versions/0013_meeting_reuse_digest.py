"""Bind repeat meeting uploads to their exact original request."""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("recording_reuse", sa.Column("meeting_digest", sa.String(64), nullable=True))


def downgrade():
    op.drop_column("recording_reuse", "meeting_digest")
