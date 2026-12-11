"""Tests for mainframe terminal operations — positional entry and batch totals."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import POLICIES, policy_entry_actions, expected_total, verify_store


def test_batch_total():
    assert expected_total() == round(12480.00 + 8920.50 + 23150.25 + 15670.00, 2)


def test_entry_is_transaction_driven():
    actions = policy_entry_actions([100, 100], POLICIES[0])
    types = [a for a in actions if a["kind"] == "type"]
    # the first typed text is the PENT transaction code
    assert types[0]["key"]["text"] == "PENT"
    # then the three field values in positional order
    values = [POLICIES[0]["policy_no"], POLICIES[0]["insured"], POLICIES[0]["premium"]]
    assert [t["key"]["text"] for t in types[1:]] == values


def test_entry_uses_tab_and_return_navigation():
    actions = policy_entry_actions([100, 100], POLICIES[0])
    presses = [a["key"] for a in actions if a["kind"] == "press"]
    assert "Tab" in presses
    assert presses.count("Return") == 2  # menu transaction + screen commit


def test_verify_exact_with_truth():
    store = {"entered": [dict(p) for p in POLICIES]}
    exact, detail = verify_store(store)
    assert exact, detail


def test_verify_rejects_corrupted_premium():
    entered = [dict(p) for p in POLICIES]
    entered[0]["premium"] = "9999.99"
    exact, detail = verify_store({"entered": entered})
    assert not exact


def test_verify_rejects_missing_policy():
    exact, detail = verify_store({"entered": [dict(p) for p in POLICIES[:3]]})
    assert not exact
