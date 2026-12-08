"""Faithful fakes mirror the portal's data contract — claims rows, download
entries, and the authenticated-state signal an imported profile produces."""

import pytest

from fixture import EXPECTED
from main import reconcile, render_report, load_portal

CLAIMS_ROWS = [
    {"id": "CLM-1001", "member": "MBR-4471", "service": "2026-11-02", "amount": "1240.00", "status": "paid"},
    {"id": "CLM-1002", "member": "MBR-8830", "service": "2026-11-04", "amount": "318.50", "status": "paid"},
    {"id": "CLM-1003", "member": "MBR-2210", "service": "2026-11-05", "amount": "2100.00", "status": "denied"},
    {"id": "CLM-1004", "member": "MBR-9904", "service": "2026-11-08", "amount": "740.25", "status": "in-review"},
    {"id": "CLM-1005", "member": "MBR-4471", "service": "2026-11-09", "amount": "89.99", "status": "paid"},
    {"id": "CLM-1006", "member": "MBR-5518", "service": "2026-11-11", "amount": "412.00", "status": "in-review"},
]

STATE = {"cookies": [{"name": "session", "value": "x"}], "origins": []}


class CmdResult:
    def __init__(self, success=True):
        self.success = success
        self.stdout = ""
        self.stderr = ""


class FakeBrowser:
    def __init__(self, downloads_listing=None):
        self._listing = downloads_listing

    def open(self, headless=True):
        return {"browser_id": "b1"}

    def close(self, browser_id):
        pass

    def navigate(self, browser_id, url):
        pass

    def click(self, browser_id, target):
        pass

    def import_storage(self, browser_id, state):
        pass

    def evaluate(self, browser_id, expression):
        if "rows" in expression:
            import json
            return {"value": json.dumps({"user": "billing@example.com", "rows": CLAIMS_ROWS})}
        return {"value": ""}

    def downloads(self, browser_id, wait_name="", timeout_ms=0):
        if self._listing is not None:
            return {"downloads": self._listing}
        return {"downloads": [{"filename": wait_name, "state": "completed", "bytes": 1180, "path": f"/dl/{wait_name}"}]}


class FakeSandbox:
    runtime_id = "fake"

    def __init__(self, browser=None):
        self.browser = browser or FakeBrowser()
        self.file = self
        self._files = {}

    def write(self, path, content):
        self._files[path] = content

    def run_cmd(self, cmd, args=None, timeout=None, background=False):
        return CmdResult(True)

    def kill(self):
        pass


def test_fixture_carries_expected_truth():
    portal = load_portal()
    for cid in ["CLM-1001", "CLM-1002", "CLM-1003", "CLM-1004", "CLM-1005", "CLM-1006"]:
        assert cid in portal, f"fixture must carry {cid}"
    assert len(EXPECTED["finalized_claims"]) == 4
    assert len(EXPECTED["in_review"]) == 2
    assert EXPECTED["paid_total"] == 1648.49  # the honest math: 1240.00 + 318.50 + 89.99
    assert "Content-Disposition" in portal, "EOBs must be real attachment downloads"
    assert "application/pdf" in portal, "EOBs must be PDFs"


def test_portal_is_valid_python():
    compile(load_portal(), "portal.py", "exec")


def test_reconciliation_partitions_exactly_and_computes_honest_totals():
    rec = reconcile(FakeSandbox(), STATE)
    assert rec["finalized"] == EXPECTED["finalized_claims"]
    assert rec["in_review"] == EXPECTED["in_review"]
    assert rec["denied"] == EXPECTED["denied"]
    assert rec["paid_total"] == EXPECTED["paid_total"]
    assert rec["login_events"] == 0


def test_every_finalized_claim_yields_an_eob():
    rec = reconcile(FakeSandbox(), STATE)
    assert len(rec["eob_files"]) == len(EXPECTED["finalized_claims"])
    for cid in EXPECTED["finalized_claims"]:
        match = [f for f in rec["eob_files"] if f["name"] == f"EOB-{cid}.pdf"]
        assert match, f"{cid} must have an EOB"
        assert match[0]["bytes"] > 0, f"{cid} EOB must carry bytes"


def test_missing_download_fails_loudly():
    sandbox = FakeSandbox(browser=FakeBrowser(downloads_listing=[]))
    with pytest.raises(RuntimeError, match="never completed"):
        reconcile(sandbox, STATE)


def test_report_declares_exact_match():
    rec = {
        "claims": [], "finalized": EXPECTED["finalized_claims"],
        "in_review": EXPECTED["in_review"], "denied": EXPECTED["denied"],
        "paid_total": EXPECTED["paid_total"],
        "eob_files": [{"name": "EOB-CLM-1001.pdf", "bytes": 1180}], "login_events": 0,
    }
    out = render_report(rec, 12.4)
    assert "EXACT MATCH" in out
    assert "$1648.49" in out
    assert "never touched the login form" in out
