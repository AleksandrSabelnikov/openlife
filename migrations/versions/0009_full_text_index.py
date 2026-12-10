"""Generated tsvector columns and GIN indexes for lexical search.

Global search and the lexical half of hybrid memory search computed
``to_tsvector('simple', ...)`` inline on every request (sequential scan).
The stored generated columns let Postgres use GIN indexes; the queries
in ``openlife/api_product.py`` and ``openlife/memory_v2.py`` read the
columns instead of recomputing them.
"""

from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        "ALTER TABLE transcript_segments "
        "ADD COLUMN tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED"
    )
    op.create_index("ix_transcript_segments_tsv", "transcript_segments", ["tsv"], postgresql_using="gin")
    op.execute(
        "ALTER TABLE tasks ADD COLUMN tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', description)) STORED"
    )
    op.create_index("ix_tasks_tsv", "tasks", ["tsv"], postgresql_using="gin")
    op.execute(
        "ALTER TABLE insights ADD COLUMN tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', value)) STORED"
    )
    op.create_index("ix_insights_tsv", "insights", ["tsv"], postgresql_using="gin")


def downgrade():
    op.drop_index("ix_insights_tsv", table_name="insights")
    op.drop_column("insights", "tsv")
    op.drop_index("ix_tasks_tsv", table_name="tasks")
    op.drop_column("tasks", "tsv")
    op.drop_index("ix_transcript_segments_tsv", table_name="transcript_segments")
    op.drop_column("transcript_segments", "tsv")
