"""Grant operator access to a registered account from the server console."""

import argparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import engine
from .models import User


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("email")
    email = parser.parse_args().email.strip().casefold()
    with Session(engine()) as session, session.begin():
        user = session.scalar(select(User).where(User.email == email, User.email_verified.is_(True)))
        if user is None:
            raise SystemExit("Подтверждённый аккаунт не найден")
        user.is_admin = True
    print("Права администратора назначены")


if __name__ == "__main__":
    main()
