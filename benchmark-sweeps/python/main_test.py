"""Unit tests — sweep machinery through faithful fakes."""
import json

import pytest

from main import (
    parse_args, task_suite, shard_tasks, hash_environment, run_lane,
    run_sweep, render_report,
)


class Result:
    def __init__(self, stdout="", exit_code=0):
        self.success = exit_code == 0
        self.stdout = stdout
        self.stderr = ""
        self.exit_code = exit_code


class FakeLane:
    def __init__(self, log, rid, env_hash):
        self.log = log
        self.runtime_id = rid
        self.env_hash = env_hash
        self.files = {}
        self.file = type("F", (), {"write": lambda s, p, c: self.files.__setitem__(p, c)})()

    def run_command(self, cmd, args=None, timeout=None):
        joined = " ".join(args or [])
        if "sha256sum" in joined:
            return Result(f"{self.env_hash}\n")
        if "solver.py" in joined:
            self.log.append(f"{self.runtime_id}:solve")
            return Result()
        if "scorer.py" in joined:
            self.log.append(f"{self.runtime_id}:score")
            return Result()
        if "scores.json" in joined:
            return Result(json.dumps([{"id": "t", "score": 1.0}]))
        return Result()

    def kill(self):
        self.log.append(f"{self.runtime_id}:kill")


def test_parse_args():
    assert parse_args([]) == {"tasks": 12, "lanes": 4}
    assert parse_args(["--tasks", "24", "--lanes", "6"]) == {"tasks": 24, "lanes": 6}
    with pytest.raises(ValueError):
        parse_args(["--tasks", "0"])
    with pytest.raises(ValueError):
        parse_args(["--lanes", "99"])


def test_task_suite_deterministic_correct():
    tasks = task_suite(5)
    assert len(tasks) == 5
    for t in tasks:
        a, _, b, _, c = t["prompt"].split()
        assert int(a) * int(b) + int(c) == t["answer"]
    assert task_suite(3) == task_suite(3)


def test_shard_round_robin_lossless():
    assert shard_tasks([1, 2, 3, 4, 5, 6, 7], 3) == [[1, 4, 7], [2, 5], [3, 6]]
    assert len(shard_tasks([1], 5)) == 1


def test_hash_environment_order_independent():
    assert hash_environment(["b", "a"]) == hash_environment(["a", "b"])
    assert hash_environment(["a"]) != hash_environment(["b"])


def test_run_sweep_attribution_and_teardown():
    log = []
    base = FakeLane(log, "base", "aaaa1111")
    forks = [FakeLane(log, f"fork-{i}", "aaaa1111") for i in range(2)]
    r = run_sweep(lambda: FakeLane(log, "created", "x"), lambda rid, n: forks, base, task_suite(4), 2)
    assert len(set(r["env_hashes"])) == 1
    assert len([l for l in log if l.endswith(":kill")]) == 2


def test_render_report_flags_attribution():
    good = render_report({"scores": [{"id": "t", "score": 1.0}], "env_hashes": ["x", "x"], "wall_seconds": 4.0}, 8.0, 1)
    assert "IDENTICAL — attribution holds" in good
    bad = render_report({"scores": [{"id": "t", "score": 1.0}], "env_hashes": ["x", "y"], "wall_seconds": 4.0}, 8.0, 1)
    assert "ATTRIBUTION BROKEN" in bad
