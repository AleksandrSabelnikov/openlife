"""Minimal SMTP channel. Configured only for cloud mode; self-hosted runs have no e-mail."""

import smtplib
from email.message import EmailMessage

from .config import settings


def configured() -> bool:
    cfg = settings()
    return bool(cfg.smtp_host and cfg.email_from)


def send(to: str, subject: str, text: str) -> None:
    cfg = settings()
    if not configured():
        return
    message = EmailMessage()
    message["From"] = cfg.email_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    with smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, timeout=10) as server:
        server.starttls()
        if cfg.smtp_user:
            server.login(cfg.smtp_user, cfg.smtp_password.get_secret_value())
        server.send_message(message)
