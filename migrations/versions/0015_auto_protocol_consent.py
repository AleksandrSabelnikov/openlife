"""Separate opt-in for automatic structuring of new transcripts."""

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "chat_consents",
        sa.Column("auto_protocol", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade():
    op.drop_column("chat_consents", "auto_protocol")
