"""Unit tests — session capture/fanout through faithful fakes."""
import pytest

from main import PORTAL, sign_in_and_capture_token, worker_accesses_account, render_report


def test_portal_is_real_token_auth():
    assert "hmac.new" in PORTAL
    assert "compare_digest" in PORTAL
    assert "SESSIONS" not in PORTAL
    assert "Set-Cookie" in PORTAL
    assert "correct-horse" in PORTAL
    assert "login required" in PORTAL  # unauthorized is genuinely denied


class Result:
    success = True
    stdout = stderr = ""
    exit_code = 0


class FakeBrowser:
    def __init__(self, log, token="abcdef1234567890", user="ops@example.com"):
        self.log, self.token, self.user = log, token, user

    def open(self, headless=True):
        return {"browser_id": "b1"}

    def navigate(self, bid, url):
        self.log.append(f"nav:{url}")

    def fill(self, bid, target, text=""):
        if target.get("value") == "#password":
            self.filled_pw = text
        self.log.append(f"fill:{target['value']}")

    def click(self, bid, target):
        self.log.append(f"click:{target['value']}")

    def evaluate(self, bid, expr):
        if "querySelector('#password')" in expr or 'querySelector(\'#password\')' in expr:
            return {"value": getattr(self, "filled_pw", "")}
        if expr == "document.cookie":
            return {"value": f"session={self.token}"}
        if expr.startswith("document.cookie ="):
            self.log.append(f"inject:{expr}")
            return {"value": ""}
        import json
        return {"value": json.dumps({"user": self.user, "balance": "balance: $48,210.55"})}

    def close(self, bid):
        pass


class FakeMachine:
    def __init__(self, log, token="abcdef1234567890"):
        self.browser = FakeBrowser(log, token)
        self.file = type("F", (), {"write": lambda s, p, c: None})()

    def run_cmd(self, cmd, args=None, timeout=None, background=False):
        return Result()

    def kill(self):
        pass


def test_sign_in_captures_token_via_real_form():
    log = []
    token = sign_in_and_capture_token(FakeMachine(log))
    assert token == "abcdef1234567890"
    assert "fill:#user" in log
    assert "click:#signin" in log


def test_sign_in_throws_without_token():
    log = []
    m = FakeMachine(log)
    m.filled_pw = "correct-horse"  # fill lands; only the cookie never materializes
    orig = m.browser.evaluate
    m.browser.evaluate = lambda bid, expr: {"value": "correct-horse"} if "password" in expr else {"value": ""}
    with pytest.raises(RuntimeError, match="no session token"):
        sign_in_and_capture_token(m)


def test_worker_injects_and_never_logs_in():
    log = []
    result = worker_accesses_account(FakeMachine(log), "tok123")
    assert result["user"] == "ops@example.com"
    injects = [l for l in log if l.startswith("inject:")]
    assert any("session=tok123" in l for l in injects)
    assert not any(l.startswith("fill:") for l in log), "worker must never touch the login form"


def test_render_report_truncates_token():
    out = render_report("abcdef1234567890", [{"user": "ops@example.com", "balance": "b"}], 41.5)
    assert "sign-in events: 1" in out
    assert "abcdef12" in out
    assert "abcdef1234567890" not in out  # never the full token in output
