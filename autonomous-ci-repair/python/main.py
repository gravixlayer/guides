"""Autonomous CI repair — Python port.

Red in, green out, minimal fix — the repair loop runs inside the sandbox.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

EXPECTED = {
    "test_count": 5,
    "max_iterations": 3,
    "fix_applied": True,
    "diagnosis": "boundary-inversion",
}


def load(name):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name)) as fh:
        return fh.read()


def stdout_of(r):
    return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""


def stderr_of(r):
    return (r.stderr if hasattr(r, "stderr") else r.get("stderr", "")) or ""


def success_of(r):
    return r.success if hasattr(r, "success") else r.get("success", False)


def run_repair(machine):
    """The repair loop runs inside the sandbox — clone-equivalent, test, fix, verify."""
    machine.run_cmd("mkdir", args=["-p", "/workspace/repo/src", "/workspace/repo/tests"], timeout=10)
    machine.file.write("/workspace/repo/src/calc.py", load("calc.py"))
    machine.file.write("/workspace/repo/tests/test_calc.py", load("test_calc.py"))
    machine.file.write("/workspace/repo/src/__init__.py", "")
    machine.file.write("/workspace/repo/tests/__init__.py", "")
    machine.file.write("/workspace/repairer.py", load("repairer.py"))

    # the red baseline is the repairer's own first observation — recorded
    # inside the loop before any fix is applied, never assumed
    run = machine.run_cmd("python3", args=["/workspace/repairer.py"], timeout=120)
    if not success_of(run):
        raise RuntimeError(f"repairer crashed: {stderr_of(run)[:200]}")
    repair = json.loads(stdout_of(run).strip().split("\n")[-1])
    return repair, repair.get("baseline_red") is True


def is_correct(repair, baseline_red):
    return (baseline_red
            and repair.get("final_green")
            and repair.get("test_count") == EXPECTED["test_count"]
            and repair.get("fix_applied")
            and repair.get("diagnosis") == EXPECTED["diagnosis"]
            and repair.get("iterations", 99) <= EXPECTED["max_iterations"])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one sandbox — failing repo, repair loop inside…")
    machine = gx.runtime.create(template="browser-small")
    try:
        print("running the repair loop…")
        repair, baseline_red = run_repair(machine)
        correct = is_correct(repair, baseline_red)
        wall = time.time() - started
        print()
        print("\n".join([
            "autonomous ci repair — red in, green out, minimal fix",
            f"baseline: {'suite red as shipped — the failure is real' if baseline_red else 'SUITE GREEN ALREADY — fixture broken'}",
            f"diagnosis: {repair.get('diagnosis')} · fix applied: {repair.get('fix_applied')} · iterations: {repair.get('iterations')}",
            f"after repair: {str(repair.get('test_count')) + ' tests green' if repair.get('final_green') else 'STILL RED'}",
            f"correctness: {'VERIFIED — one minimal fix, full suite green' if correct else 'FAILED'}",
            f"wall-clock: {wall:.1f}s",
        ]))
        sys.exit(0 if correct else 1)
    finally:
        try:
            machine.kill()
        except Exception:
            pass


if __name__ == "__main__":
    main()
