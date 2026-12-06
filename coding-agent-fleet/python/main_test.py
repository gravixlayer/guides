"""Unit tests — the fleet harness driven through a faithful fake machine."""
import pytest

import main
from main import (
    parse_args, inject_defect, diff_lines, work_ticket, run_fleet,
    run_sequential, render_report, REPO,
)


class Result:
    def __init__(self, stdout="", exit_code=0):
        self.success = exit_code == 0
        self.stdout = stdout
        self.stderr = ""
        self.exit_code = exit_code


class FakeRuntime:
    """Faithful: writes land in a tree, the agent step genuinely edits it,
    pytest genuinely evaluates the tree's state."""

    def __init__(self, log, rid):
        self.tree = {}
        self.log = log
        self.runtime_id = rid
        self.file = type("F", (), {"write": lambda s, p, c: (self.tree.__setitem__(p, c), log.append(f"{rid}:write"))[1]})()

    def run_command(self, cmd, args=None, timeout=None):
        joined = " ".join(args or [])
        if "mkdir" in joined:
            return Result()
        if "pip" in joined:
            self.log.append(f"{self.runtime_id}:pip")
            return Result()
        if "agent.py" in joined:
            calc = next((k for k in self.tree if k.endswith("calc.py")), None)
            if calc:
                self.tree[calc] = self.tree[calc].replace("return a * b + 1", "return a * b")
            self.log.append(f"{self.runtime_id}:agent")
            return Result("agent applied 1 edit\n")
        if "pytest" in joined:
            calc = next((k for k in self.tree if k.endswith("calc.py")), None)
            green = calc and "return a * b\n" in self.tree[calc]
            self.log.append(f"{self.runtime_id}:pytest")
            return Result("2 passed" if green else "1 failed", 0 if green else 1)
        if "cat " in joined:
            calc = next((k for k in self.tree if k.endswith("calc.py")), None)
            return Result(self.tree.get(calc, ""))
        return Result()

    def kill(self):
        self.log.append(f"{self.runtime_id}:kill")


def fake_create_factory(log):
    n = [0]

    def create():
        n[0] += 1
        return FakeRuntime(log, f"rt-{n[0]}")

    create.count = lambda: n[0]
    return create


def test_parse_args_validates_fanout():
    assert parse_args([])["tickets"] == 3
    assert parse_args(["--tickets", "7"])["tickets"] == 7
    with pytest.raises(ValueError):
        parse_args(["--tickets", "0"])
    with pytest.raises(ValueError):
        parse_args(["--tickets", "99"])


def test_inject_defect_breaks_multiplication_exactly_once():
    assert "return a * b + 1" in inject_defect(REPO["calc.py"])
    with pytest.raises(ValueError, match="defect anchor missing"):
        inject_defect("def nothing(): pass")


def test_diff_lines_is_a_real_diff():
    patch = diff_lines("def mul(a, b):\n    return a * b + 1\n", "def mul(a, b):\n    return a * b\n", "calc.py")
    assert "-    return a * b + 1" in patch
    assert "+    return a * b" in patch
    assert patch.startswith("--- a/calc.py")
    assert "+same" not in diff_lines("same\n", "same\n", "x")


def test_work_ticket_agent_repairs_and_suite_goes_green():
    log = []
    r = work_ticket(FakeRuntime(log, "rt-1"), 0)
    assert r["tests_passed"] is True
    assert "-    return a * b + 1" in r["patch"]
    assert "rt-1:agent" in log and "rt-1:pytest" in log


class FakeFleetClient:
    """Faithful fork: children start as byte-identical copies of the base
    tree — green across the fleet is itself the fork fidelity proof."""

    def __init__(self, log):
        self.log = log
        self.creates = 0

    def create(self):
        self.creates += 1
        return FakeRuntime(self.log, f"rt-{self.creates}")

    def fork(self, base, count):
        children = []
        for i in range(count):
            child = FakeRuntime(self.log, f"{base.runtime_id}-fork{i}")
            child.tree.update(base.tree)
            children.append(child)
        self.log.append(f"{base.runtime_id}:fork")
        return children


def test_run_fleet_prepare_once_fork_workers_all_destroyed():
    log = []
    client = FakeFleetClient(log)
    results = run_fleet(client, 4)
    assert len(results) == 4
    assert client.creates == 1  # ONE create — the rest are forks
    assert all(r["tests_passed"] for r in results)
    assert len([l for l in log if l.endswith(":pip")]) == 1  # install paid exactly once
    assert len([l for l in log if l.endswith(":fork")]) == 1
    assert len([l for l in log if l.endswith(":agent")]) == 4  # every worker really worked
    assert len([l for l in log if l.endswith(":kill")]) == 4  # base + 3 forks destroyed


def test_run_sequential_same_verdicts_all_destroyed():
    log = []
    create = fake_create_factory(log)
    results = run_sequential(create, 3)
    assert len(results) == 3
    assert len([l for l in log if l.endswith(":kill")]) == 3


def test_render_report_compares_honestly():
    mk = lambda s: {"ticket": 0, "patch": "", "tests_passed": True, "seconds": s}
    out = render_report([mk(10), mk(10), mk(10)], [mk(10), mk(10), mk(10)])
    assert "30.0s total work" in out
    assert "10.0s wall clock" in out
    assert "3.0x" in out
