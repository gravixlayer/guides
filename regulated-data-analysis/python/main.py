"""Regulated data analysis — Python port.

Per-client isolation, exact reconciliation — each client analyzed in its own
machine, distinct totals prove no cross-contamination.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

CLIENTS = [
    {
        "id": "client-a",
        "ledger": """date,description,amount,balance
2026-11-01,opening,1000.00,1000.00
2026-11-03,wire-in,2500.00,3500.00
2026-11-05,vendor-payment,-800.00,2700.00
2026-11-12,wire-in,1200.00,3900.00
2026-11-20,payroll,-2100.00,1800.00
""",
        "expected": {"rows": 5, "total_in": "4700.00", "total_out": "2900.00", "closing_balance": "1800.00", "reconciles": True},
    },
    {
        "id": "client-b",
        "ledger": """date,description,amount,balance
2026-11-01,opening,500.00,500.00
2026-11-02,deposit,750.00,1250.00
2026-11-09,rent,-400.00,850.00
2026-11-15,deposit,900.00,1750.00
2026-11-28,utilities,-150.00,1600.00
""",
        "expected": {"rows": 5, "total_in": "2150.00", "total_out": "550.00", "closing_balance": "1600.00", "reconciles": True},
    },
]


def load_analysis():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "analysis.py")) as fh:
        return fh.read()


def stdout_of(r):
    return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""


def stderr_of(r):
    return (r.stderr if hasattr(r, "stderr") else r.get("stderr", "")) or ""


def success_of(r):
    return r.success if hasattr(r, "success") else r.get("success", False)


def analyze_client(machine, client):
    """One client's analysis in that client's own machine — the only copy of
    the ledger that exists in the world of this run lives here."""
    machine.file.write("/workspace/analysis.py", load_analysis())
    machine.file.write("/workspace/ledger.csv", client["ledger"])
    run = machine.run_cmd("python3", args=["/workspace/analysis.py", "/workspace/ledger.csv"], timeout=20)
    if not success_of(run):
        raise RuntimeError(f"analysis failed for {client['id']}: {stderr_of(run)[:150]}")
    return json.loads(stdout_of(run).strip())


def verdict(results):
    return all(
        results.get(c["id"])
        and results[c["id"]]["rows"] == c["expected"]["rows"]
        and results[c["id"]]["total_in"] == c["expected"]["total_in"]
        and results[c["id"]]["total_out"] == c["expected"]["total_out"]
        and results[c["id"]]["closing_balance"] == c["expected"]["closing_balance"]
        and results[c["id"]]["reconciles"] == c["expected"]["reconciles"]
        for c in CLIENTS
    )


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("two isolated machines — one per client, concurrent…")
    machines = []

    def create():
        machines.append(gx.runtime.create(template="browser-small"))

    creators = [threading.Thread(target=create) for _ in CLIENTS]
    for t in creators:
        t.start()
    for t in creators:
        t.join()
    if len(machines) != len(CLIENTS):
        raise RuntimeError("machine creation incomplete")

    results = {}
    lock = threading.Lock()
    errors = []

    def work(machine, client):
        try:
            r = analyze_client(machine, client)
            with lock:
                results[client["id"]] = r
        except Exception as exc:
            errors.append(exc)

    try:
        threads = [threading.Thread(target=work, args=(machines[i], CLIENTS[i])) for i in range(len(CLIENTS))]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        if errors:
            raise errors[0]

        correct = verdict(results)
        wall = time.time() - started
        print()
        lines = ["regulated data analysis — per-client isolation, exact reconciliation"]
        for c in CLIENTS:
            r = results[c["id"]]
            lines.append(f"  {c['id']}: in ${r['total_in']} · out ${r['total_out']} · closing ${r['closing_balance']} · reconciles {r['reconciles']}")
        lines.append("isolation: each client analyzed in its own machine — distinct totals prove no cross-contamination")
        lines.append(f"correctness vs fixture truth: {'EXACT MATCH — both clients' if correct else 'MISMATCH'}")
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
