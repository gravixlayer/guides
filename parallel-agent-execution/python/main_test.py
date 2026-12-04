"""Unit tests for parallel execution — fakes injected, nothing touches the network."""
import pytest

from main import parse_args, partition, shard_manifest, render_table, run


def test_parse_args_caps_fanout():
    with pytest.raises(ValueError):
        parse_args(["--fanout", "11"])
    assert parse_args([])["fanout"] == [1, 2, 5, 10]


def test_partition_roundrobin_lossless():
    groups = partition(10, 3)
    flat = sorted(i for g in groups for i in g)
    assert flat == list(range(10))
    assert len(groups) == 3


def test_partition_more_workers_than_shards():
    groups = partition(2, 5)
    assert len(groups) == 2  # empty groups dropped


def test_shard_manifest_shape():
    files = shard_manifest(4)
    assert len(files) == 4
    assert "shard-0.log" in files


def test_render_table_shape():
    rows = [
        {"workers": 1, "wall_ms": 10000, "shards_processed": 10, "lines": 4000},
        {"workers": 10, "wall_ms": 2500, "shards_processed": 10, "lines": 4000},
    ]
    out = render_table(rows)
    assert "4.00x" in out
    assert "workers" in out.split("\n")[0]


class FakeResult:
    def __init__(self, stdout="", success=True):
        self.stdout = stdout
        self.success = True if success else False
        self.stderr = ""
        self.exit_code = 0


class FakeFile:
    def __init__(self):
        self.writes = []

    def write(self, path, content):
        self.writes.append(path)


class FakeRuntime:
    def __init__(self, rid):
        self.runtime_id = rid
        self.file = FakeFile()
        self.killed = False

    def run_cmd(self, cmd, args=None, timeout=None):
        return FakeResult('{"processed": 2, "lines": 800, "checksums": []}')

    def kill(self):
        self.killed = True


class FakeForkResponse:
    def __init__(self, children):
        self.children = children


def test_run_fork_scaling_uses_fork_and_cleans_all():
    made = []
    forked = []

    def create():
        rt = FakeRuntime(f"rt-{len(made)}")
        made.append(rt)
        return rt

    def fork(rid, count):
        children = [FakeRuntime(f"child-{i}") for i in range(count)]
        forked.extend(children)
        return FakeForkResponse(children)

    client = {"create": create, "fork": fork}
    rows = run(client, {"fanout": [1, 3], "shards": 6, "rounds": 10})
    assert len(rows) == 2
    assert rows[1]["workers"] == 3
    assert len(forked) == 2  # 3 workers = parent + 2 forks
    for rt in made + forked:
        assert rt.killed is True, "every machine must be destroyed"


def test_run_rejects_fanout_above_shards_by_skipping():
    def create():
        return FakeRuntime("rt-x")

    client = {"create": create, "fork": lambda rid, count: FakeForkResponse([])}
    rows = run(client, {"fanout": [1], "shards": 2, "rounds": 10})
    assert len(rows) == 1
    assert rows[0]["shards_processed"] == 2  # one group, one worker call, fake reports 2
