"""Tests for coding agents as a service — artifact truth and self-tests."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import TASKS, verdict


def test_verdict_exact_with_truth():
    results = {t["id"]: {"artifact": t["artifact"], "lines": t["lines"], "self_test": True} for t in TASKS}
    assert verdict(results)


def test_verdict_rejects_failed_self_test():
    results = {t["id"]: {"artifact": t["artifact"], "lines": t["lines"], "self_test": True} for t in TASKS}
    results["fizzbuzz"]["self_test"] = False
    assert not verdict(results)


def test_verdict_rejects_wrong_line_count():
    results = {t["id"]: {"artifact": t["artifact"], "lines": t["lines"], "self_test": True} for t in TASKS}
    results["stats"]["lines"] += 1
    assert not verdict(results)


def test_verdict_rejects_missing_task():
    assert not verdict({})


def test_tasks_have_distinct_artifacts():
    artifacts = [t["artifact"] for t in TASKS]
    assert len(set(artifacts)) == len(TASKS)


def test_worker_script_valid_python():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "worker.py")
    compile(open(path).read(), "worker", "exec")
