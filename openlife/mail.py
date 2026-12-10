"""TLS SMTP delivery of one-time email verification codes."""

import smtplib
import ssl
from email.message import EmailMessage
from html import escape

from .config import settings


def configured() -> bool:
    cfg = settings()
    return bool(cfg.smtp_host and cfg.email_from)


def _connect(cfg):
    if cfg.smtp_ssl:
        return smtplib.SMTP_SSL(
            cfg.smtp_host, cfg.smtp_port, context=ssl.create_default_context(), timeout=15
        )
    server = smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, timeout=15)
    server.starttls(context=ssl.create_default_context())
    return server


def send(to: str, subject: str, text: str, html: str | None = None) -> None:
    cfg = settings()
    if not configured():
        return
    message = EmailMessage()
    message["From"] = cfg.email_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    if not html:
        html = (
            f'<html lang="ru"><body style="font:16px Arial;color:#171717;background:#eee;padding:24px">'
            f'<main style="background:white;padding:24px"><small>OpenLife</small><h2>{escape(subject)}</h2>'
            f"<p>{escape(text)}</p></main></body></html>"
        )
    message.add_alternative(html, subtype="html")
    with _connect(cfg) as server:
        if cfg.smtp_user:
            server.login(cfg.smtp_user, cfg.smtp_password.get_secret_value())
        server.send_message(message)


_COPY = {
    "register": (
        "Подтвердите почту в OpenLife",
        "Подтвердите адрес электронной почты",
        "Вернитесь в форму регистрации OpenLife и введите код из этого письма, чтобы создать аккаунт.",
        "Если вы не регистрировались, просто проигнорируйте это письмо. Учётная запись не будет создана без вашего подтверждения.",
    ),
    "reset": (
        "Код восстановления пароля OpenLife",
        "Подтвердите смену пароля",
        "Введите этот код в форме восстановления OpenLife и задайте новый пароль.",
        "Если вы не запрашивали смену пароля, просто проигнорируйте это письмо. Пароль останется прежним.",
    ),
}


def build_code_email(to: str, code: str, purpose: str, expires_minutes: int = 15) -> EmailMessage:
    """MIME letter with the code in plain text and a simple HTML alternative.

    No external images or links: the letter must work in a plain-text client
    and the code must copy cleanly into the form.
    """
    subject, title, intro, footer = _COPY[purpose]
    validity = f"Срок действия: {expires_minutes} мин. с момента запроса."
    resend = "Если время истекло, запросите код ещё раз. После повторной отправки подходит только новый код."
    message = EmailMessage()
    message["Subject"] = subject
    message["To"] = to
    message.set_content(
        f"OpenLife · {to}\n\n{title}\n\n{intro}\n\n"
        f"Код подтверждения:\n{code}\n\n"
        f"{validity}\n{resend}\n\nНикому не сообщайте код.\n"
        f"{footer}\n\nАвтоматическое письмо, отвечать на него не нужно.\n"
    )
    message.add_alternative(
        f"""<!doctype html>
    <html lang="ru">
    <head>
        <meta charset="utf-8">
        <meta name="viewport"
              content="width=device-width, initial-scale=1.0">
        <title>{escape(str(title))}</title>
    </head>

    <body style="
        margin:0;
        padding:0;
        background-color:#eeeeef;
        color:#171717;
        font-family:Arial,Helvetica,sans-serif;
        -webkit-text-size-adjust:100%;
    ">

    <!-- Preview text -->
    <div style="
        display:none;
        max-height:0;
        overflow:hidden;
        opacity:0;
        mso-hide:all;
    ">
        Ваш одноразовый код для OpenLife.
    </div>

    <table role="presentation"
           width="100%"
           cellpadding="0"
           cellspacing="0"
           border="0"
           style="background-color:#eeeeef;">

    <tr>
    <td align="center" style="padding:40px 16px;">

    <table role="presentation"
           width="100%"
           cellpadding="0"
           cellspacing="0"
           border="0"
           style="max-width:480px;">

    <!-- BRAND -->

    <tr>
    <td align="center" style="padding:0 0 28px;">

        <span style="
            font-size:32px;
            font-weight:700;
            letter-spacing:-1.8px;
            color:#171717;
        ">openlife.</span>

    </td>
    </tr>

    <!-- MAIN CARD -->

    <tr>
    <td bgcolor="#ffffff" style="
        background-color:#ffffff;
        border:1px solid #e1e1e3;
        border-radius:24px;
        padding:36px 24px;
    ">

    <table role="presentation"
           width="100%"
           cellpadding="0"
           cellspacing="0"
           border="0">

    <!-- TITLE -->

    <tr>
    <td align="center">

        <h1 style="
            margin:0 0 12px;
            font-size:26px;
            line-height:1.25;
            font-weight:700;
            letter-spacing:-0.8px;
            color:#171717;
        ">
            {escape(str(title))}
        </h1>

        <p style="
            margin:0 0 28px;
            font-size:15px;
            line-height:1.65;
            color:#66666b;
        ">
            {escape(str(intro))}
        </p>

    </td>
    </tr>

    <!-- OTP CODE -->

    <tr>
    <td align="center"
        bgcolor="#f4f4f5"
        style="
            background-color:#f4f4f5;
            border:1px solid #e9e9eb;
            border-radius:18px;
            padding:24px 12px;
        ">

        <p style="
            margin:0 0 14px;
            font-size:10px;
            line-height:1.5;
            font-weight:700;
            letter-spacing:1.6px;
            color:#77777c;
        ">
            ВАШ ОДНОРАЗОВЫЙ КОД
        </p>

        <p dir="ltr" style="
            margin:0;
            font-family:'Courier New',monospace;
            font-size:34px;
            line-height:1.3;
            font-weight:700;
            letter-spacing:5px;
            color:#171717;
            white-space:nowrap;
            user-select:all;
        ">
            {escape(str(code))}
        </p>

    </td>
    </tr>

    <!-- VALIDITY -->

    <tr>
    <td align="center" style="padding:16px 0 24px;">

        <p style="
            margin:0;
            font-size:13px;
            line-height:1.5;
            color:#77777c;
        ">
            {escape(str(validity))}
        </p>

    </td>
    </tr>

    <!-- ADDITIONAL INFORMATION -->

    <tr>
    <td align="center" style="
        border-top:1px solid #eeeeef;
        padding:24px 0;
    ">

        <p style="
            margin:0;
            font-size:14px;
            line-height:1.65;
            color:#66666b;
        ">
            {escape(str(resend))}
        </p>

    </td>
    </tr>

    <!-- SECURITY -->

    <tr>
    <td bgcolor="#f6f6f7" style="
        background-color:#f6f6f7;
        border-radius:12px;
        padding:16px;
    ">

        <p style="
            margin:0 0 6px;
            font-size:13px;
            font-weight:700;
            color:#343434;
        ">
            Безопасность аккаунта
        </p>

        <p style="
            margin:0;
            font-size:12px;
            line-height:1.6;
            color:#77777c;
        ">
            Никому не сообщайте этот код,
            включая сотрудников OpenLife.
            {escape(str(footer))}
        </p>

    </td>
    </tr>

    </table>
    </td>
    </tr>

    <!-- FOOTER -->

    <tr>
    <td align="center" style="padding:28px 12px 0;">

        <p style="
            margin:0 0 14px;
            font-size:13px;
            font-weight:600;
            color:#626267;
        ">
            Ваши разговоры. Ваша память.
        </p>

        <p style="
            margin:0 0 6px;
            font-size:12px;
            color:#77777c;
        ">
            © 2026 OpenLife
        </p>

        <p style="
            margin:0;
            font-size:11px;
            line-height:1.6;
            color:#85858a;
        ">
            Это автоматическое сообщение.
            Пожалуйста, не отвечайте на него.
        </p>

    </td>
    </tr>

    </table>
    </td>
    </tr>
    </table>

    </body>
    </html>""",
        subtype="html",
    )

    return message


def send_code(to: str, code: str, purpose: str, expires_minutes: int = 15) -> None:
    """Raise on delivery failure so the caller can roll back and report it."""
    cfg = settings()
    if not configured():
        raise RuntimeError("SMTP not configured")
    message = build_code_email(to, code, purpose, expires_minutes)
    message["From"] = cfg.email_from
    with _connect(cfg) as server:
        if cfg.smtp_user:
            server.login(cfg.smtp_user, cfg.smtp_password.get_secret_value())
        server.send_message(message)
