"""Tests for IT access provisioning — the denied-login proof shape."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import APPS, verdict, PROBE_SCRIPT


def test_probe_script_is_valid_python():
    compile(PROBE_SCRIPT, "probe", "exec")


def test_apps_cover_both_end_states():
    states = {a["end_state"] for a in APPS}
    assert "deleted" in states and "disabled" in states


def test_verdict_exact():
    end_states = {"teamchat": "deleted", "crmplus": "deleted", "legacyhr": "disabled"}
    before = {"teamchat": True, "crmplus": True, "legacyhr": True}
    after = {"teamchat": False, "crmplus": False, "legacyhr": False}
    correct, baseline_ok, revoked_ok = verdict(end_states, before, after)
    assert correct and baseline_ok and revoked_ok


def test_verdict_fails_when_access_survives():
    end_states = {"teamchat": "deleted", "crmplus": "deleted", "legacyhr": "disabled"}
    before = {"teamchat": True, "crmplus": True, "legacyhr": True}
    after = {"teamchat": False, "crmplus": True, "legacyhr": False}
    correct, _, revoked_ok = verdict(end_states, before, after)
    assert not correct and not revoked_ok


def test_verdict_fails_on_broken_baseline():
    # access that never worked proves nothing about revocation
    end_states = {"teamchat": "deleted", "crmplus": "deleted", "legacyhr": "disabled"}
    before = {"teamchat": False, "crmplus": True, "legacyhr": True}
    after = {"teamchat": False, "crmplus": False, "legacyhr": False}
    correct, baseline_ok, _ = verdict(end_states, before, after)
    assert not correct and not baseline_ok


def test_verdict_fails_on_wrong_end_state():
    end_states = {"teamchat": "deleted", "crmplus": "disabled", "legacyhr": "disabled"}
    before = {"teamchat": True, "crmplus": True, "legacyhr": True}
    after = {"teamchat": False, "crmplus": False, "legacyhr": False}
    correct, _, _ = verdict(end_states, before, after)
    assert not correct
