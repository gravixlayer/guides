"""Tests for compliance evidence capture — control-state truth."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import EXPECTED, verdict


def truth_pack():
    return {
        "users": [dict(u) for u in EXPECTED["users"]],
        "controls": dict(EXPECTED["controls"]),
        "findings": ["priya@example.com: MFA enrollment pending"],
    }


def test_verdict_exact_with_truth():
    assert verdict(truth_pack())


def test_verdict_rejects_wrong_control_state():
    pack = truth_pack()
    pack["controls"]["mfa-required"] = "advisory"  # the dangerous misread
    assert not verdict(pack)


def test_verdict_rejects_missing_control():
    pack = truth_pack()
    del pack["controls"]["log-retention"]
    assert not verdict(pack)


def test_verdict_rejects_wrong_user_mfa():
    pack = truth_pack()
    pack["users"][2]["mfa"] = "mfa-enrolled"  # priya must stay pending
    assert not verdict(pack)


def test_verdict_rejects_missing_finding():
    pack = truth_pack()
    pack["findings"] = []
    assert not verdict(pack)


def test_expected_users_ordered():
    assert [u["email"] for u in EXPECTED["users"]] == ["maya@example.com", "owen@example.com", "priya@example.com"]


def test_console_fixture_valid_python():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "console.py")
    compile(open(path).read(), "console", "exec")
