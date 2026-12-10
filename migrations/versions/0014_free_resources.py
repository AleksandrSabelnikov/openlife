"""Free resource accounting; no billing or subscriptions."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("recording_activity", sa.Column("started_at", sa.DateTime(timezone=True)))
    op.add_column("recording_activity", sa.Column("finished_at", sa.DateTime(timezone=True)))
    op.add_column("tasks", sa.Column("meeting_assignee_id", sa.Uuid))
    op.alter_column("tasks", "assignee", type_=sa.String(201), existing_type=sa.String(80))
    op.add_column("object_deletions", sa.Column("storage_owner", sa.Uuid))
    op.add_column(
        "object_deletions", sa.Column("storage_bytes", sa.BigInteger, nullable=False, server_default="0")
    )
    op.add_column("users", sa.Column("blocked", sa.Boolean, nullable=False, server_default=sa.false()))
    op.create_table(
        "free_usage",
        sa.Column("owner", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("resource", sa.String(50), primary_key=True),
        sa.Column("operation", sa.String(128), primary_key=True),
        sa.Column("period", sa.Date, nullable=False),
        sa.Column("amount", sa.BigInteger, nullable=False),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("prompt_tokens", sa.Integer),
        sa.Column("completion_tokens", sa.Integer),
        sa.Column("created", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_free_usage_period", "free_usage", ["owner", "period", "resource", "state"])
    op.create_table(
        "free_policy_events",
        sa.Column("id", sa.BigInteger, primary_key=True),
        sa.Column("actor", sa.Uuid, nullable=False),
        sa.Column("owner", sa.Uuid),
        sa.Column("action", sa.String(20), nullable=False),
        sa.Column("data", JSONB, nullable=False),
        sa.Column("reason", sa.String(240), nullable=False),
        sa.Column("created", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_free_policy_owner", "free_policy_events", ["owner", "action", "id"])
    op.create_table(
        "free_usage_events",
        sa.Column("id", sa.BigInteger, primary_key=True),
        sa.Column("owner", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("resource", sa.String(50), nullable=False),
        sa.Column("operation", sa.String(128), nullable=False),
        sa.Column("period", sa.Date, nullable=False),
        sa.Column("amount", sa.BigInteger, nullable=False),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("created", sa.DateTime(timezone=True), nullable=False),
    )
    op.execute("""CREATE FUNCTION free_record_transition() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO free_usage_events(owner,resource,operation,period,amount,state,created)
        VALUES(NEW.owner,NEW.resource,NEW.operation,NEW.period,NEW.amount,NEW.state,NEW.updated);
        RETURN NEW; END $$""")
    op.execute("""CREATE TRIGGER free_usage_transition AFTER INSERT OR UPDATE OF state ON free_usage
        FOR EACH ROW EXECUTE FUNCTION free_record_transition()""")


def downgrade():
    if op.get_bind().scalar(
        sa.text("""SELECT EXISTS (SELECT 1 FROM free_usage_events)
        OR EXISTS (SELECT 1 FROM free_policy_events) OR EXISTS (SELECT 1 FROM tasks WHERE
        meeting_assignee_id IS NOT NULL OR length(assignee)>80) OR EXISTS (SELECT 1 FROM users WHERE blocked)""")
    ):
        raise RuntimeError("refusing lossy downgrade of Free usage, policies or account data")
    op.alter_column("tasks", "assignee", type_=sa.String(80), existing_type=sa.String(201))
    op.drop_column("tasks", "meeting_assignee_id")
    op.execute("DROP TRIGGER free_usage_transition ON free_usage")
    op.execute("DROP FUNCTION free_record_transition()")
    op.drop_table("free_usage_events")
    op.drop_table("free_policy_events")
    op.drop_table("free_usage")
    op.drop_column("users", "blocked")
    op.drop_column("object_deletions", "storage_owner")
    op.drop_column("object_deletions", "storage_bytes")
    op.drop_column("recording_activity", "started_at")
    op.drop_column("recording_activity", "finished_at")
