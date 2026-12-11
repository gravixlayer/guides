"""Tests for regulated data analysis — reconciliation truth and isolation."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import CLIENTS, verdict


def test_fixture_ledgers_are_internally_consistent():
    # the closing balance of each ledger must equal opening plus net movement
    for c in CLIENTS:
        lines = [l for l in c["ledger"].strip().split("\n")[1:] if l]
        amounts = [float(l.split(",")[2]) for l in lines]
        opening = amounts[0]
        closing = float(lines[-1].split(",")[3])
        assert abs(opening + sum(amounts[1:]) - closing) < 0.005, f"{c['id']} ledger does not reconcile internally"


def test_fixture_matches_declared_expectations():
    for c in CLIENTS:
        lines = [l for l in c["ledger"].strip().split("\n")[1:] if l]
        total_in = sum(float(l.split(",")[2]) for l in lines if float(l.split(",")[2]) > 0)
        total_out = sum(-float(l.split(",")[2]) for l in lines if float(l.split(",")[2]) < 0)
        assert f"{total_in:.2f}" == c["expected"]["total_in"], c["id"]
        assert f"{total_out:.2f}" == c["expected"]["total_out"], c["id"]


def test_verdict_exact_with_truth():
    results = {c["id"]: dict(c["expected"]) for c in CLIENTS}
    assert verdict(results)


def test_verdict_rejects_cross_contamination():
    # client-a's totals appearing in client-b's machine is the failure mode isolation prevents
    results = {c["id"]: dict(c["expected"]) for c in CLIENTS}
    results["client-b"]["closing_balance"] = CLIENTS[0]["expected"]["closing_balance"]
    assert not verdict(results)


def test_verdict_rejects_missing_client():
    assert not verdict({})


def test_analysis_script_valid():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "analysis.py")
    compile(open(path).read(), "analysis", "exec")
