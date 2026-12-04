"""Unit tests for instant dev environments — fakes injected, nothing touches the network."""
import pytest

from main import parse_args, render_table, median, run, measure_warm, SERVER


def test_parse_args_defaults_and_validation():
    assert parse_args([])["iterations"] == 3
    assert parse_args(["--iterations", "5"])["iterations"] == 5
    with pytest.raises(ValueError):
        parse_args(["--iterations", "0"])
    with pytest.raises(ValueError):
        parse_args(["--iterations", "21"])


def test_median():
    assert median([3, 1, 2]) == 2


def test_render_table_shape():
    out = render_table([6.9, 7.0, 6.8], [0.2, 0.5, 0.2])
    assert "speedup at median:" in out
    assert "median 6.9s" in out


class FakeResult:
    def __init__(self, stdout="", success=True):
        self.stdout = stdout
        self.success = success
        self.stderr = ""


class FakeSandbox:
    def __init__(self, rid, serves=True):
        self.runtime_id = rid
        self.serves = serves
        self.killed = False
        self.writes = []

    def file_write_spy(self, path, content):
        self.writes.append(path)

    @property
    def file(self):
        sandbox = self

        class F:
            def write(self, path, content):
                sandbox.file_write_spy(path, content)

        return F()

    def run_cmd(self, cmd, args=None, timeout=None):
        joined = " ".join(args or [])
        if "curl" in joined:
            return FakeResult("ready" if self.serves else "waiting")
        return FakeResult("ok")

    def kill(self):
        self.killed = True


def test_run_bakes_hot_snapshot_then_measures():
    created = []

    def fake_create(snapshot=None):
        return FakeSandbox("baker")

    client = {
        "create": fake_create,
        "create_snapshot": lambda rid, name, kind="hot": created.append(f"{name}:{kind}"),
        "delete_snapshot": lambda name: None,
    }
    result = run(client, {"iterations": 2})
    assert len(result["cold"]) == 2
    assert len(result["warm"]) == 2
    assert len(created) == 1
    assert created[0].endswith(":hot")


def test_measure_warm_never_writes_server():
    sandbox = FakeSandbox("warm")
    client = {"create": lambda snapshot=None: sandbox}
    measure_warm(client, "snap")
    assert sandbox.writes == [], "warm path must not write the server — the snapshot carries it"
    assert sandbox.killed is True
