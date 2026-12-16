"""Personal Groq credentials, encrypted outside the database."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "model_keys",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("encrypted", sa.LargeBinary(), nullable=False),
        sa.Column("models", JSONB(), nullable=False),
    )


def downgrade():
    op.drop_table("model_keys")
