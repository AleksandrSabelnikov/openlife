"""Retain existing Groq credentials and let each owner connect other providers."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("model_keys", sa.Column("provider", sa.String(16), nullable=False, server_default="groq"))
    op.add_column("model_keys", sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()))
    op.add_column("model_keys", sa.Column("analysis", sa.String(256)))
    op.add_column(
        "model_keys",
        sa.Column("speech_models", JSONB(), nullable=False, server_default='["whisper-large-v3-turbo"]'),
    )
    op.drop_constraint("model_keys_pkey", "model_keys", type_="primary")
    op.create_primary_key("model_keys_pkey", "model_keys", ["user_id", "provider"])
    for column in ("provider", "active", "speech_models"):
        op.alter_column("model_keys", column, server_default=None)


def downgrade():
    op.execute("DELETE FROM model_keys WHERE provider <> 'groq'")
    op.drop_constraint("model_keys_pkey", "model_keys", type_="primary")
    op.create_primary_key("model_keys_pkey", "model_keys", ["user_id"])
    for column in ("provider", "active", "analysis", "speech_models"):
        op.drop_column("model_keys", column)
