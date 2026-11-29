"""Embedding column without a fixed dimension.

Vectors are model-specific and queries always filter rows by
``memories.embedding_model`` first, so a fixed column dimension only
couples the schema to one provider: the default local provider emits 384
dimensions while the A30 Qwen3-Embedding-4B emits 2560, and both must
work against the same table (Iteration 003 left the base Compose stack
inconsistent with migration 0006). pgvector's dimensionless ``vector``
type stores any dimension; mixed dimensions can coexist, and after an
embedding model switch the operator reruns ``python -m openlife.reindex``
before dense search targets the old model space again.
"""

from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE memories ALTER COLUMN embedding TYPE vector")
    op.execute(
        "COMMENT ON COLUMN memories.embedding IS 'dimensionless; dimension comes from memories.embedding_model'"
    )


def downgrade():
    # Rows of another dimension (e.g. 384 from the local provider) must be
    # reindexed or purged before restoring a fixed dimension.
    op.execute("ALTER TABLE memories ALTER COLUMN embedding TYPE vector(2560)")
