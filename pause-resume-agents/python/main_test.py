"""Unit tests for the pause/resume proof — fakes injected, nothing touches the network."""
import pytest

from main import analyze_log, parse_args, render_proof, run, COUNTER


def test_parse_args_defaults():
    a = parse_args([])
    assert a["pause_seconds"] == 15
    assert a["run_seconds"] == 6


def test_parse_args_rejects_invalid():
    with pytest.raises(ValueError):
        parse_args(["--pause-seconds", "0"])
    with pytest.raises(ValueError):
        parse_args(["--run-seconds", "abc"])


def test_analyze_unbroken_frozen_passes():
    lines = [f"{i} {i * 0.2:.2f}" for i in range(1, 60)]
    p = analyze_log(lines, 15.0)
    assert p["sequence_unbroken"] is True
    assert p["clock_frozen"] is True


def test_analyze_restarted_sequence_breaks_proof():
    lines = [f"{i} {i * 0.2:.2f}" for i in range(1, 30)]
    lines += [f"{i} {30 + i * 0.2:.2f}" for i in range(1, 30)]  # seq restarts at 1
    p = analyze_log(lines, 15.0)
    assert p["sequence_unbroken"] is False


def test_analyze_clock_gap_breaks_frozen():
    lines = [f"{i} {i * 0.2:.2f}" for i in range(1, 30)]
    lines += [f"{i + 29} {i * 0.2 + 20.0:.2f}" for i in range(30, 60)]  # 14s jump in guest clock
    p = analyze_log(lines, 15.0)
    assert p["clock_frozen"] is False


def test_render_verdict_reflects_conditions():
    holds = {"total_lines": 100, "max_gap_seconds": 0.2, "paused_wall_seconds": 15.0, "sequence_unbroken": True, "clock_frozen": True}
    assert "HOLDS" in render_proof(holds)
    broken = dict(holds, sequence_unbroken=False)
    assert "FAILED" in render_proof(broken)


class FakeFile:
    def __init__(self, log_text):
        self.log_text = log_text

    def write(self, path, content):
        assert path.endswith("counter.py")
        assert content == COUNTER

    def read(self, path):
        class R:
            content = ""

        r = R()
        r.content = self.log_text
        return r


class FakeResult:
    def __init__(self, success=True):
        self.success = success
        self.stderr = ""


class FakeSandbox:
    def __init__(self, log_text, calls, fail_launch=False):
        self.runtime_id = "fake-rt"
        self.file = FakeFile(log_text)
        self.calls = calls
        self.fail_launch = fail_launch

    def run_cmd(self, cmd, args=None, timeout=None):
        self.calls.append("run_cmd")
        return FakeResult(success=not self.fail_launch)

    def pause(self):
        self.calls.append("pause")

    def resume(self):
        self.calls.append("resume")

    def kill(self):
        self.calls.append("kill")


def test_run_full_lifecycle_on_fake():
    lines = [f"{i} {i * 0.2:.2f}" for i in range(1, 80)]
    calls = []
    sandbox = FakeSandbox("\n".join(lines), calls)
    p = run(lambda: sandbox, {"pause_seconds": 1, "run_seconds": 1})
    assert p["sequence_unbroken"] is True
    assert "pause" in calls and "resume" in calls and "kill" in calls
    assert calls.index("pause") < calls.index("resume")


def test_run_kills_even_when_launch_fails():
    calls = []
    sandbox = FakeSandbox("", calls, fail_launch=True)
    with pytest.raises(RuntimeError):
        run(lambda: sandbox, {"pause_seconds": 1, "run_seconds": 1})
    assert "kill" in calls
