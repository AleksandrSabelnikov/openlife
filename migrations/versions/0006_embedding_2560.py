"""Embedding dimension 2560 (Qwen3-Embedding-4B via A30 tailnet, non-Matryoshka).

Vectors are model-specific, and the dense search already filters rows by
``embedding_model``. The previous 384-dim column held
sentence-transformers MiniLM vectors; those rows stay reachable through
lexical search after this migration (their vectors are dropped, the model
name column keeps provenance). New recordings are embedded with the active
provider.
"""

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import VECTOR

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE memories DROP COLUMN embedding")
    op.add_column("memories", sa.Column("embedding", VECTOR(dim=2560), nullable=True))


def downgrade():
    op.execute("ALTER TABLE memories DROP COLUMN embedding")
    op.add_column("memories", sa.Column("embedding", VECTOR(dim=384), nullable=True))
