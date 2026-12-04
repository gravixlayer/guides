"""Unit tests — input-injection proof through faithful fakes."""
import pytest

from main import PROBE_STRING, discover_terminal, prove_input_injection, capture_visual_evidence, render_report


class Result:
    def __init__(self, stdout="", success=True):
        self.success = success
        self.stdout = stdout
        self.stderr = ""
        self.exit_code = 0


class FakeMachine:
    runtime_id = "rt-fake"

    def __init__(self, terminal="/usr/bin/xterm", echoes=True):
        self.terminal, self.echoes = terminal, echoes
        self.file = type("F", (), {"write": lambda s, p, c: None})()

    def run_cmd(self, cmd, args=None, timeout=None, background=False):
        joined = " ".join([cmd] + (args or []))
        if "command -v" in joined:
            return Result(f"{self.terminal}\n" if self.terminal else "", bool(self.terminal))
        if joined.startswith("cat"):
            return Result(f"{PROBE_STRING}\n" if self.echoes else "")
        return Result()

    def kill(self):
        pass


class FakeDisplay:
    def __init__(self, log):
        self.log = log
        self.shots = 0

    def enable(self, rid, *a, **k):
        self.log.append("display:enable")

    def status(self, rid, *a, **k):
        return {"enabled": True}

    def type(self, rid, text, *a, **k):
        self.log.append(f"type:{text}")

    def press(self, rid, key, *a, **k):
        self.log.append(f"press:{key}")

    def screenshot(self, rid, *a, **k):
        self.shots += 1
        return {"data": f"png-bytes-{self.shots}"}


def test_discover_terminal_probes_honestly():
    assert discover_terminal(FakeMachine()) == "/usr/bin/xterm"


def test_discover_terminal_throws_without_terminal():
    with pytest.raises(RuntimeError, match="no terminal"):
        discover_terminal(FakeMachine(terminal=""))


def test_input_injection_types_probe_and_presses_enter():
    log = []
    proof = prove_input_injection(FakeDisplay(log), FakeMachine())
    assert proof["matches"] is True
    assert "display:enable" in log
    assert f"type:{PROBE_STRING}" in log
    assert "press:enter" in log
    assert log.index("display:enable") < log.index(f"type:{PROBE_STRING}")


def test_input_injection_reports_mismatch_honestly():
    proof = prove_input_injection(FakeDisplay([]), FakeMachine(echoes=False))
    assert proof["matches"] is False


def test_visual_evidence_compares_content():
    visual = capture_visual_evidence(FakeDisplay([]), FakeMachine())
    assert visual["differs"] is True


def test_render_report():
    out = render_report(
        {"typed": PROBE_STRING, "echoed": PROBE_STRING, "matches": True},
        {"before_bytes": 100, "after_bytes": 120, "differs": True}, 45.2)
    assert "PROOF HOLDS" in out
    assert "no API, no DOM" in out
