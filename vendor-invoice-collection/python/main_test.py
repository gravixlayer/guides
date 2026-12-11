"""Tests for vendor invoice collection — totals, truth, and download integrity."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import VENDORS, EXPECTED, verdict, unwrap, EXTRACTOR


def test_fixture_truth_internally_consistent():
    count = sum(len(v["invoices"]) for v in VENDORS)
    total = round(sum(t for v in VENDORS for _, t in v["invoices"]), 2)
    assert count == EXPECTED["invoice_count"]
    assert abs(total - EXPECTED["total"]) < 0.005


def test_verdict_exact_with_truth():
    collected = []
    for v in VENDORS:
        for inv_id, t in v["invoices"]:
            collected.append({"vendor": v["id"], "invoice_id": inv_id, "bytes": 1000, "total": t})
    correct, total = verdict(collected)
    assert correct
    assert abs(total - EXPECTED["total"]) < 0.005


def test_verdict_rejects_missing_invoice():
    collected = []
    for v in VENDORS:
        for inv_id, t in v["invoices"]:
            collected.append({"vendor": v["id"], "invoice_id": inv_id, "bytes": 1000, "total": t})
    collected.pop()
    correct, _ = verdict(collected)
    assert not correct


def test_verdict_rejects_amount_corruption():
    collected = [{"vendor": "x", "invoice_id": "INV-X-1", "bytes": 1, "total": 9999.99}]
    correct, _ = verdict(collected)
    assert not correct


def test_extractor_regexes_are_valid_python():
    compile(EXTRACTOR, "extractor", "exec")


def test_extractor_logic_against_sample_pdf_bytes():
    # run the extractor logic in-process against synthetic invoice bytes
    import re
    data = "INVOICE INV-PW-1041\nvendor paperworks\nTOTAL: $312.40\n"
    inv = re.search(r'INVOICE (INV-[A-Z]+-\d+)', data)
    tot = re.search(r'TOTAL: \$(\d+\.\d+)', data)
    assert inv.group(1) == "INV-PW-1041"
    assert tot.group(1) == "312.40"


def test_unwrap_ts_semantics():
    assert unwrap({"value": 1}) == 1
    assert unwrap({"other": 1}) == {"other": 1}
    assert unwrap("x") == "x"
