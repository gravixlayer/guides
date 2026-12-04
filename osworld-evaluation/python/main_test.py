"""Unit tests for the osworld harness — pure logic only, nothing touches the network."""
import pytest

import main

from main import (
    parse_options, model_key_env, parse_python_version, supported_python,
    select_tasks, shard, mark_clean_state_provider, lane_budget_ms, hash_tree,
)


def test_parse_options_defaults():
    o = parse_options([])
    assert o["tasks"] == 3 and o["model"] == "gpt-4o" and o["envs"] == 1 and o["max_steps"] == 15
    assert not o["verify"] and not o["clean"]


def test_parse_options_validation():
    with pytest.raises(ValueError):
        parse_options(["--tasks", "0"])
    with pytest.raises(ValueError):
        parse_options(["--tasks", "abc"])
    with pytest.raises(ValueError):
        parse_options(["--observation", "bogus"])
    assert parse_options(["--ci"])["tasks"] == 1


def test_model_key_env_families():
    assert model_key_env("gpt-4o") == "OPENAI_API_KEY"
    assert model_key_env("o3") == "OPENAI_API_KEY"
    assert model_key_env("claude-sonnet-4-5") == "ANTHROPIC_API_KEY"
    assert model_key_env("gemini-2.0") == "GOOGLE_API_KEY"
    assert model_key_env("qwen-vl") == "DASHSCOPE_API_KEY"
    assert model_key_env("llama-local") is None


def test_parse_python_version():
    assert parse_python_version("Python 3.12.7") == (3, 12)
    assert parse_python_version("garbage") is None
    assert supported_python((3, 10)) and supported_python((3, 12))
    assert not supported_python((3, 9)) and not supported_python((3, 13))


def test_select_tasks_deterministic_and_bounded():
    all_tasks = {"chrome": ["b", "a", "c"], "gimp": ["z", "y"]}
    sel = select_tasks(all_tasks, 3)
    assert sel == {"chrome": ["a", "b", "c"]}
    sel = select_tasks(all_tasks, 4)
    assert sel["chrome"] == ["a", "b", "c"] and sel["gimp"] == ["y"]
    assert select_tasks(all_tasks, 2, domain="gimp") == {"gimp": ["y", "z"]}


def test_shard_roundrobin_lossless():
    selection = {"chrome": ["a", "b", "c"], "gimp": ["x", "y"]}
    shards = shard(selection, 2)
    assert len(shards) == 2
    flat = sorted(t for s in shards for ids in s.values() for t in ids)
    assert flat == ["a", "b", "c", "x", "y"]
    # single task never shards beyond one lane
    assert len(shard({"chrome": ["a"]}, 4)) == 1


def test_mark_clean_state_provider_patches_once():
    src = 'x\nif self.provider_name in {"docker"}:\n    pass\n'
    patched = mark_clean_state_provider(src)
    assert '"gravix", "docker"' in patched
    # idempotent — already patched source returns unchanged
    assert mark_clean_state_provider(patched) == patched


def test_mark_clean_state_provider_throws_when_layout_moved():
    with pytest.raises(RuntimeError, match="clean-state provider set"):
        mark_clean_state_provider("nothing relevant here")


def test_lane_budget_scales_with_tasks_and_steps():
    assert lane_budget_ms(1, 15) == 15 * 45_000 + 300_000
    assert lane_budget_ms(3, 15) == 3 * lane_budget_ms(1, 15)


def test_hash_tree_deterministic_and_content_sensitive(tmp_path):
    import hashlib
    (tmp_path / "b").mkdir()
    (tmp_path / "a.txt").write_text("alpha")
    (tmp_path / "b" / "c.txt").write_text("beta")

    def digest():
        h = hashlib.sha256()
        hash_tree(tmp_path, h)
        return h.hexdigest()

    first = digest()
    assert digest() == first  # deterministic
    (tmp_path / "a.txt").write_text("changed")
    assert digest() != first  # content-sensitive


class TemplateListResponseShape:
    """Faithful fake of the verified SDK contract: list() returns an object
    whose .templates carries objects with .name — not dicts, not a plain list."""

    def __init__(self, names):
        self.templates = [type("TemplateInfo", (), {"name": n})() for n in names]
        self.limit = 100
        self.offset = 0


def test_ensure_template_reuses_existing_without_building(monkeypatch, capsys):
    import sys
    import types

    calls = []
    fake_sdk = types.ModuleType("gravixlayer")
    fake_sdk.GravixLayer = lambda: type("C", (), {"templates": type("T", (), {"list": lambda self: TemplateListResponseShape(["osworld-abcd1234"])})()})()
    monkeypatch.setitem(sys.modules, "gravixlayer", fake_sdk)
    monkeypatch.setattr(main, "run", lambda *a, **k: calls.append(a))
    main.ensure_template("osworld-abcd1234")
    assert calls == []  # exists — the slow build never runs
    assert "reusing" in capsys.readouterr().out


def test_ensure_template_builds_when_missing(monkeypatch, capsys):
    import sys
    import types

    calls = []
    fake_sdk = types.ModuleType("gravixlayer")
    fake_sdk.GravixLayer = lambda: type("C", (), {"templates": type("T", (), {"list": lambda self: TemplateListResponseShape(["osworld-other99"])})()})()
    monkeypatch.setitem(sys.modules, "gravixlayer", fake_sdk)
    monkeypatch.setattr(main, "run", lambda *a, **k: calls.append(a))
    main.ensure_template("osworld-abcd1234")
    assert len(calls) == 1
    assert "desktop_env.providers.gravix.build_template" in calls[0][1]
    assert "building" in capsys.readouterr().out
