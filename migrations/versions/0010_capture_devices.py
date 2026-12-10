"""Optional device labels on existing authenticated sessions; no data backfill."""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "capture_devices",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column(
            "login_hash",
            sa.String(64),
            sa.ForeignKey("logins.token_hash", ondelete="CASCADE"),
            unique=True,
            nullable=False,
        ),
        sa.Column("label", sa.String(80), nullable=False),
        sa.Column("platform", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_capture_devices_user_id", "capture_devices", ["user_id"])


def downgrade():
    # Older app releases can run with the extra table present. Refuse a lossy downgrade.
    if op.get_bind().scalar(sa.text("select exists(select 1 from capture_devices)")):
        raise RuntimeError("registered devices exist; keep revision 0010 or explicitly revoke them first")
    op.drop_table("capture_devices")
