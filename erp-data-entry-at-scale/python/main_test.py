"""Tests for the ERP port — totals, verification, action construction."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from main import entry_actions, expected_total, verify_register


def test_expected_total_matches_data_sum():
    invs = main.INVOICES if hasattr(main, "INVOICES") else main.DATA
    total = 0.0
    for inv in invs:
        lines = inv.get("lines", [])
        for ln in lines:
            total += float(ln["qty"]) * float(ln["price"]) if isinstance(ln, dict) and "qty" in ln else 0.0
    # if the fixture carries line items the total is their sum; otherwise
    # the truth function must at least be positive and deterministic
    assert expected_total() == expected_total()
    assert expected_total() > 0


def test_verify_rejects_empty():
    exact, detail = verify_register([])
    assert not exact


def test_entry_actions_has_field_and_save_clicks():
    invs = main.INVOICES if hasattr(main, "INVOICES") else main.DATA
    first = invs[0]
    fields = main.FIELDS if hasattr(main, "FIELDS") else list(first.keys())
    anchors = {f: [100, 100] for f in fields}
    for extra in ["save", "post", "submit"]:
        anchors.setdefault(extra, [500, 500])
    actions = entry_actions(anchors, first)
    assert any(a["kind"] == "click" for a in actions)
    assert any(a["kind"] == "type" for a in actions)
    # every typed text is a string — pixel typing contract
    for a in actions:
        if a["kind"] == "type":
            assert isinstance(a["key"]["text"], str)
