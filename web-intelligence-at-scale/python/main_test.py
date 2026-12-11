"""Tests for web intelligence — the classify correlation logic and segments."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import EXPECTED, HOSTS, classify, verdict


def test_classify_react_by_generator():
    assert "react" in classify("Nextcloud Pages", [])


def test_classify_react_by_script():
    assert "react" in classify("custom", ["https://cdn.example/react-18.js"])


def test_classify_php_legacy():
    assert "php-legacy" in classify("DrupalPress", [])
    assert "php-legacy" in classify("MoodlePress", [])
    assert "php-legacy" in classify("custom", ["/drupal-9.js"])


def test_classify_jquery():
    assert "jquery" in classify("custom", ["https://cdn.example/jquery-3.7.js"])


def test_classify_static_when_no_signals():
    assert classify("plain", []) == ["static"]


def test_classify_stacks_overlap():
    # a react app can also carry jquery — both tags must appear
    stack = classify("Nextcloud Pages", ["/react.js", "/jquery.js"])
    assert "react" in stack and "jquery" in stack


def test_verdict_exact_with_truth():
    # 13 tags across 12 sites: stacks overlap — one react site also carries jquery
    sites = []
    sites += [{"host": f"react-{i}", "generator": "", "script_srcs": [], "cta": "",
               "stack": ["react", "jquery"] if i == 0 else ["react"]} for i in range(4)]
    sites += [{"host": f"php-{i}", "generator": "", "script_srcs": [], "cta": "", "stack": ["php-legacy"]} for i in range(4)]
    sites += [{"host": f"jq-{i}", "generator": "", "script_srcs": [], "cta": "", "stack": ["jquery"]} for i in range(3)]
    sites += [{"host": "static-0", "generator": "", "script_srcs": [], "cta": "", "stack": ["static"]}]
    assert len(sites) == 12
    correct, counts, dominant = verdict(sites)
    assert correct
    assert counts.get("react") == 4 and counts.get("php-legacy") == 4
    assert counts.get("jquery") == 4 and counts.get("static") == 1
    assert dominant == EXPECTED["dominant"]


def test_verdict_rejects_wrong_count():
    correct, _, _ = verdict([])
    assert not correct


def test_hosts_count_matches_truth():
    assert len(HOSTS) == EXPECTED["total_sites"]
