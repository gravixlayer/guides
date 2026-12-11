"""Tests for expense report processing — GL validation and threshold routing."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import REPORTS, expected_totals, verify_ledger


def test_totals_are_line_sums():
    totals = expected_totals()
    for r, e in zip(REPORTS, totals):
        assert e["total"] == round(sum(float(l["amount"]) for l in r["lines"]), 2)


def test_threshold_boundary_999_99_auto_approves():
    # EXP-3303 totals exactly 999.99 — one cent under the threshold
    boundary = next(e for e in expected_totals() if e["report_id"] == "EXP-3303")
    assert boundary["total"] == 999.99
    assert boundary["routing"] == "auto-approved"


def test_over_threshold_goes_to_review():
    over = next(e for e in expected_totals() if e["report_id"] == "EXP-3302")
    assert over["total"] >= 1000
    assert over["routing"] == "manager-review"


def test_verify_exact_with_truth():
    reports = [dict(e, lines=[]) for e in expected_totals()]
    exact, detail = verify_ledger(reports)
    assert exact, detail


def test_verify_rejects_wrong_routing():
    reports = [dict(e, lines=[]) for e in expected_totals()]
    reports[0]["routing"] = "manager-review" if reports[0]["routing"] == "auto-approved" else "auto-approved"
    exact, detail = verify_ledger(reports)
    assert not exact
    assert "routing" in detail


def test_verify_rejects_total_drift():
    reports = [dict(e, lines=[]) for e in expected_totals()]
    reports[1]["total"] += 0.01
    exact, detail = verify_ledger(reports)
    assert not exact


def test_verify_rejects_missing_report():
    exact, detail = verify_ledger([])
    assert not exact
