"""Tests for prior authorization — the deterministic auth contract."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import CLINICAL, NPI, expected_auth, payer_entry_actions, verify_auth


def test_expected_auth_matches_fixture_algorithm():
    # the payer fixture: sha256 of pipe-joined fields, first 8 hex upper
    import hashlib
    joined = "|".join([CLINICAL["patient_id"], CLINICAL["diagnosis_code"],
                       CLINICAL["procedure_code"], CLINICAL["ordering_provider"], NPI])
    expected = "AUTH-" + hashlib.sha256(joined.encode()).hexdigest()[:8].upper()
    assert expected_auth() == expected


def test_verify_exact():
    exact, detail = verify_auth({"logged": expected_auth(), "expected": expected_auth()})
    assert exact, detail


def test_verify_rejects_wrong_auth():
    exact, detail = verify_auth({"logged": "AUTH-00000000", "expected": expected_auth()})
    assert not exact


def test_verify_rejects_empty_log():
    exact, detail = verify_auth({"logged": "", "expected": expected_auth()})
    assert not exact


def test_entry_covers_all_fields_then_submit():
    anchors = {f: [10, 10] for f in ["patient_id", "diagnosis_code", "procedure_code", "ordering_provider", "npi"]}
    anchors["submit"] = [99, 99]
    facts = {**CLINICAL, "npi": NPI}
    actions = payer_entry_actions(anchors, facts)
    types = [a for a in actions if a["kind"] == "type"]
    assert len(types) == 5
    clicks = [a for a in actions if a["kind"] == "click"]
    assert clicks[-1]["x"] == 99  # submit is the final click
