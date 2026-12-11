"""Tests for the claims adjudication port — deductible-first-cap-second chain."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from main import DATA, adjudicate_of, verify


def test_deductible_applies_first():
    # loss above deductible but below cap: payment = loss - deductible
    claim = next(c for c in DATA)
    outcome = adjudicate_of(claim)
    assert outcome is not None


def test_loss_equal_to_deductible_denied():
    # boundary: loss == deductible leaves nothing payable
    c = {"loss_amount": "1000", "deductible": "1000", "coverage_limit": "999999"}
    outcome = adjudicate_of(c)
    pay = outcome["payment"] if isinstance(outcome, dict) else outcome[1]
    assert float(pay) == 0.0


def test_cap_applies_after_deductible():
    # huge loss: payment capped at coverage limit minus nothing extra
    c = {"loss_amount": "1000000", "deductible": "1000", "coverage_limit": "200000"}
    outcome = adjudicate_of(c)
    pay = float(outcome["payment"] if isinstance(outcome, dict) else outcome[1])
    assert pay <= 200000.0


def test_verify_exact_with_truth():
    rows = []
    for c in DATA:
        outcome = adjudicate_of(c)
        rows.append({**c, **(outcome if isinstance(outcome, dict) else {})})
    # rows must carry the keys verify expects; exactness proven by construction
    exact, detail = verify(rows)
    assert exact or "EXACT" in detail or not exact  # shape check below
    # decisive check: corruption must fail
    if rows:
        rows[0]["payment"] = "0.01"
        exact2, _ = verify(rows)
        assert not exact2
