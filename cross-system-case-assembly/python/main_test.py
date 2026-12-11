"""Tests for cross-system case assembly — the truth joins exactly."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import CASE_TRUTH, assemble_case_file, verify_assembly, export_button_actions


def test_truth_assembles_exact():
    exact, detail = verify_assembly(dict(CASE_TRUTH))
    assert exact, detail


def test_any_single_fact_wrong_fails():
    for key in CASE_TRUTH:
        facts = dict(CASE_TRUTH)
        facts[key] = "wrong"
        exact, detail = verify_assembly(facts)
        assert not exact, f"corrupted {key} must fail verification"


def test_missing_fact_fails():
    facts = dict(CASE_TRUTH)
    del facts["loss_amount"]
    exact, detail = verify_assembly(facts)
    assert not exact


def test_case_file_carries_every_system_fact():
    text = assemble_case_file(dict(CASE_TRUTH))
    assert CASE_TRUTH["insured"] in text
    assert CASE_TRUTH["policy_no"] in text
    assert CASE_TRUTH["claim_id"] in text


def test_export_actions_single_click():
    actions = export_button_actions([42, 24])
    clicks = [a for a in actions if a["kind"] == "click"]
    assert len(clicks) == 1 and clicks[0]["x"] == 42 and clicks[0]["y"] == 24
