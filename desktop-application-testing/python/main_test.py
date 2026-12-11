"""Tests for the desktop application testing port — intent-driven verification."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import TEST_CASES, verify_suite


def test_perfect_results_exact():
    results = [c["expect"] for c in TEST_CASES]
    exact, detail, passed = verify_suite(results)
    assert exact and passed == len(TEST_CASES)


def test_one_wrong_result_fails():
    results = [c["expect"] for c in TEST_CASES]
    results[0] = "13"
    exact, detail, passed = verify_suite(results)
    assert not exact and passed == len(TEST_CASES) - 1


def test_missing_results_fail():
    exact, detail, passed = verify_suite([])
    assert not exact


def test_divide_by_zero_expects_error_not_number():
    case = next(c for c in TEST_CASES if "divide" in c["name"])
    assert case["expect"] == "error"


def test_cases_are_pixel_only_sequences():
    for c in TEST_CASES:
        for k in c["keys"]:
            assert k in list("0123456789+-*/=C") or len(k) == 1
