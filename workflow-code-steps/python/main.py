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
    "audit": 'import json\ndata = json.load(open("/workspace/state/in.json"))\nby_sku = {}\nfor o in data["orders"]:\n    by_sku[o["sku"]] = round(by_sku.get(o["sku"], 0) + o["total"], 2)\ntop = max(by_sku, key=by_sku.get)\nout = {"revenue_by_sku": by_sku, "top_sku": top, "concentration": round(by_sku[top] / sum(by_sku.values()), 3)}\njson.dump(out, open("/workspace/state/out.json", "w"))\nprint(f"audited: top sku {top} at {out[\'concentration\']*100:.0f}% of revenue")',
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


def run_branch(steps, machine):
    """Run a branch's steps inside one machine — state is already on its
    disk, inherited byte-identical from the fork point. The sha256 is taken
    FIRST, before any step mutates the state — it attests the inheritance,
    not the branch's own outputs."""
    hash_out = machine.run_command("sha256sum", args=["/workspace/state/out.json"], timeout=10)
    inherited_hash = hash_out.stdout.split()[0]
    results = []
    for step_name in steps:
        code = STEPS[step_name]
        machine.run_command("cp", args=["/workspace/state/out.json", "/workspace/state/in.json"], timeout=10)
        machine.file.write("/workspace/state/step.py", code)
        run = machine.run_command("python3", args=["/workspace/state/step.py"], timeout=60)
        if not run.success:
            raise RuntimeError(f"branch step {step_name} failed: {run.stderr[-300:]}")
        out = machine.run_command("cat", args=["/workspace/state/out.json"], timeout=15)
        results.append({"step": step_name, "log": run.stdout.strip(), "state_out": json.loads(out.stdout)})
    return results, inherited_hash


def run_pipeline(create_machine, fork_machine=None):
    """Linear head (ingest, enrich) in one machine — then the machine is
    forked mid-pipeline: parallel branches inherit the intermediate state
    byte-identically, filesystem and all. Containers cannot do this. The
    sha256 of the inherited state proves it."""
    from concurrent.futures import ThreadPoolExecutor
    results = []
    state = None
    head_machine = create_machine()
    try:
        for step in ["ingest", "enrich"]:
            code = STEPS[step]
            head_machine.run_command("mkdir", args=["-p", "/workspace/state"], timeout=15)
            if state is not None:
                head_machine.file.write("/workspace/state/in.json", json.dumps(state))
            head_machine.file.write("/workspace/state/step.py", code)
            run = head_machine.run_command("python3", args=["/workspace/state/step.py"], timeout=60)
            if not run.success:
                raise RuntimeError(f"step {step} failed: {run.stderr[-300:]}")
            out = head_machine.run_command("cat", args=["/workspace/state/out.json"], timeout=15)
            results.append({"step": step, "log": run.stdout.strip(), "state_out": json.loads(out.stdout)})
            state = results[-1]["state_out"]

        # fork mid-pipeline: branches inherit /workspace/state byte-identically
        branches = [["validate", "publish"], ["audit"]]
        if fork_machine is not None:
            children = fork_machine(head_machine, len(branches) - 1)
            machines = [head_machine] + children
        else:
            machines = [create_machine() for _ in branches]
            for m, s in zip(machines, branches):
                m.run_command("mkdir", args=["-p", "/workspace/state"], timeout=15)
                m.file.write("/workspace/state/in.json", json.dumps(state))
                m.file.write("/workspace/state/out.json", json.dumps(state))
        try:
            with ThreadPoolExecutor(max_workers=len(machines)) as pool:
                branch_results = list(pool.map(lambda mb: run_branch(mb[1], mb[0]), zip(machines, branches)))
        finally:
            for m in machines[1:]:
                try:
                    m.kill()
                except Exception:
                    pass
        for (branch_res, state_hash), branch in zip(branch_results, branches):
            results.extend({**r, "branch": "/".join(branch), "state_sha256": state_hash} for r in branch_res)
        results.append({"step": "__join__", "branches": branch_results, "state_out": {**branch_results[0][0][-1]["state_out"], "audit": branch_results[1][0][-1]["state_out"]}})
        return results
    finally:
        try:
            head_machine.kill()
        except Exception:
            pass


def render_report(results, wall_seconds):
    lines = []
    for r in results:
        if r["step"] == "__join__":
            continue
        branch = f" [branch {r['branch']}]" if "branch" in r else ""
        lines.append(f"  {r['step']}{branch}: {r['log']}")
    join = next((r for r in results if r["step"] == "__join__"), None)
    final = join["state_out"] if join else {}
    hashes = {r["state_sha256"][:16] for r in results if "state_sha256" in r}
    hash_line = f"inherited state sha256 {'IDENTICAL across branches' if len(hashes) == 1 else 'per-branch ' + str(sorted(hashes))}: {sorted(hashes)[0]}…" if hashes else ""
    audit = final.get("audit", {})
    return "\n".join([
        f"pipeline: linear head + forked parallel branches, each step in isolated machines",
        *lines,
        hash_line,
        f"final state: {final.get('published_orders')} orders published totaling ${final.get('published_total')}, rejected: {', '.join(final.get('rejected', []))}",
        f"audit branch: top sku {audit.get('top_sku')} at {(audit.get('concentration', 0)) * 100:.0f}% of revenue — computed in parallel from the same forked state",
        f"wall-clock: {wall_seconds:.1f}s",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    gx = gravixlayer.GravixLayer()
    started = time.time()

    def fork_machine(base, count):
        """The verified fork contract: children need their client binding."""
        resp = gx.runtime.fork(base.runtime_id, count=count)
        children = []
        for child in resp.children:
            if getattr(child, "_client", None) is None:
                child._client = gx.runtime.client
            children.append(child)
        return children

    print("running the pipeline — linear head, then forked parallel branches…")
    results = run_pipeline(lambda: gx.runtime.create(template="base-small"), fork_machine)
    print("\n" + render_report(results, time.time() - started))
    return 0 if results[-1]["state_out"].get("published_orders") == 3 else 1


if __name__ == "__main__":
    sys.exit(main())
