"""Unit tests — scaffold/warm-resume logic through faithful fakes."""
import pytest

from main import scaffold_and_run, prove_warm_resume, render_report, APP


def test_app_fixture_is_real_server():
    assert "HTTPServer" in APP
    assert "/healthz" in APP
    assert "fixture-shop" in APP


class Result:
    def __init__(self, stdout="", success=True):
        self.success = success
        self.stdout = stdout
        self.stderr = ""
        self.exit_code = 0


class FakeEnv:
    def __init__(self, log, healthy=True):
        self.log = log
        self.healthy = healthy
        self.file = type("F", (), {"write": lambda s, p, c: None})()

    def run_command(self, cmd, args=None, timeout=None):
        return self.run_cmd(cmd, args=args, timeout=timeout)

    def run_cmd(self, cmd, args=None, timeout=None, background=False):
        joined = " ".join(args or [])
        if background and cmd == "python3":
            self.log.append("boot")
            return Result()
        if cmd == "python3" and "urllib" in joined:
            if "healthz" in joined:
                return Result('{"status":"ok"}' if self.healthy else "", self.healthy)
            return Result("<h1>fixture-shop</h1>" if self.healthy else "")
        return Result()

    def pause(self):
        self.log.append("pause")

    def resume(self):
        self.log.append("resume")

    def kill(self):
        pass


def test_scaffold_boots_and_proves():
    log = []
    result = scaffold_and_run(FakeEnv(log))
    assert result == {"healthy": True, "serving_html": True}
    assert "boot" in log


def test_scaffold_raises_on_boot_failure():
    with pytest.raises(RuntimeError, match="dev server failed"):
        scaffold_and_run(FakeEnv([], healthy=False))


def test_warm_resume_order():
    log = []
    warm = prove_warm_resume(FakeEnv(log))
    assert warm["survived_pause"] is True
    assert log.index("pause") < log.index("resume")


def test_render_report():
    out = render_report({"healthy": True, "serving_html": True}, {"survived_pause": True, "latency_ms": 180}, 22.5)
    assert "healthy" in out and "180ms" in out
