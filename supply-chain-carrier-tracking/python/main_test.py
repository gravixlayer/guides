"""Tests for carrier tracking — the normalization table is the domain knowledge."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import EXPECTED, CARRIERS, normalize, verdict


def test_normalize_exception_family():
    assert normalize("Exception: appt required") == "exception"
    assert normalize("Held at origin terminal") == "exception"


def test_normalize_out_for_delivery():
    assert normalize("Out for delivery today") == "out_for_delivery"


def test_normalize_at_terminal():
    assert normalize("Arrived destination terminal") == "at_terminal"


def test_normalize_in_transit():
    assert normalize("In transit to destination") == "in_transit"
    assert normalize("Picked up by carrier") == "in_transit"


def test_normalize_unknown():
    assert normalize("zzzz") == "unknown"


def test_verdict_exact_with_truth():
    results = [{"sid": sid, "carrier": "x", "raw_status": "", "normalized": n, "eta": "", "location": ""}
               for sid, n in EXPECTED["normalized"].items()]
    correct, exceptions = verdict(results)
    assert correct
    assert len(exceptions) == EXPECTED["exception_count"]


def test_verdict_rejects_wrong_normalization():
    results = [{"sid": sid, "carrier": "x", "raw_status": "", "normalized": n, "eta": "", "location": ""}
               for sid, n in EXPECTED["normalized"].items()]
    results[0]["normalized"] = "exception"
    correct, _ = verdict(results)
    assert not correct


def test_verdict_rejects_missing_shipment():
    correct, _ = verdict([])
    assert not correct


def test_shipment_ids_match_expected_keys():
    all_sids = [sid for c in CARRIERS for sid in c["shipments"]]
    assert sorted(all_sids) == sorted(EXPECTED["normalized"].keys())
