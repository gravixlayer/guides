"""Tests for the no-API data entry port — every record backend-verified."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from main import CLAIMS, verify, entry_actions


def test_verify_exact_with_truth():
    rows = [{"Claim ID": c["id"], "Provider": c["provider"], "Amount": c["amount"]} for c in CLAIMS]
    exact, detail = verify(rows)
    assert exact, detail


def test_verify_rejects_missing_record():
    rows = [{"Claim ID": c["id"], "Provider": c["provider"], "Amount": c["amount"]} for c in CLAIMS[:-1]]
    exact, detail = verify(rows)
    assert not exact


def test_verify_rejects_amount_corruption():
    rows = [{"Claim ID": c["id"], "Provider": c["provider"], "Amount": c["amount"]} for c in CLAIMS]
    rows[0]["Amount"] = "0.01"
    exact, detail = verify(rows)
    assert not exact


def test_verify_rejects_id_swap():
    rows = [{"Claim ID": c["id"], "Provider": c["provider"], "Amount": c["amount"]} for c in CLAIMS]
    if len(rows) >= 2:
        rows[0]["Claim ID"], rows[1]["Claim ID"] = rows[1]["Claim ID"], rows[0]["Claim ID"]
        exact, detail = verify(rows)
        assert not exact


def test_entry_actions_type_claim_values():
    anchors = {"claim_id": [10, 10], "provider": [20, 20], "amount": [30, 30], "submit": [99, 99]}
    actions = entry_actions(anchors, dict(CLAIMS[0]))
    types = [a for a in actions if a["kind"] == "type"]
    typed = [t["key"]["text"] for t in types]
    assert typed == [CLAIMS[0]["id"], CLAIMS[0]["provider"], CLAIMS[0]["amount"]]
    clicks = [a for a in actions if a["kind"] == "click"]
    assert clicks[-1]["x"] == 99, "submit is the final click"
