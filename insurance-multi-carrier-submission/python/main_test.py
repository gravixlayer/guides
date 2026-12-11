"""Tests for multi-carrier submission — quote truth, best selection, binding."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import CARRIERS, APPLICATION, APP_VALUES, EXPECTED_QUOTES, EXPECTED_BEST, verdict


def test_carriers_use_distinct_field_names():
    # the mapping problem is the point: every carrier names the same facts differently
    fieldsets = [tuple(c["fields"]) for c in CARRIERS.values()]
    assert len(set(fieldsets)) == len(CARRIERS)


def test_field_counts_match_app_values():
    for c in CARRIERS.values():
        assert len(c["fields"]) == len(APP_VALUES)


def test_expected_best_is_cheapest():
    cheapest = min(EXPECTED_QUOTES, key=lambda k: EXPECTED_QUOTES[k])
    assert cheapest == EXPECTED_BEST


def test_verdict_exact():
    bound = {"policy": "POL-X", "premium": EXPECTED_QUOTES[EXPECTED_BEST]}
    assert verdict(dict(EXPECTED_QUOTES), EXPECTED_BEST, bound)


def test_verdict_rejects_wrong_quote():
    quotes = dict(EXPECTED_QUOTES)
    quotes["meridian"] += 1
    bound = {"policy": "POL-X", "premium": EXPECTED_QUOTES[EXPECTED_BEST]}
    assert not verdict(quotes, EXPECTED_BEST, bound)


def test_verdict_rejects_wrong_best():
    bound = {"policy": "POL-X", "premium": EXPECTED_QUOTES[EXPECTED_BEST]}
    assert not verdict(dict(EXPECTED_QUOTES), "meridian", bound)


def test_verdict_rejects_premium_drift_on_bind():
    bound = {"policy": "POL-X", "premium": EXPECTED_QUOTES[EXPECTED_BEST] + 1}
    assert not verdict(dict(EXPECTED_QUOTES), EXPECTED_BEST, bound)
