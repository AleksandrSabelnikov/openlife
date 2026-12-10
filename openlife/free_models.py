"""Metadata for the SQL accounting queries (also visible to Alembic autogenerate)."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from .models import Base

usage = sa.Table(
    "free_usage",
    Base.metadata,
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
    sa.Index("ix_free_usage_period", "owner", "period", "resource", "state"),
)
policy_events = sa.Table(
    "free_policy_events",
    Base.metadata,
    sa.Column("id", sa.BigInteger, primary_key=True),
    sa.Column("actor", sa.Uuid, nullable=False),
    sa.Column("owner", sa.Uuid),
    sa.Column("action", sa.String(20), nullable=False),
    sa.Column("data", JSONB, nullable=False),
    sa.Column("reason", sa.String(240), nullable=False),
    sa.Column("created", sa.DateTime(timezone=True), nullable=False),
    sa.Column("expires", sa.DateTime(timezone=True)),
    sa.Index("ix_free_policy_owner", "owner", "action", "id"),
)
usage_events = sa.Table(
    "free_usage_events",
    Base.metadata,
    sa.Column("id", sa.BigInteger, primary_key=True),
    sa.Column("owner", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    sa.Column("resource", sa.String(50), nullable=False),
    sa.Column("operation", sa.String(128), nullable=False),
    sa.Column("period", sa.Date, nullable=False),
    sa.Column("amount", sa.BigInteger, nullable=False),
    sa.Column("state", sa.String(12), nullable=False),
    sa.Column("created", sa.DateTime(timezone=True), nullable=False),
)
