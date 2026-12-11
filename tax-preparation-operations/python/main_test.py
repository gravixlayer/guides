"""Tests for the tax preparation port — bracket math, verification, actions."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from main import DATA, FIELDS, bracket_tax, expected_return, entry_actions, verify


def test_bracket_tax_zero_income():
    assert bracket_tax(0) == 0.0


def test_bracket_tax_first_bracket_boundary():
    # exactly at the top of the 10% bracket: tax is 10% of income
    assert bracket_tax(11925) == round(11925 * 0.10, 2)


def test_bracket_tax_crosses_brackets_progressively():
    # income in the 12% bracket: 10% on first 11925, 12% on the rest
    income = 20000
    expected = round(11925 * 0.10 + (income - 11925) * 0.12, 2)
    assert bracket_tax(income) == expected


def test_bracket_tax_monotonic():
    assert bracket_tax(100000) > bracket_tax(50000) > bracket_tax(10000)


def test_expected_return_arithmetic():
    c = DATA[0]
    e = expected_return(c)
    income = round(float(c["wages"]) + float(c["interest"]) + float(c["dividends"]), 2)
    assert e["income"] == income
    assert e["balance"] == round(e["tax"] - float(c["withholding"]), 2)


def test_verify_exact_with_truth():
    rows = []
    for c in DATA:
        e = expected_return(c)
        rows.append({"taxpayer_id": c["taxpayer_id"], **e})
    exact, detail = verify(rows)
    assert exact, detail


def test_verify_rejects_wrong_tax():
    rows = []
    for c in DATA:
        e = expected_return(c)
        rows.append({"taxpayer_id": c["taxpayer_id"], **e})
    rows[0]["tax"] += 100.0
    exact, detail = verify(rows)
    assert not exact
    assert "MISMATCH" in detail


def test_verify_rejects_missing_return():
    exact, detail = verify([])
    assert not exact


def test_entry_actions_sequence_shape():
    anchors = {f: [100 + i * 10, 200] for i, f in enumerate(FIELDS)}
    anchors["compute"] = [500, 500]
    actions = entry_actions(anchors, DATA[0])
    clicks = [a for a in actions if a["kind"] == "click"]
    types = [a for a in actions if a["kind"] == "type"]
    # one click per field plus the compute click
    assert len(clicks) == len(FIELDS) + 1
    assert len(types) == len(FIELDS)
    # typed texts are the organizer values in field order
    assert [t["key"]["text"] for t in types] == [DATA[0][f] for f in FIELDS]
    # final click is the compute button
    assert clicks[-1]["x"] == 500 and clicks[-1]["y"] == 500
