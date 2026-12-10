from alembic import context

from openlife.config import settings
from openlife.db import engine
from openlife.free_models import usage
from openlife.meetings.models import Meeting
from openlife.models import Base
from openlife.models_v2 import Insight


def run():
    assert Insight.metadata is Meeting.metadata is usage.metadata is Base.metadata
    if context.is_offline_mode():
        context.configure(
            url=settings().database_url.get_secret_value(), target_metadata=Base.metadata, literal_binds=True
        )
        with context.begin_transaction():
            context.run_migrations()
    else:
        with engine().connect() as connection:
            context.configure(connection=connection, target_metadata=Base.metadata)
            with context.begin_transaction():
                context.run_migrations()


run()
