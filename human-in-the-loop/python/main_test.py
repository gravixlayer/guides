"""Unit tests for human-in-the-loop — fakes injected, nothing touches the network."""
import pytest

from main import PORTAL, eval_text, drive_to_mfa_wall, run, verdict


def test_portal_is_valid_python():
    compile(PORTAL, "portal.py", "exec")


def test_portal_has_mfa_wall_and_account():
    assert "MFA_CODE" in PORTAL and "482916" in PORTAL
    assert "Verification required" in PORTAL
    assert "Balance: $12,480.20" in PORTAL


def test_eval_text_unwraps_response_shapes():
    assert eval_text({"value": "v"}) == "v"
    assert eval_text("plain") == "plain"


class FakeResult:
    def __init__(self, stdout=""):
        self.stdout = stdout
        self.success = True
        self.stderr = ""
        self.exit_code = 0


class FakeBrowser:
    """Scripted browser: titles cycle sign-in → verification → account;
    human mode records whether agent input was attempted."""

    def __init__(self):
        self.titles = ["Verification required"]
        self.control_mode = "agent"
        self.fill_attempts_in_human_mode = 0
        self.closed = []
        self.post_handback_fill = False

    def open(self, runtime_id, **kw):
        return {"browser_id": "br-fake"}

    def close(self, runtime_id, browser_id):
        self.closed.append(browser_id)

    def navigate(self, runtime_id, browser_id, url, **kw):
        return {"settled": True}

    def fill(self, runtime_id, browser_id, target, text="", **kw):
        if self.control_mode == "human":
            self.fill_attempts_in_human_mode += 1
            raise RuntimeError("409 control mode is human")
        if target.get("value") == "#code" and text == "482916":
            self.post_handback_fill = True
            self.titles = ["Account"]
        return {}

    def click(self, runtime_id, browser_id, target, **kw):
        return {}

    def evaluate(self, runtime_id, browser_id, expression, **kw):
        return {"value": self.titles[0]}

    def view(self, runtime_id, browser_id, **kw):
        return {"watch_url": "https://watch.example.com/view?vt=tok"}

    def set_control_mode(self, runtime_id, browser_id, mode):
        self.control_mode = mode
        return {}


class FakeRuntime:
    def __init__(self):
        self.runtime_id = "rt-fake"
        self.killed = False
        self.writes = []

    class _File:
        def __init__(self, outer):
            self.outer = outer

        def write(self, path, content):
            self.outer.writes.append(path)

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


def test_drive_to_mfa_wall_synchronizes_on_title():
    browser = FakeBrowser()
    drive_to_mfa_wall(browser, "rt", "br")  # title already verification — returns


def test_drive_to_mfa_wall_times_out_without_wall():
    browser = FakeBrowser()
    browser.titles = ["Sign in"]  # never reaches the wall
    import main
    orig = main.time.monotonic
    # shrink the window by monkeypatching sleep to jump time forward is
    # overkill — instead assert the exception type when the deadline passes:
    # run the real loop with a tiny deadline via direct injection
    with pytest.raises(RuntimeError, match="MFA wall never arrived"):
        # emulate deadline passing instantly
        real_monotonic = main.time.monotonic
        ticks = iter([0, 0, 100])
        main.time.monotonic = lambda: next(ticks, 100)
        try:
            drive_to_mfa_wall(browser, "rt", "br")
        finally:
            main.time.monotonic = real_monotonic


def test_handoff_proof_holds_in_verify_mode(monkeypatch):
    browser = FakeBrowser()
    rt, client = make_client(browser)
    # the live-view probe hits the network in production — in unit scope the
    # fake URL never resolves, so view_link_live is legitimately False here;
    # monkeypatch the probe target instead: patch urllib.request.urlopen
    class Resp:
        status = 200

        def read(self):
            return b""

    monkeypatch.setattr("urllib.request.urlopen", lambda url, timeout=0: Resp())
    proof = run(client, interactive=False)
    assert proof["agent_blocked_during_human_mode"]
    assert proof["agent_resumed_after_handback"]
    assert proof["flow_completed"]
    assert proof["view_link_live"]
    assert "HANDOFF PROOF HOLDS" in verdict(proof)
    assert browser.fill_attempts_in_human_mode == 1
    assert rt.killed
    assert browser.closed == ["br-fake"]


def test_verdict_fails_when_any_link_breaks():
    proof = {
        "view_link_live": True,
        "agent_blocked_during_human_mode": False,
        "agent_resumed_after_handback": True,
        "flow_completed": True,
    }
    assert "PROOF FAILED" in verdict(proof)


def test_crash_still_destroys_machine():
    browser = FakeBrowser()
    rt, client = make_client(browser)

    def exploding_navigate(*a, **kw):
        raise RuntimeError("boom")

    browser.navigate = exploding_navigate
    with pytest.raises(RuntimeError):
        run(client, interactive=False)
    assert rt.killed
