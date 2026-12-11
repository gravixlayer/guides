"""Tests for the loan origination port — DTI math and the qualified boundary."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from main import DATA, dti_of, decision_of, verify


def test_dti_arithmetic():
    app = DATA[0]
    expected = round(float(app["monthly_debt"]) / (float(app["annual_income"]) / 12.0) * 100, 2)
    assert dti_of(app) == expected


def test_qualified_boundary_exactly_43():
    # the qualified-mortgage boundary: 43.0 is eligible, anything above refers
    at = {"monthly_debt": "430", "annual_income": "12000"}
    over = {"monthly_debt": "431", "annual_income": "12000"}
    assert dti_of(at) == 43.0
    assert decision_of(at) == "eligible"
    assert decision_of(over) == "refer"


def test_verify_exact_with_truth():
    rows = []
    for app in DATA:
        rows.append({**app, "dti": dti_of(app), "decision": decision_of(app)})
    exact, detail = verify(rows)
    assert exact, detail


def test_verify_rejects_flipped_decision():
    rows = []
    for app in DATA:
        rows.append({**app, "dti": dti_of(app), "decision": decision_of(app)})
    rows[0]["decision"] = "refer" if rows[0]["decision"] == "eligible" else "eligible"
    exact, detail = verify(rows)
    assert not exact
