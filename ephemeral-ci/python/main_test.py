"""Unit tests for ephemeral CI — scripted fakes, the cloud never appears."""
import pytest

from main import parse_args, validate_repo, validate_ref, run, DEMO_PROJECT


def test_parse_args_defaults():
    a = parse_args(["--demo"])
    assert a["demo"] is True
    assert a["cmd"] == "python -m pytest -q"


def test_validate_repo():
    assert validate_repo("https://github.com/pallets/itsdangerous.git")
    assert validate_repo("git@github.com:pallets/itsdangerous.git")
    for bad in ["-oevil", "https://x.com/repo.git; rm -rf /", "ftp://x"]:
        with pytest.raises(ValueError):
            validate_repo(bad)


def test_validate_ref():
    assert validate_ref("672971d66a2ef9f85151e53283113f33d642dabd")
    assert validate_ref("main")
    for bad in ["--upload-pack=x", "../escape", "-o"]:
        with pytest.raises(ValueError):
            validate_ref(bad)


class FakeResult:
    def __init__(self, stdout="", stderr="", exit_code=0):
        self.stdout = stdout
        self.stderr = stderr
        self.exit_code = exit_code
        self.success = exit_code == 0


class FakeSandbox:
    def __init__(self, test_exit=0, calls=None):
        self.runtime_id = "fake-rt"
        self.test_exit = test_exit
        self.calls = calls if calls is not None else []
        self.killed = False

    @property
    def file(self):
        sandbox = self

        class F:
            def write(self, path, content):
                sandbox.calls.append(("write", path))

        return F()

    def run_cmd(self, cmd, args=None, working_dir=None, timeout=None):
        joined = " ".join(args or [])
        self.calls.append(("cmd", joined))
        if "-c" in (args or []) and "pytest" in joined:
            return FakeResult(stdout="2 passed\n", exit_code=self.test_exit)
        return FakeResult(stdout="ok")

    def kill(self):
        self.killed = True


def test_run_demo_green_returns_zero_and_kills():
    sandbox = FakeSandbox(test_exit=0)
    code = run(sandbox, parse_args(["--demo"]))
    assert code == 0
    assert sandbox.killed is True
    writes = [c for c in sandbox.calls if c[0] == "write"]
    assert len(writes) == len(DEMO_PROJECT)


def test_run_failing_suite_returns_suite_exit():
    sandbox = FakeSandbox(test_exit=5)
    assert run(sandbox, parse_args(["--demo"])) == 5


def test_run_kills_even_when_prepare_fails():
    class BrokenSandbox(FakeSandbox):
        def run_cmd(self, cmd, args=None, working_dir=None, timeout=None):
            return FakeResult(stderr="boom", exit_code=1)

    sandbox = BrokenSandbox()
    with pytest.raises(RuntimeError):
        run(sandbox, parse_args(["--demo"]))
    assert sandbox.killed is True
