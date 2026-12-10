from email import policy
from email.parser import BytesParser
from html.parser import HTMLParser

import pytest

from openlife.mail import build_code_email


@pytest.mark.parametrize("purpose", ["register", "reset"])
def test_code_message_survives_mime_transport_in_text_and_html(purpose):
    class Reader(HTMLParser):
        def __init__(self):
            super().__init__()
            self.words = []

        def handle_data(self, data):
            self.words.append(data)

        def handle_starttag(self, tag, attrs):
            assert tag not in ("script", "img", "iframe")

    sample = "085174"
    message = build_code_email("fixture@example.test", sample, purpose)
    parsed = BytesParser(policy=policy.default).parsebytes(message.as_bytes(policy=policy.SMTP))
    plain = parsed.get_body(preferencelist=("plain",)).get_content()
    reader = Reader()
    reader.feed(parsed.get_body(preferencelist=("html",)).get_content())
    for version in (plain, " ".join(reader.words)):
        assert version.count(sample) == 1 and "15 мин" in version
