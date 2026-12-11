"""Tests for the EHR port — the contraindication gate has two honest halves."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from main import ORDERS, verify, entry_actions


def test_fixture_has_both_halves():
    ordered = [o for o in ORDERS if o["expect"] == "ordered"]
    refused = [o for o in ORDERS if o["expect"] == "refused"]
    assert len(ordered) >= 2, "the proof needs multiple safe orders"
    assert len(refused) >= 2, "the proof needs multiple contraindicated refusals"


def test_verify_exact_with_truth():
    ordered_rows = [{"medication": o["medication"]} for o in ORDERS if o["expect"] == "ordered"]
    refused_rows = [{"medication": o["medication"]} for o in ORDERS if o["expect"] == "refused"]
    exact, detail = verify(ordered_rows, refused_rows)
    assert exact, detail


def test_verify_rejects_contraindicated_in_chart():
    # the clinical disaster: a refused medication lands in the chart
    ordered_rows = [{"medication": o["medication"]} for o in ORDERS]
    refused_rows = []
    exact, detail = verify(ordered_rows, refused_rows)
    assert not exact


def test_verify_rejects_missing_refusal():
    ordered_rows = [{"medication": o["medication"]} for o in ORDERS if o["expect"] == "ordered"]
    exact, detail = verify(ordered_rows, [])
    assert not exact


def test_entry_actions_clear_first_sign_last():
    # refused orders don't clear themselves — the operator's first move for a
    # fresh order is the clear, and the order commits with sign
    anchors = {f: [10, 10] for f in ["medication", "dose_mg", "frequency", "prescriber"]}
    anchors["clear"] = [5, 5]
    anchors["sign"] = [99, 99]
    actions = entry_actions(anchors, dict(ORDERS[0]))
    clicks = [a for a in actions if a["kind"] == "click"]
    assert clicks[0]["x"] == 5 and clicks[0]["y"] == 5, "first click must be clear"
    assert clicks[-1]["x"] == 99 and clicks[-1]["y"] == 99, "last click must be sign"
    types = [a for a in actions if a["kind"] == "type"]
    assert len(types) == 4
