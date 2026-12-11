"""Tests for continuous portal monitoring — continuity and control proof."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import verdict, PROBE_SCRIPT, POLL_S, IDLE_EXPIRY_S, WATCH_S


def test_probe_script_valid_python():
    compile(PROBE_SCRIPT, "probe", "exec")


def test_cadence_is_faster_than_expiry():
    # the keep-alive proof only works if polling outpaces the idle expiry
    assert POLL_S < IDLE_EXPIRY_S


def test_watch_outlives_double_expiry():
    # the session must survive well past the idle expiry for the proof to mean anything
    assert WATCH_S >= 2 * IDLE_EXPIRY_S


def test_verdict_exact():
    result = {
        "transitions": [
            {"sid": "SHP-101", "status": "picked up", "at": 10},
            {"sid": "SHP-101", "status": "at hub", "at": 40},
        ],
        "unauthorized_count": 0,
        "re_login_count": 0,
        "final_age_seconds": 78,
        "control_died": True,
    }
    correct, continuous, s101 = verdict(result)
    assert correct and continuous and len(s101) == 2


def test_verdict_fails_on_lapse():
    result = {
        "transitions": [{"sid": "SHP-101", "status": "picked up", "at": 10}, {"sid": "SHP-101", "status": "at hub", "at": 40}],
        "unauthorized_count": 1,
        "re_login_count": 1,
        "final_age_seconds": 78,
        "control_died": True,
    }
    correct, continuous, _ = verdict(result)
    assert not correct and not continuous


def test_verdict_fails_when_control_survives():
    result = {
        "transitions": [{"sid": "SHP-101", "status": "picked up", "at": 10}, {"sid": "SHP-101", "status": "at hub", "at": 40}],
        "unauthorized_count": 0,
        "re_login_count": 0,
        "final_age_seconds": 78,
        "control_died": False,
    }
    correct, _, _ = verdict(result)
    assert not correct


def test_verdict_needs_two_transitions():
    result = {
        "transitions": [{"sid": "SHP-101", "status": "picked up", "at": 10}],
        "unauthorized_count": 0,
        "re_login_count": 0,
        "final_age_seconds": 78,
        "control_died": True,
    }
    correct, _, _ = verdict(result)
    assert not correct
