"""Resume owner-scoped chats; legacy questions remain independent."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("chat_turns", sa.Column("thread_id", sa.Uuid()))
    op.add_column("chat_turns", sa.Column("context", JSONB()))


def downgrade():
    op.drop_column("chat_turns", "context")
    op.drop_column("chat_turns", "thread_id")
