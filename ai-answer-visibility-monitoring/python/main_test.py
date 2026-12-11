"""Tests for AI answer visibility — citations, share of voice, evasion control."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import EXPECTED, BRAND, QUERIES, verdict


def truth_results():
    citations = [
        ["northbeam-cloud.example", "vectorfield.example", "helios-compute.example"],
        ["northbeam-cloud.example", "vectorfield.example", "agentops-notes.example"],
        ["helios-compute.example", "agentops-notes.example"],
    ]
    return [{"query": q, "answer_text": "x", "citations": c, "brand_cited": BRAND in c}
            for q, c in zip(QUERIES, citations)]


def test_truth_shape_matches_expected():
    correct, per_query, mentions, sov = verdict(truth_results())
    assert correct
    assert per_query == EXPECTED["citations_per_query"]
    assert mentions == EXPECTED["brand_mentions"]
    assert abs(sov - EXPECTED["share_of_voice"]) < 1e-9


def test_share_of_voice_exact_fraction():
    _, _, mentions, sov = verdict(truth_results())
    assert mentions == 2
    assert abs(sov - 2 / 3) < 1e-9


def test_verdict_rejects_missing_citation():
    results = truth_results()
    results[0]["citations"] = results[0]["citations"][:2]
    correct, *_ = verdict(results)
    assert not correct


def test_verdict_rejects_brand_absent_everywhere():
    results = truth_results()
    for r in results:
        r["citations"] = [c for c in r["citations"] if c != BRAND]
        r["brand_cited"] = False
    correct, *_ = verdict(results)
    assert not correct
