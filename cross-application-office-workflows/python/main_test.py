"""Tests for office workflows — hours-times-rate exactness across applications."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import HOURS, expected_amounts, expected_total, invoice_entry_actions, verify_invoices


def test_amounts_are_hours_times_rate():
    amounts = expected_amounts()
    for row, amt in zip(HOURS, amounts):
        assert amt == round(float(row["hours"]) * float(row["rate"]), 2)


def test_grand_total():
    assert expected_total() == round(12.5 * 180 + 8 * 150 + 6.25 * 180, 2)
    assert expected_total() == 4575.0


def test_verify_exact_with_truth():
    invoices = [{"amount": a} for a in expected_amounts()]
    exact, detail = verify_invoices(invoices)
    assert exact, detail


def test_verify_rejects_rounding_drift():
    amounts = expected_amounts()
    amounts[0] += 0.01
    exact, detail = verify_invoices([{"amount": a} for a in amounts])
    assert not exact


def test_entry_order_client_first():
    anchors = {f: [10, 10] for f in ["client", "consultant", "hours", "rate"]}
    anchors["save"] = [99, 99]
    actions = invoice_entry_actions(anchors, dict(HOURS[0]))
    types = [a for a in actions if a["kind"] == "type"]
    assert [t["key"]["text"] for t in types] == [
        HOURS[0]["client"], HOURS[0]["consultant"], HOURS[0]["hours"], HOURS[0]["rate"]]
