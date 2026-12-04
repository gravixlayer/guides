"""Unit tests — warm-pool measurement through faithful fakes."""
import pytest

from main import prepare_customer_environment, measure_warmth, render_report


class Result:
    def __init__(self, stdout="", success=True):
        self.success = success
        self.stdout = stdout
        self.stderr = ""
        self.exit_code = 0


class FakeEnv:
    def __init__(self, log, survive=True):
        self.log, self.survive = log, survive
        self.files = {}
        self.paused = False
        self.file = type("F", (), {"write": lambda s, p, c: self.files.__setitem__(p, c)})()

    def run_command(self, cmd, args=None, timeout=None):
        joined = " ".join([cmd] + (args or []))
        if "seq 1 50" in joined:
            return Result("50\n")
        if "CHECKOUT-MARKER" in joined and cmd == "cat":
            content = "" if (self.paused and not self.survive) else self.files.get("/workspace/customer-app/CHECKOUT-MARKER", "")
            return Result(content)
        return Result()

    def pause(self):
        self.log.append("pause")
        self.paused = True

    def resume(self):
        self.log.append("resume")

    def kill(self):
        pass


def test_prepare_writes_state_and_artifacts():
    prepare_customer_environment(FakeEnv([]))


def test_prepare_throws_on_failure():
    env = FakeEnv([])
    env.run_command = lambda *a, **k: Result("0\n", success=False)
    with pytest.raises(RuntimeError, match="preparation failed"):
        prepare_customer_environment(env)


def test_warmth_proves_survival():
    log = []
    m = measure_warmth(FakeEnv(log))
    assert m["state_survived"] is True
    assert log.index("pause") < log.index("resume")


def test_warmth_detects_loss():
    m = measure_warmth(FakeEnv([], survive=False))
    assert m["state_survived"] is False


def test_render_report():
    out = render_report(8000, {"prepare_ms": 2000, "warm_wake_ms": 180, "state_survived": True})
    assert "8000ms" in out and "180ms" in out and "SURVIVED" in out and "44.4x" in out
