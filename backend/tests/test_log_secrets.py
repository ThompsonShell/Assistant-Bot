"""The Telegram token is part of the API URL, so it must be masked everywhere."""
import datetime as dt
import io
import logging
import sys

import httpx
import pytest

from app.api.github_schemas import NotificationInfo
from app.logging_config import configure_logging
from app.notifications.channels import TelegramChannel
from app.redaction import REDACTED, redact_text

TOKEN = "1234567890:" + "A" * 35
URL = f"https://api.telegram.org/bot{TOKEN}/getUpdates"


@pytest.fixture
def logs(monkeypatch):
    """The real logging setup writing to a buffer; the previous setup is restored."""
    root = logging.getLogger()
    monkeypatch.setattr(root, "handlers", [])
    monkeypatch.setattr(root, "level", root.level)
    for name in ("httpx", "httpcore"):
        lg = logging.getLogger(name)
        monkeypatch.setattr(lg, "level", lg.level)
    buffer = io.StringIO()
    monkeypatch.setattr(sys, "stderr", buffer)  # StreamHandler() binds to it here
    configure_logging("INFO")
    yield buffer.getvalue
    logging.getLogger("httpx").manager._clear_cache()


def _client(status: int) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(status, json={})))


@pytest.mark.parametrize(
    "secret",
    [TOKEN, "sk-ant-api03-" + "a_b-" * 10, "sk-ant-oat01-" + "a" * 40, "ATATT3x" + "a" * 40],
)
def test_known_token_shapes_are_masked(secret):
    assert redact_text(f"x {secret} y") == f"x {REDACTED} y"


def test_ordinary_text_is_not_masked():
    text = "2026-12-26T18:31:07 http://localhost:8000/health task-list 12:30 repo:name"
    assert redact_text(text) == text


def test_requests_do_not_log_the_token(logs):
    _client(200).get(URL)
    assert TOKEN not in logs()


def test_error_fields_are_masked_in_logs(logs):
    try:
        _client(401).get(URL).raise_for_status()
    except httpx.HTTPError as exc:
        logging.getLogger("lifeos.test").warning(
            "poll error", extra={"extra_fields": {"error": str(exc)[:200], "raw": exc}}
        )
    out = logs()
    assert "poll error" in out and REDACTED in out
    assert TOKEN not in out


def test_failed_send_returns_a_masked_error():
    ok, error = TelegramChannel(TOKEN, "1", http=_client(401)).send("t", "b")
    assert not ok
    assert "401" in error and TOKEN not in error


def test_old_rows_are_masked_when_read():
    fields = dict(id=1, ts=dt.datetime(2026, 1, 1), category="c", title="t", body="b",
                  channel="telegram", delivered=False, error=f"401 for {URL}")
    info = NotificationInfo(**{k: v for k, v in fields.items() if k in NotificationInfo.model_fields})
    assert TOKEN not in info.error and REDACTED in info.error
