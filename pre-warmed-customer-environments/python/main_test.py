"""Tests for pre-warmed environments — the warmth predicate."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import is_correct


def truth_result():
    return {
        "cold_seconds": 10.0,
        "resume_ms": 1500.0,
        "index_hash_before": "a" * 64,
        "index_hash_after": "a" * 64,
        "state_intact": True,
        "packages": 3,
    }


def test_correct_with_truth():
    assert is_correct(truth_result())


def test_fails_when_state_changed():
    r = truth_result()
    r["state_intact"] = False
    assert not is_correct(r)


def test_fails_when_hash_malformed():
    r = truth_result()
    r["index_hash_before"] = "short"
    assert not is_correct(r)


def test_fails_when_resume_not_faster():
    # the whole point: resume must beat cold preparation materially
    r = truth_result()
    r["resume_ms"] = 9500.0  # 95% of cold — not good enough
    assert not is_correct(r)


def test_boundary_resume_at_90_percent():
    r = truth_result()
    r["resume_ms"] = 8999.0  # just under 90% of 10s cold
    assert is_correct(r)
    r["resume_ms"] = 9001.0
    assert not is_correct(r)


def test_setup_script_valid_python():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "setup.py")
    compile(open(path).read(), "setup", "exec")
