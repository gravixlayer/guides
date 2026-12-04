"""Unit tests — rollout/grading through faithful fakes."""
import pytest

from main import parse_args, rollout_episode, grade_in_isolation, render_report, ENVIRONMENT, GRADER


class Result:
    def __init__(self, stdout="", exit_code=0):
        self.success = exit_code == 0
        self.stdout = stdout
        self.stderr = ""
        self.exit_code = exit_code


def fake_machine(log, rid):
    import json as j

    class M:
        runtime_id = rid

        def __init__(self):
            self.files = {}
            self.file = type("F", (), {"write": lambda s, p, c: self.files.__setitem__(p, c)})()

        def run_command(self, cmd, args=None, timeout=None):
            joined = " ".join(args or [])
            if "mkdir" in joined:
                return Result()
            if "env.py" in joined:
                log.append(f"{rid}:rollout")
                return Result("rolled out\n")
            if "traj-" in joined:
                traj = {"seed": 42, "trajectory": [[0, 0], [4, 4]], "final": [4, 4], "steps": 8}
                return Result(j.dumps(traj))
            if "grader.py" in joined:
                log.append(f"{rid}:grade")
                return Result('{"graded":1}\n')
            if "rewards.json" in joined:
                return Result(j.dumps([{"seed": 42, "reward": 0.92, "reached": True, "steps": 8}]))
            return Result()

        def kill(self):
            log.append(f"{rid}:kill")

    return M()


def test_parse_args():
    assert parse_args([])["episodes"] == 8
    with pytest.raises(ValueError):
        parse_args(["--episodes", "0"])


def test_scripts_are_real_and_separate():
    assert "def rollout(seed):" in ENVIRONMENT
    assert "OBSTACLES" in ENVIRONMENT
    assert "reward" in GRADER
    assert "import env" not in GRADER  # separation is textual too


def test_rollout_returns_parsed_trajectory():
    log = []
    t = rollout_episode(fake_machine(log, "e1"), 0)
    assert t["final"] == [4, 4]
    assert t["trajectory"][0] == [0, 0]


def test_grade_in_isolation():
    log = []
    rewards = grade_in_isolation(fake_machine(log, "grader"), [
        {"seed": 42, "trajectory": [[0, 0], [4, 4]], "final": [4, 4], "steps": 1},
    ])
    assert len(rewards) == 1
    assert "grader:grade" in log


def test_render_report():
    out = render_report(
        [{"seed": 1, "reward": 0.9, "reached": True, "steps": 5}, {"seed": 2, "reward": -0.3, "reached": False, "steps": 20}],
        2, 12.5)
    assert "goal reached: 1/2" in out
    assert "mean reward 0.300" in out
    assert "grader isolation" in out
