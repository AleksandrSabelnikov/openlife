"""Grant operator access to a registered account from the server console."""

import argparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import engine
from .models import User


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("login")
    login = parser.parse_args().login.strip().casefold()
    with Session(engine()) as session, session.begin():
        user = session.scalar(select(User).where(User.email == login))
        if user is None or ("@" in login and not user.email_verified):
            raise SystemExit("Аккаунт не найден или почта не подтверждена")
        user.is_admin = True
    print("Права администратора назначены")


if __name__ == "__main__":
    main()
