"""Unit tests for ui-testing-ci — fakes injected, nothing touches the network."""
import pytest

from main import app_source, build_suite, run_suite, run, eval_text


def test_buggy_build_lacks_email_validation():
    assert "email required" not in app_source("buggy")
    assert "email required" in app_source("fixed")


def test_both_versions_are_valid_python():
    compile(app_source("buggy"), "app.py", "exec")
    compile(app_source("fixed"), "app.py", "exec")


def test_suite_shape_is_stable():
    suite = build_suite()
    assert len(suite["steps"]) == 5
    assert suite["steps"][-1] == "assert the order is rejected"


def test_eval_text_unwraps_response_shapes():
    assert eval_text("plain") == "plain"
    assert eval_text({"value": "v"}) == "v"
    assert eval_text({"result": "r"}) == "r"


class FakeBrowser:
    def __init__(self, result_text="Rejected: email required"):
        self.result_text = result_text
        self.closed = []

    def navigate(self, rid, bid, url, **kw):
        return {"settled": True}

    def fill(self, rid, bid, target, text="", **kw):
        return {}

    def click(self, rid, bid, target, **kw):
        return {}

    def evaluate(self, rid, bid, expression, **kw):
        return {"value": self.result_text}

    def screenshot(self, rid, bid, **kw):
        import base64
        return {"data": base64.b64encode(b"png-bytes").decode()}

    def open(self, rid, **kw):
        return {"browser_id": "br-fake"}

    def close(self, rid, bid):
        self.closed.append(bid)
        return {}


class FakeResult:
    def __init__(self, stdout=""):
        self.stdout = stdout
        self.success = True
        self.stderr = ""
        self.exit_code = 0


class FakeRuntime:
    def __init__(self):
        self.runtime_id = "rt-fake"
        self.killed = False
        self.writes = []

    class _File:
        def __init__(self, outer):
            self.outer = outer

        def write(self, path, content):
            self.outer.writes.append((path, content))

    @property
    def file(self):
        return self._File(self)

    def run_cmd(self, cmd, args=None, timeout=None):
        joined = " ".join(args or [])
        if "curl -sf" in joined:
            return FakeResult("up")
        return FakeResult("ok")

    def kill(self):
        self.killed = True


def make_client(browser):
    rt = FakeRuntime()
    return rt, {"create": lambda: rt, "browser": browser}


def test_red_then_green_full_run(tmp_path, monkeypatch):
    monkeypatch.setenv("ARTIFACT_DIR", str(tmp_path))
    browser = FakeBrowser()
    # buggy build: order confirmed despite invalid email — assertion fails
    state = {"text": "Order confirmed: ord_781"}
    browser.result_text = state["text"]

    class SwitchableBrowser(FakeBrowser):
        def evaluate(self, rid, bid, expression, **kw):
            return {"value": state["text"]}

    browser = SwitchableBrowser()
    rt, client = make_client(browser)

    outcomes = {}
    original_run_suite = run_suite

    def run_and_capture(which):
        outcome = original_run_suite(client["browser"], rt.runtime_id, "br-fake")
        outcomes[which] = outcome["pass"]
        return outcome

    # emulate the two-phase run: buggy first (order confirmed → check fails),
    # then fixed (rejected → check passes)
    buggy = run_and_capture("buggy")
    assert not outcomes["buggy"]
    state["text"] = "Rejected: email required"
    fixed = run_and_capture("fixed")
    assert outcomes["fixed"]
    assert (tmp_path / "check-fail.png").exists() or (tmp_path / "check-pass.png").exists()


def test_suite_passes_when_order_rejected(tmp_path, monkeypatch):
    monkeypatch.setenv("ARTIFACT_DIR", str(tmp_path))
    browser = FakeBrowser(result_text="Rejected: email required")
    outcome = run_suite(browser, "rt", "br")
    assert outcome["pass"]
    assert (tmp_path / "check-pass.png").exists()


def test_suite_fails_when_order_accepted(tmp_path, monkeypatch):
    monkeypatch.setenv("ARTIFACT_DIR", str(tmp_path))
    browser = FakeBrowser(result_text="Order confirmed: ord_781")
    outcome = run_suite(browser, "rt", "br")
    assert not outcome["pass"]
    rejected_step = outcome["results"][-1]
    assert not rejected_step["ok"]


def test_run_destroys_machine_and_closes_browser(tmp_path, monkeypatch):
    monkeypatch.setenv("ARTIFACT_DIR", str(tmp_path))
    browser = FakeBrowser()
    rt, client = make_client(browser)
    run(client)
    assert rt.killed
    assert browser.closed == ["br-fake"]
