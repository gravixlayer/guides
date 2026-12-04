#!/usr/bin/env python3
"""Workflow automation code-steps: sandboxed steps inside a pipeline.

Each step is untrusted-shaped code running in its own machine; state flows
as files. Same guide as typescript/ and go/.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py
"""
import json
import sys
import time

STEPS = {
    "ingest": 'import json\norders = [\n  {"id": "ORD-1", "sku": "widget", "qty": 5, "unit_price": 12.0},\n  {"id": "ORD-2", "sku": "gadget", "qty": 2, "unit_price": 34.0},\n  {"id": "ORD-3", "sku": "doohickey", "qty": 0, "unit_price": 56.0},\n  {"id": "ORD-4", "sku": "widget", "qty": 11, "unit_price": 12.0},\n]\njson.dump({"orders": orders}, open("/workspace/state/out.json", "w"))\nprint(f"ingested {len(orders)} orders")',
    "enrich": 'import json\ndata = json.load(open("/workspace/state/in.json"))\nfor o in data["orders"]:\n    o["total"] = round(o["qty"] * o["unit_price"], 2)\n    o["size"] = "bulk" if o["qty"] >= 10 else "standard"\njson.dump(data, open("/workspace/state/out.json", "w"))\nprint(f"enriched {len(data[\'orders\'])} orders")',
    "validate": 'import json\ndata = json.load(open("/workspace/state/in.json"))\nvalid = [o for o in data["orders"] if o["qty"] > 0]\nrejected = [o["id"] for o in data["orders"] if o["qty"] <= 0]\nout = {"orders": valid, "rejected": rejected}\njson.dump(out, open("/workspace/state/out.json", "w"))\nprint(f"validated: {len(valid)} pass, {len(rejected)} rejected")',
    "publish": 'import json\ndata = json.load(open("/workspace/state/in.json"))\ntotal = round(sum(o["total"] for o in data["orders"]), 2)\nout = {"published_orders": len(data["orders"]), "published_total": total, "rejected": data["rejected"]}\njson.dump(out, open("/workspace/state/out.json", "w"))\nprint(f"published {out[\'published_orders\']} orders totaling {total}")',
}

PIPELINE = ["ingest", "enrich", "validate", "publish"]


def run_step(step_name, state_in, create_machine):
    """Run one pipeline step in its own isolated machine."""
    code = STEPS.get(step_name)
    if code is None:
        raise ValueError(f"unknown step: {step_name}")
    machine = create_machine()
    try:
        machine.run_command("mkdir", args=["-p", "/workspace/state"], timeout=15)
        machine.file.write("/workspace/state/step.py", code)
        if state_in is not None:
            machine.file.write("/workspace/state/in.json", json.dumps(state_in))
        else:
            machine.run_command("rm", args=["-f", "/workspace/state/in.json"], timeout=10)
        run = machine.run_command("python3", args=["/workspace/state/step.py"], timeout=60)
        if not run.success:
            raise RuntimeError(f"step {step_name} failed: {run.stderr[-300:]}")
        out = machine.run_command("cat", args=["/workspace/state/out.json"], timeout=15)
        return {"step": step_name, "log": run.stdout.strip(), "state_out": json.loads(out.stdout)}
    finally:
        try:
            machine.kill()
        except Exception:
            pass


def run_pipeline(create_machine):
    results = []
    state = None
    for step in PIPELINE:
        result = run_step(step, state, create_machine)
        results.append(result)
        state = result["state_out"]
    return results


def render_report(results, wall_seconds):
    lines = [f"  {r['step']}: {r['log']}" for r in results]
    final = results[-1]["state_out"] if results else {}
    return "\n".join([
        f"pipeline: {len(results)} steps, each in its own isolated machine",
        *lines,
        f"final state: {final.get('published_orders')} orders published totaling ${final.get('published_total')}, rejected: {', '.join(final.get('rejected', []))}",
        f"wall-clock: {wall_seconds:.1f}s",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    gx = gravixlayer.GravixLayer()
    started = time.time()

    print("running the pipeline — every step isolated in its own machine…")
    results = run_pipeline(lambda: gx.runtime.create(template="base-small"))
    print("\n" + render_report(results, time.time() - started))
    return 0 if results[-1]["state_out"].get("published_orders") == 3 else 1


if __name__ == "__main__":
    sys.exit(main())
