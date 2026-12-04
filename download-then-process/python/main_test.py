"""Unit tests for download-then-process — fakes injected, nothing touches the network."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

from main import PORTAL, ANALYZER, REPORTS, execute, sign_in, download, start_portal


def test_portal_is_valid_python():
    compile(PORTAL, "portal.py", "exec")


def test_portal_serves_login_reports_and_download_links():
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "portal.py"
        p.write_text(PORTAL)
        proc = subprocess.Popen([sys.executable, str(p)])
        try:
            import urllib.request
            for _ in range(40):
                try:
                    login = urllib.request.urlopen("http://127.0.0.1:8080/", timeout=1).read().decode()
                    break
                except Exception:
                    import time
                    time.sleep(0.25)
            else:
                pytest.fail("portal never answered")
            assert "Vendor Portal" in login
            reports = urllib.request.urlopen("http://127.0.0.1:8080/reports", timeout=1).read().decode()
            for name in REPORTS:
                assert f"/download/{name}" in reports
            csv_body = urllib.request.urlopen("http://127.0.0.1:8080/download/report-1.csv", timeout=1).read().decode()
            assert "invoice_id" in csv_body and "INV-1001" in csv_body
        finally:
            proc.kill()
            proc.wait()


def test_analyzer_is_valid_python_and_correct_on_fixture_data():
    compile(ANALYZER, "analyze.py", "exec")
    with tempfile.TemporaryDirectory() as d:
        fixture = Path(d) / "r.csv"
        fixture.write_text("invoice_id,vendor,amount,status\nINV-1,acme,100.0,paid\nINV-2,acme,50.0,pending\n")
        analyzer = Path(d) / "analyze.py"
        analyzer.write_text(ANALYZER)
        out = subprocess.run([sys.executable, str(analyzer), str(fixture)], capture_output=True, text=True)
        assert out.returncode == 0, out.stderr
        result = json.loads(out.stdout)
        assert result["invoices"] == 2
        assert result["total_amount"] == 150.0
        assert result["by_status"] == {"paid": 1, "pending": 1}
        assert result["by_vendor"] == {"acme": 150.0}


class FakeResult:
    def __init__(self, stdout="", success=True, exit_code=0, stderr=""):
        self.stdout = stdout
        self.success = success
        self.exit_code = exit_code
        self.stderr = stderr


class FakeBrowser:
    def __init__(self, fail_evaluate=False):
        self.fail_evaluate = fail_evaluate

    def open(self, headless=False):
        return {"browser_id": "br-1"}

    def navigate(self, browser_id, url):
        return {"settled": True}

    def evaluate(self, browser_id, expression):
        if self.fail_evaluate:
            return {"value": False}
        if "querySelectorAll" in expression:
            return {"value": len(REPORTS)}
        if "location.pathname" in expression:
            return {"value": "/reports"}
        if ".value" in expression:
            return {"value": "demo-password"}
        return {"value": True}

    def fill(self, browser_id, target, text=""):
        pass

    def click(self, browser_id, target):
        pass

    def downloads(self, browser_id, wait_name="", timeout_ms=0):
        return {"downloads": [{
            "filename": wait_name, "state": "completed",
            "path": f"/home/user/Downloads/{wait_name}", "bytes": 1200,
        }]}


class FakeFile:
    def __init__(self):
        self.writes = []

    def write(self, path, content):
        self.writes.append(path)

    def read(self, path):
        class R:
            content = "invoice_id,vendor,amount,status\nINV-1,acme,100.0,paid\n"
        return R()


class FakeRuntime:
    def __init__(self, browser=None, crash_at=None):
        self.runtime_id = "rt-fake"
        self.file = FakeFile()
        self.browser = browser or FakeBrowser()
        self.killed = False
        self.crash_at = crash_at

    def run_cmd(self, cmd, args=None, timeout=None, background=False):
        if self.crash_at == "run_cmd":
            raise RuntimeError("boom")
        if cmd == "python3" and args and "analyze.py" in args[0]:
            return FakeResult(json.dumps({"invoices": 120, "total_amount": 1.0, "by_status": {}, "by_vendor": {}}))
        return FakeResult("")

    def kill(self):
        self.killed = True


def test_end_to_end_fake_signin_downloads_analyzer_artifacts_kill():
    rt = FakeRuntime()
    with tempfile.TemporaryDirectory() as d:
        summary = execute(rt, d)
        result = json.loads(summary)
        assert result["invoices"] == 120
        assert (Path(d) / "summary.json").exists()
        for name in REPORTS:
            assert (Path(d) / name).exists()
    assert rt.killed
    assert "/workspace/portal.py" in rt.file.writes
    assert "/workspace/analyze.py" in rt.file.writes


def test_signin_rejects_unsettled_navigation():
    rt = FakeRuntime()

    rt.browser.navigate = lambda bid, url: {"settled": False}
    with pytest.raises(RuntimeError, match="did not settle"):
        sign_in(rt, "br-1")


def test_download_rejects_when_no_completed_entry():
    rt = FakeRuntime()
    rt.browser.downloads = lambda bid, wait_name="", timeout_ms=0: {"downloads": []}
    with pytest.raises(RuntimeError, match="did not complete"):
        download(rt, "br-1", "report-1.csv")


def test_crashed_step_still_destroys_machine():
    rt = FakeRuntime(crash_at="run_cmd")
    with tempfile.TemporaryDirectory() as d:
        with pytest.raises(RuntimeError):
            execute(rt, d)
    assert rt.killed


def test_start_portal_fails_loudly_when_probe_never_passes():
    rt = FakeRuntime()
    original = rt.run_cmd

    def failing(cmd, args=None, timeout=None, background=False):
        if cmd == "curl":
            return FakeResult("", success=False, exit_code=7)
        return original(cmd, args, timeout, background)

    rt.run_cmd = failing
    with pytest.raises(RuntimeError, match="portal did not start"):
        start_portal(rt)
