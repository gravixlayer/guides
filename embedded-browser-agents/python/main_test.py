"""Tests for embedded browser agents — the isolation contract."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import json
from main import USERS, unwrap, wait_for


def test_users_carry_distinct_plans():
    plans = [u["plan"] for u in USERS]
    assert len(set(plans)) == len(USERS), "isolation proof needs distinct per-user data"


def test_users_carry_distinct_mrr():
    mrrs = [u["mrr"] for u in USERS]
    assert len(set(mrrs)) == len(USERS)


def test_isolation_predicate_logic():
    # the exact predicate from run_user_agent — isolation correct means every
    # field matches the user's own truth
    user = USERS[0]
    parsed = {"who": user["email"], "plan": user["plan"], "seats": user["seats"], "mrr": user["mrr"]}
    correct = (parsed["who"] == user["email"] and parsed["plan"] == user["plan"]
               and parsed["seats"] == user["seats"] and parsed["mrr"] == user["mrr"])
    assert correct
    # cross-contamination must fail
    other = USERS[1]
    contaminated = dict(parsed, mrr=other["mrr"])
    wrong = (contaminated["who"] == user["email"] and contaminated["plan"] == user["plan"]
             and contaminated["seats"] == user["seats"] and contaminated["mrr"] == user["mrr"])
    assert not wrong


def test_unwrap_dict_with_value():
    assert unwrap({"value": 42}) == 42
    assert unwrap({"value": True}) is True
    assert unwrap("plain") == "plain"
    assert unwrap({"other": 1}) == {"other": 1}


def test_wait_for_succeeds_when_predicate_met():
    class FakeBrowser:
        def evaluate(self, bid, expr):
            return {"value": True}
    class FakeMachine:
        browser = FakeBrowser()
    wait_for(FakeMachine(), "b1", "expr", lambda v: v is True, 2000, "test")


def test_wait_for_raises_with_error_detail():
    class FakeBrowser:
        def evaluate(self, bid, expr):
            raise RuntimeError("boom")
    class FakeMachine:
        browser = FakeBrowser()
    try:
        wait_for(FakeMachine(), "b1", "expr", lambda v: v is True, 700, "test")
        assert False, "should have raised"
    except RuntimeError as e:
        assert "test" in str(e)
        assert "boom" in str(e), "the swallowed error must surface in the failure detail"
