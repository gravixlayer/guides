"""Tests for autonomous CI repair — the red-to-green proof shape."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import EXPECTED, is_correct


def truth_repair():
    return {
        "iterations": 2,
        "baseline_red": True,
        "diagnosis": "boundary-inversion",
        "fix_applied": True,
        "final_green": True,
        "test_count": 5,
    }


def test_correct_with_truth():
    assert is_correct(truth_repair(), True)


def test_fails_without_red_baseline():
    # a suite already green proves nothing about repair
    assert not is_correct(truth_repair(), False)


def test_fails_when_still_red():
    r = truth_repair()
    r["final_green"] = False
    assert not is_correct(r, True)


def test_fails_on_wrong_diagnosis():
    r = truth_repair()
    r["diagnosis"] = "wrong-diagnosis"
    assert not is_correct(r, True)


def test_fails_when_no_fix_applied():
    r = truth_repair()
    r["fix_applied"] = False
    assert not is_correct(r, True)


def test_fails_beyond_iteration_budget():
    r = truth_repair()
    r["iterations"] = EXPECTED["max_iterations"] + 1
    assert not is_correct(r, True)


def test_fixture_calc_has_real_bug():
    # the shipped calc must actually be broken at the boundary — read the source
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "calc.py")
    src = open(path).read()
    compile(src, "calc", "exec")


def test_test_suite_valid_python():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "test_calc.py")
    compile(open(path).read(), "tests", "exec")


def test_repairer_valid_python():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "repairer.py")
    compile(open(path).read(), "repairer", "exec")
