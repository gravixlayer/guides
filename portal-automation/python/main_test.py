"""Unit tests — the flow logic through faithful fakes."""
import pytest

from main import parse_args, portal_fixture, file_claim, render_report, CARRIERS


def test_parse_args():
    assert parse_args([])["portals"] == 3
    with pytest.raises(ValueError):
        parse_args(["--portals", "9"])


def test_fixture_is_stateful_multistep():
    html = portal_fixture("meridian", 8080)
    assert "do_GET" in html and "do_POST" in html
    assert "/claims/submit" in html
    assert "correct-horse" in html
    assert "SESSIONS" in html
    assert "confirmation-number" in html


class FakeBrowser:
    def __init__(self, log, confirmation="ABC123DEF456"):
        self.log, self.confirmation = log, confirmation

    def open(self, headless=True):
        self.log.append("browser:open")
        return {"browser_id": "b1"}

    def navigate(self, bid, url):
        self.log.append(f"nav:{url}")

    def fill(self, bid, target, text=""):
        self.log.append(f"type:{target['value']}={text}")

    def click(self, bid, target):
        self.log.append(f"click:{target['value']}")

    def evaluate(self, bid, expr):
        return {"value": self.confirmation}

    def close(self, bid):
        self.log.append("browser:close")


class Result:
    success = True
    stdout = stderr = ""
    exit_code = 0


class FakeMachine:
    def __init__(self, log, confirmation="ABC123DEF456"):
        self.browser = FakeBrowser(log, confirmation)
        self.file = type("F", (), {"write": lambda s, p, c: None})()

    def run_command(self, cmd, args=None, timeout=None):
        return Result()

    def run_cmd(self, cmd, args=None, timeout=None, background=False):
        return Result()

    def kill(self):
        pass


def test_file_claim_flow_order():
    log = []
    claim = file_claim(FakeMachine(log), "meridian", 8080)
    assert claim["confirmation"] == "ABC123DEF456"
    types = [l for l in log if l.startswith("type:")]
    assert types[0] == "type:#user=adjuster"
    assert types[1] == "type:#password=correct-horse"
    assert log.index("click:#signin") < log.index("click:#file-claim")


def test_file_claim_dict_envelope_unwrapped():
    # the SDK returns evaluate() as a dict envelope — the implementation must read .get("value")
    log = []
    claim = file_claim(FakeMachine(log, confirmation="ZZZ999"), "aegis", 8081)
    assert claim["confirmation"] == "ZZZ999"


def test_file_claim_requires_confirmation():
    log = []
    with pytest.raises(RuntimeError, match="no confirmation number"):
        file_claim(FakeMachine(log, confirmation=""), "aegis", 8081)


def test_render_report():
    out = render_report([{"carrier": "meridian", "confirmation": "X1", "wall_seconds": 8.0}], 9.1)
    assert "meridian: confirmation X1" in out
    assert "in the time of one" in out


def test_carriers_fixed():
    assert CARRIERS == ["meridian", "aegis", "sentinel"]
