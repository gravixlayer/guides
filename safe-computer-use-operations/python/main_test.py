"""Tests for the safe computer-use port — the policy gate is the safety mechanism."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import RECORDS, plan_deletions, render_simulation, deletion_actions, verify_store


def test_gate_approves_only_expired():
    plan = plan_deletions(RECORDS)
    assert sorted(plan["approved"]) == ["REC-001", "REC-004"]
    assert sorted(plan["refused"]) == ["REC-002", "REC-003", "REC-005"]


def test_gate_never_approves_protected():
    plan = plan_deletions(RECORDS)
    assert "REC-003" not in plan["approved"]


def test_simulation_renders_before_execution():
    plan = plan_deletions(RECORDS)
    sim = render_simulation(plan, RECORDS)
    assert "SIMULATION" in sim
    assert "WILL DELETE  REC-001" in sim
    assert "WILL KEEP    REC-003" in sim


def test_deletion_actions_only_for_approved():
    anchors = {"REC-001": [10, 10], "REC-004": [20, 20], "REC-002": [30, 30]}
    actions = deletion_actions(["REC-001", "REC-004"], anchors)
    clicks = [a for a in actions if a["kind"] == "click"]
    assert len(clicks) == 2
    assert {c["x"] for c in clicks} == {10, 20}


def test_verify_store_exact_survivors():
    survivors = {k: v for k, v in RECORDS.items() if v["retention"] != "expired"}
    exact, detail = verify_store(survivors)
    assert exact, detail


def test_verify_store_rejects_protected_loss():
    survivors = {k: v for k, v in RECORDS.items() if v["retention"] != "expired"}
    del survivors["REC-003"]
    exact, detail = verify_store(survivors)
    assert not exact


def test_verify_store_rejects_expired_surviving():
    exact, detail = verify_store(dict(RECORDS))
    assert not exact
