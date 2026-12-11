"""Tests for deep research agents — the multi-hop correctness predicate."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import json
from main import EXPECTED, is_correct


def truth_result():
    return {
        "temperature": "minus 18 celsius",
        "logging_interval": "15 minutes",
        "revenue_share": "60 percent",
        "chain": ["doc-meridian", "doc-blueport", "doc-coldchain", "doc-harrow"],
        "hops": 4,
    }


def test_correct_with_truth():
    assert is_correct(truth_result())


def test_rejects_wrong_temperature():
    r = truth_result()
    r["temperature"] = "minus 20 celsius"
    assert not is_correct(r)


def test_rejects_short_chain():
    r = truth_result()
    r["chain"] = ["doc-meridian"]
    r["hops"] = 1
    assert not is_correct(r)


def test_rejects_missing_required_doc():
    r = truth_result()
    r["chain"] = ["doc-meridian", "doc-blueport", "doc-harrow"]  # coldchain missing
    assert not is_correct(r)


def test_hops_can_exceed_minimum():
    r = truth_result()
    r["hops"] = 6
    r["chain"] = r["chain"] + ["doc-extra1", "doc-extra2"]
    assert is_correct(r)


def test_corpus_fixture_carries_required_docs():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "corpus.json")
    corpus = json.loads(open(path).read())
    ids = {d["id"] for d in corpus["docs"]}
    for doc_id in ["doc-meridian", "doc-blueport", "doc-harrow", "doc-coldchain"]:
        assert doc_id in ids, f"corpus must carry {doc_id}"
    # the hop chain requires the reference structure to be intact
    by_id = {d["id"]: d for d in corpus["docs"]}
    assert "doc-blueport" in by_id["doc-meridian"]["refs"]
    assert "doc-harrow" in by_id["doc-blueport"]["refs"]


def test_researcher_script_is_valid_python():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "researcher.py")
    compile(open(path).read(), "researcher", "exec")
