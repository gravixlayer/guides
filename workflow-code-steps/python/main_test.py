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
                self._files = files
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
                    elif code == STEPS["audit"]:
                        data = json.loads(raw)
                        by_sku = {}
                        for o in data["orders"]:
                            by_sku[o["sku"]] = round(by_sku.get(o["sku"], 0) + o["total"], 2)
                        top = max(by_sku, key=by_sku.get)
                        out = {"revenue_by_sku": by_sku, "top_sku": top,
                               "concentration": round(by_sku[top] / sum(by_sku.values()), 3)}
                    else:
                        data = json.loads(raw)
                        out = {"published_orders": len(data["orders"]),
                               "published_total": round(sum(o["total"] for o in data["orders"]), 2),
                               "rejected": data["rejected"]}
                    files["/workspace/state/out.json"] = json.dumps(out)
                    log.append("step")
                    return Result("step log\n")
                if joined.startswith("cp"):
                    parts = joined.split()
                    if parts[1] in files:
                        files[parts[2]] = files[parts[1]]
                    return Result()
                if joined.startswith("sha256sum"):
                    import hashlib
                    content = files.get(joined.split()[1], "")
                    return Result(hashlib.sha256(content.encode()).hexdigest() + "  " + joined.split()[1])
                if joined.startswith("cat"):
                    return Result(files.get("/workspace/state/out.json", ""))
                return Result()

            def kill(self):
                log.append("kill")

        return M()
    return create


def fake_fork_machine(log):
    """Faithful fork: the child's filesystem is a byte-identical copy of the
    parent's at fork time — exactly what the platform primitive guarantees."""
    def fork(base, count):
        children = []
        for i in range(count):
            child = fake_create_machine(log)()
            child._files.update(base._files)
            children.append(child)
        log.append("fork")
        return children
    return fork


def test_run_step_rejects_unknown():
    with pytest.raises(ValueError, match="unknown step"):
        run_step("bogus", None, fake_create_machine([]))


def test_pipeline_threads_to_correct_final_answer():
    log = []
    results = run_pipeline(fake_create_machine(log), fake_fork_machine(log))
    steps = [r["step"] for r in results]
    assert steps[:2] == ["ingest", "enrich"]
    assert "validate" in steps and "publish" in steps and "audit" in steps
    join = next(r for r in results if r["step"] == "__join__")
    final = join["state_out"]
    assert final["published_orders"] == 3
    assert final["published_total"] == 260.0
    assert final["rejected"] == ["ORD-3"]
    # the audit branch computed from the same intermediate state
    assert final["audit"]["top_sku"] == "widget"
    assert abs(final["audit"]["concentration"] - 0.738) < 0.01
    # enrichment preceded the fork — totals present in step-1 output
    assert results[1]["state_out"]["orders"][0]["total"] == 60.0
    assert results[1]["state_out"]["orders"][3]["size"] == "bulk"
    assert "fork" in log


def test_inherited_state_hash_identical_across_fork_branches():
    log = []
    results = run_pipeline(fake_create_machine(log), fake_fork_machine(log))
    hashes = {r["state_sha256"] for r in results if "state_sha256" in r}
    assert len(hashes) == 1, f"inheritance proof must be a single hash, got {hashes}"


def test_render_report():
    out = render_report([
        {"step": "ingest", "log": "ingested 4 orders", "state_out": {}},
        {"step": "publish", "log": "x", "state_out": {}, "branch": "validate/publish", "state_sha256": "abcdef1234567890"},
        {"step": "audit", "log": "y", "state_out": {}, "branch": "audit", "state_sha256": "abcdef1234567890"},
        {"step": "__join__", "log": "", "state_out": {"published_orders": 3, "published_total": 260.0, "rejected": ["ORD-3"], "audit": {"top_sku": "widget", "concentration": 0.738}}},
    ], 31.2)
    assert "3 orders published totaling $260" in out
    assert "ORD-3" in out
    assert "IDENTICAL across branches" in out
    assert "widget" in out
