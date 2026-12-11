"""Tests for financial close — double-entry truth and balance verification."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from main import DATA, verify, entry_actions


def test_journal_is_double_entry_balanced():
    debits = round(sum(float(l["debit"]) for l in DATA if l.get("debit")), 2)
    credits = round(sum(float(l["credit"]) for l in DATA if l.get("credit")), 2)
    assert debits == credits
    assert debits == 16825.0


def test_verify_exact_with_truth():
    rows = [dict(l) for l in DATA]
    exact, detail = verify(rows)
    assert exact, detail


def test_verify_rejects_missing_line():
    exact, detail = verify([dict(l) for l in DATA[:-1]])
    assert not exact


def test_verify_rejects_wrong_account():
    rows = [dict(l) for l in DATA]
    rows[0]["account"] = "9999 - wrong"
    exact, detail = verify(rows)
    assert not exact
    assert "account" in detail


def test_verify_rejects_unbalanced_journal():
    rows = [dict(l) for l in DATA]
    rows[0]["debit"] = "9999.00"
    exact, detail = verify(rows)
    assert not exact


def test_entry_actions_cover_all_fields():
    anchors = {f: [10, 10] for f in ["account", "memo", "debit", "credit"]}
    for extra in ["post", "save", "submit"]:
        anchors.setdefault(extra, [99, 99])
    actions = entry_actions(anchors, dict(DATA[0]))
    types = [a for a in actions if a["kind"] == "type"]
    assert len(types) >= 3  # empty credit may be typed or skipped
    clicks = [a for a in actions if a["kind"] == "click"]
    assert len(clicks) >= 4
