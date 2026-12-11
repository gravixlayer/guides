"""Coding agents as a service — Python port.

Concurrent tasks, isolated sandboxes, verified artifacts — implement,
self-test, ship.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

TASKS = [
    {"id": "fizzbuzz", "artifact": "fizzbuzz.py", "lines": 5},
    {"id": "stats", "artifact": "stats.py", "lines": 4},
    {"id": "slugify", "artifact": "slugify.py", "lines": 3},
]


def load_worker():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "worker.py")) as fh:
        return fh.read()


def stdout_of(r):
    return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""


def stderr_of(r):
    return (r.stderr if hasattr(r, "stderr") else r.get("stderr", "")) or ""


def success_of(r):
    return r.success if hasattr(r, "success") else r.get("success", False)


def run_coding_task(machine, task):
    """one coding-agent task in its own sandbox — implement, self-test, ship"""
    machine.file.write("/workspace/worker.py", load_worker())
    run = machine.run_cmd("python3", args=["/workspace/worker.py", task["id"]], timeout=30)
    if not success_of(run):
        raise RuntimeError(f"task {task['id']} failed: {stderr_of(run)[:150]}")
    return json.loads(stdout_of(run).strip())


def verdict(results):
    return all(
        results.get(t["id"])
        and results[t["id"]]["artifact"] == t["artifact"]
        and results[t["id"]]["lines"] == t["lines"]
        and results[t["id"]]["self_test"] is True
        for t in TASKS
    )


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print(f"{len(TASKS)} concurrent coding-agent tasks — one sandbox each…")
    machines = []

    def create():
        machines.append(gx.runtime.create(template="browser-small"))

    creators = [threading.Thread(target=create) for _ in TASKS]
    for t in creators:
        t.start()
    for t in creators:
        t.join()
    if len(machines) != len(TASKS):
        raise RuntimeError("machine creation incomplete")

    results = {}
    lock = threading.Lock()
    errors = []

    def work(machine, task):
        try:
            r = run_coding_task(machine, task)
            with lock:
                results[task["id"]] = r
        except Exception as exc:
            errors.append(exc)

    try:
        threads = [threading.Thread(target=work, args=(machines[i], TASKS[i])) for i in range(len(TASKS))]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        if errors:
            raise errors[0]

        correct = verdict(results)
        wall = time.time() - started
        print()
        lines = [
            "coding agents as a service — concurrent tasks, isolated sandboxes, verified artifacts",
            f"concurrent tasks: {len(results)} — each in its own sandbox",
        ]
        for t in TASKS:
            r = results[t["id"]]
            lines.append(f"  {t['id']}: {r['artifact']} ({r['lines']} lines) · self-test {'passed' if r['self_test'] else 'FAILED'}")
        lines.append(f"correctness: {'EXACT — every artifact correct, every self-test passed' if correct else 'MISMATCH'}")
        lines.append(f"wall-clock: {wall:.1f}s")
        print("\n".join(lines))
        sys.exit(0 if correct else 1)
    finally:
        for m in machines:
            try:
                m.kill()
            except Exception:
                pass


if __name__ == "__main__":
    main()
