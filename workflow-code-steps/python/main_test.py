"""Unit tests — pipeline threading through faithful fakes."""
import json

import pytest

from main import STEPS, PIPELINE, run_step, run_pipeline, render_report


def test_pipeline_shape():
    assert PIPELINE == ["ingest", "enrich", "validate", "publish"]
    for step in PIPELINE:
        assert len(STEPS[step]) > 50
        assert "/workspace/state/out.json" in STEPS[step]
    for step in PIPELINE[1:]:
        assert "/workspace/state/in.json" in STEPS[step]


class Result:
    def __init__(self, stdout="", success=True):
        self.success = success
        self.stdout = stdout
        self.stderr = ""
        self.exit_code = 0 if success else 1


def fake_create_machine(log):
    """Faithful fake: mirrors the exact data contract of the fixture steps."""
    def create():
        files = {}

        class M:
            runtime_id = "fake"
            file = None

            def __init__(self):
                self.file = type("F", (), {"write": lambda s, p, c: files.__setitem__(p, c)})()

            def run_command(self, cmd, args=None, timeout=None):
                joined = " ".join([cmd] + (args or []))
                if "step.py" in joined:
                    code = files["/workspace/state/step.py"]
                    raw = files.get("/workspace/state/in.json")
                    if code == STEPS["ingest"]:
                        out = {"orders": [
                            {"id": "ORD-1", "sku": "widget", "qty": 5, "unit_price": 12.0},
                            {"id": "ORD-2", "sku": "gadget", "qty": 2, "unit_price": 34.0},
                            {"id": "ORD-3", "sku": "doohickey", "qty": 0, "unit_price": 56.0},
                            {"id": "ORD-4", "sku": "widget", "qty": 11, "unit_price": 12.0},
                        ]}
                    elif code == STEPS["enrich"]:
                        data = json.loads(raw)
                        for o in data["orders"]:
                            o["total"] = round(o["qty"] * o["unit_price"], 2)
                            o["size"] = "bulk" if o["qty"] >= 10 else "standard"
                        out = data
                    elif code == STEPS["validate"]:
                        data = json.loads(raw)
                        out = {"orders": [o for o in data["orders"] if o["qty"] > 0],
                               "rejected": [o["id"] for o in data["orders"] if o["qty"] <= 0]}
                    else:
                        data = json.loads(raw)
                        out = {"published_orders": len(data["orders"]),
                               "published_total": round(sum(o["total"] for o in data["orders"]), 2),
                               "rejected": data["rejected"]}
                    files["/workspace/state/out.json"] = json.dumps(out)
                    log.append("step")
                    return Result("step log\n")
                if joined.startswith("cat"):
                    return Result(files.get("/workspace/state/out.json", ""))
                return Result()

            def kill(self):
                log.append("kill")

        return M()
    return create


def test_run_step_rejects_unknown():
    with pytest.raises(ValueError, match="unknown step"):
        run_step("bogus", None, fake_create_machine([]))


def test_pipeline_threads_to_correct_final_answer():
    results = run_pipeline(fake_create_machine([]))
    assert len(results) == 4
    final = results[3]["state_out"]
    assert final["published_orders"] == 3
    assert final["published_total"] == 260.0
    assert final["rejected"] == ["ORD-3"]
    # enrichment preceded validation — totals present in step-1 output
    assert results[1]["state_out"]["orders"][0]["total"] == 60.0
    assert results[1]["state_out"]["orders"][3]["size"] == "bulk"


def test_render_report():
    out = render_report([
        {"step": "ingest", "log": "ingested 4 orders", "state_out": {}},
        {"step": "publish", "log": "x", "state_out": {"published_orders": 3, "published_total": 260.0, "rejected": ["ORD-3"]}},
    ], 31.2)
    assert "3 orders published totaling $260" in out
    assert "ORD-3" in out
