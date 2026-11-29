"""Product expansion: profiles, sessions, duration, tasks fields, chat history,
notifications, webhooks, password resets, conversation marks and bookmarks.

All additions are nullable or defaulted; existing rows keep working. The first
registered user becomes the operator (self-hosted documented mechanism); the
backfill assigns ``is_admin`` to the oldest consent holder.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    # --- users: profile, operator flag, onboarding step, created_at ---
    op.add_column("users", sa.Column("name", sa.String(length=80), nullable=True))
    op.add_column(
        "users",
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.add_column(
        "users", sa.Column("is_admin", sa.Boolean(), server_default=sa.text("false"), nullable=False)
    )
    op.add_column("users", sa.Column("onboarding", sa.Integer(), server_default="0", nullable=False))
    op.add_column(
        "users", sa.Column("email_verified", sa.Boolean(), server_default=sa.text("true"), nullable=False)
    )
    # Self-hosted operator: the user with the oldest consent record predates the flag.
    op.execute(
        """
        UPDATE users u SET is_admin = true
        FROM (SELECT user_id FROM consents ORDER BY updated_at ASC, user_id LIMIT 1) oldest
        WHERE u.id = oldest.user_id
        """
    )

    # --- logins: session listing metadata ---
    op.add_column(
        "logins",
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.add_column("logins", sa.Column("user_agent", sa.String(length=200), nullable=True))

    # --- recordings: measured duration, title, detected media format ---
    op.add_column("recordings", sa.Column("duration_seconds", sa.Integer(), nullable=True))
    op.add_column("recordings", sa.Column("title", sa.String(length=120), nullable=True))
    op.add_column("recordings", sa.Column("media_format", sa.String(length=32), nullable=True))

    # --- tasks: manual origin and editable fields ---
    op.alter_column("tasks", "segment_id", nullable=True)
    op.add_column(
        "tasks", sa.Column("origin", sa.String(length=16), server_default="transcript", nullable=False)
    )
    op.add_column("tasks", sa.Column("deadline", sa.Date(), nullable=True))
    op.add_column("tasks", sa.Column("assignee", sa.String(length=80), nullable=True))
    op.add_column(
        "tasks", sa.Column("priority", sa.String(length=8), server_default="normal", nullable=False)
    )

    # --- password resets (one-time, 1 h) ---
    op.create_table(
        "password_resets",
        sa.Column("token_hash", sa.String(length=64), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )

    # --- chat turns (persisted history) ---
    op.create_table(
        "chat_turns",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("mode", sa.String(length=16), nullable=False),
        sa.Column("claims", JSONB(), nullable=False),
        sa.Column("usage", JSONB(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_chat_turns_user_time", "chat_turns", ["user_id", "created_at"])

    # --- notifications (server-side, per user) ---
    op.create_table(
        "notifications",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=40), nullable=False),
        sa.Column("payload", JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_notifications_user_time", "notifications", ["user_id", "created_at"])

    # --- webhooks (opt-in, per user) ---
    op.create_table(
        "webhooks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("url", sa.String(length=500), nullable=False),
        sa.Column("events", sa.String(length=160), nullable=False),
        sa.Column("secret", sa.String(length=64), nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_webhooks_user", "webhooks", ["user_id"])

    # --- conversation marks ("important moment") and bookmarks ---
    op.create_table(
        "conversation_marks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("recording_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("start", sa.Float(), nullable=False),
        sa.Column("end", sa.Float(), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
        sa.UniqueConstraint("recording_id", "user_id", "start"),
    )
    op.create_table(
        "bookmarks",
        sa.Column("user_id", sa.Uuid(), primary_key=True),
        sa.Column("recording_id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
    )


def downgrade():
    op.drop_table("bookmarks")
    op.drop_table("conversation_marks")
    op.drop_table("webhooks")
    op.drop_table("notifications")
    op.drop_table("chat_turns")
    op.drop_table("password_resets")
    op.alter_column("tasks", "segment_id", nullable=False)
    op.drop_column("tasks", "priority")
    op.drop_column("tasks", "assignee")
    op.drop_column("tasks", "deadline")
    op.drop_column("tasks", "origin")
    op.drop_column("recordings", "media_format")
    op.drop_column("recordings", "title")
    op.drop_column("recordings", "duration_seconds")
    op.drop_column("logins", "user_agent")
    op.drop_column("logins", "created_at")
    op.drop_column("users", "email_verified")
    op.drop_column("users", "onboarding")
    op.drop_column("users", "is_admin")
    op.drop_column("users", "created_at")
    op.drop_column("users", "name")
