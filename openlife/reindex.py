"""Operator-only, consent-gated and restartable embedding migration."""

import argparse
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import engine
from .models import Memory, TranscriptSegment
from .models_gateway import embedding_provider, vectors
from .privacy import can_process, lock_user


def reindex(owner: UUID, batch_size=16) -> int:
    provider = embedding_provider()
    total = 0
    while True:
        with Session(engine()) as session, session.begin():
            lock_user(session, owner)
            if not can_process(session, owner):
                raise ValueError("processing_consent_required")
            rows = session.execute(
                select(Memory, TranscriptSegment.text)
                .join(
                    TranscriptSegment,
                    (TranscriptSegment.id == Memory.segment_id)
                    & (TranscriptSegment.user_id == Memory.user_id),
                )
                .where(Memory.user_id == owner, Memory.embedding_model != provider.name)
                .order_by(Memory.id)
                .limit(batch_size)
                .with_for_update(of=Memory)
            ).all()
            if not rows:
                break
            values = [row.summary if row.evidence == "user_edited" else text for row, text in rows]
            for (row, _), vector in zip(rows, vectors(provider, values), strict=True):
                row.embedding, row.embedding_model = vector, provider.name
            total += len(rows)
    return total


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--owner", required=True, type=UUID)
    parser.add_argument("--batch-size", type=int, choices=range(1, 65), default=16, metavar="1..64")
    args = parser.parse_args()
    print(f"Reindexed: {reindex(args.owner, args.batch_size)}")


if __name__ == "__main__":
    main()
