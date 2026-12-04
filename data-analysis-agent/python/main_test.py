"""Unit tests — the analysis loop through a faithful fake machine."""
import json

import pytest

from main import parse_args, analyze, render_ledger


class Result:
    def __init__(self, stdout="", exit_code=0):
        self.success = exit_code == 0
        self.stdout = stdout
        self.stderr = ""
        self.exit_code = exit_code


class FakeMachine:
    """Faithful: the dataset really exists in the tree; probe and analyze
    outputs are computed from it, not invented."""

    def __init__(self, row_count):
        self.tree = {}
        self.rows = row_count
        self.csv = "region,month,units,revenue\n" + "north,3,10,500.0\n" * row_count
        self.runtime_id = "rt-1"
        self.file = type("F", (), {"write": lambda s, p, c: self.tree.__setitem__(p, c)})()

    def run_command(self, cmd, args=None, timeout=None):
        joined = " ".join(args or [])
        if "mkdir" in joined:
            return Result()
        if "generate.py" in joined:
            self.tree["/data/events.csv"] = self.csv
            return Result(f"{self.rows} rows written\n")
        if "stat -c%s" in joined:
            return Result(f"{len(self.csv)}\n")
        if "probe.py" in joined:
            lines = len(self.csv.split("\n")) - 2
            return Result(json.dumps({"columns": ["region", "month", "units", "revenue"], "rows": lines}) + "\n")
        if "analyze.py" in joined:
            return Result(json.dumps({"total_revenue": 500.0 * self.rows, "share_of_top_region": 1.0}) + "\n")
        if "report.json" in joined:
            return Result(json.dumps({"revenue_by_region": {"north": 500.0 * self.rows}, "total_revenue": 500.0 * self.rows}, indent=2))
        return Result()

    def kill(self):
        pass


def test_parse_args():
    assert parse_args([])["rows"] == 200000
    assert parse_args(["--rows", "5000"])["rows"] == 5000
    with pytest.raises(ValueError):
        parse_args(["--rows", "10"])


def test_analyze_ledger_counts_bytes_honestly():
    r = analyze(FakeMachine(5000), 5000)
    assert r["row_count"] == 5000
    assert r["dataset_bytes"] > 50000
    assert r["context_bytes"] < r["dataset_bytes"] / 100
    assert r["report"]["total_revenue"] == 2500000.0


def test_render_ledger_compression():
    out = render_ledger({
        "columns": ["a"], "row_count": 200000, "report": {}, "report_json": "",
        "dataset_bytes": 20e6, "context_bytes": 4e3, "seconds": 42.0,
    })
    assert "20.0MB" in out and "4.0KB" in out and "5000x" in out
