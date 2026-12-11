"""Tests for ad verification — placements, brand adjacency, evasion control."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import EXPECTED, BRAND, is_correct, unwrap


def truth_result():
    placements = [
        {"adId": "ad-1", "advertiser": BRAND, "adjacent": "editorial"},
        {"adId": "ad-2", "advertiser": "other-brand.example", "adjacent": "editorial"},
        {"adId": "ad-3", "advertiser": BRAND, "adjacent": "violating-content"},
    ]
    brand = [p for p in placements if p["advertiser"] == BRAND]
    return {
        "placements": placements,
        "brand_placements": len(brand),
        "violations": [p for p in brand if p["adjacent"] == "violating-content"],
    }


def test_truth_shape_matches_expected():
    r = truth_result()
    assert len(r["placements"]) == EXPECTED["total_ads"]
    assert r["brand_placements"] == EXPECTED["brand_placements"]
    assert len(r["violations"]) == EXPECTED["brand_violations"]
    assert r["violations"][0]["adId"] == EXPECTED["violating_ad_id"]


def test_correct_when_all_conditions_met():
    assert is_correct(truth_result(), True)


def test_evasion_control_is_required():
    # if the plain HTTP client saw the ads, the fixture evasion is broken —
    # the verdict must fail even with perfect browser measurements
    assert not is_correct(truth_result(), False)


def test_wrong_violating_ad_fails():
    r = truth_result()
    r["violations"][0]["adId"] = "ad-1"
    assert not is_correct(r, True)


def test_missing_placement_fails():
    r = truth_result()
    r["placements"] = r["placements"][:2]
    assert not is_correct(r, True)


def test_unwrap_semantics():
    assert unwrap({"value": [1, 2]}) == [1, 2]
    assert unwrap("raw") == "raw"
