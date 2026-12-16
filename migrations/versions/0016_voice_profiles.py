"""Opt-in local voice matching. Never used for authentication."""

import sqlalchemy as sa
from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "voice_profiles",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("model", sa.String(64), nullable=False),
        sa.Column("signature", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.add_column(
        "speakers", sa.Column("owner_hint", sa.Boolean(), nullable=False, server_default=sa.false())
    )


def downgrade():
    op.drop_column("speakers", "owner_hint")
    op.drop_table("voice_profiles")
