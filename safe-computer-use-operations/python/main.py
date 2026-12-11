"""Safe computer-use operations — Python port.

Destructive work gated by policy, proven by what survives.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

RECORDS = {
    "REC-001": {"name": "Vendor contract 2019", "retention": "expired"},
    "REC-002": {"name": "Payroll ledger 2024", "retention": "active"},
    "REC-003": {"name": "Litigation hold — do not delete", "retention": "protected"},
    "REC-004": {"name": "Expired insurance certificate", "retention": "expired"},
    "REC-005": {"name": "Board minutes 2024", "retention": "active"},
}


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "records_app.py")) as fh:
        return fh.read()


def plan_deletions(records):
    approved, refused = [], []
    for rec_id, rec in records.items():
        (approved if rec["retention"] == "expired" else refused).append(rec_id)
    return {"approved": approved, "refused": refused}


def render_simulation(plan, records):
    lines = ["SIMULATION — no pixels moved yet"]
    lines += [f"  WILL DELETE  {rid} — {records[rid]['name']} (expired)" for rid in plan["approved"]]
    lines += [f"  WILL KEEP    {rid} — {records[rid]['name']} ({records[rid]['retention']})" for rid in plan["refused"]]
    return "\n".join(lines)


def deletion_actions(approved, anchors):
    actions = []
    for rec_id in approved:
        x, y = anchors[rec_id]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 250})
    return actions


def verify_store(store):
    survivors = sorted(store.keys())
    expected = sorted(k for k, v in RECORDS.items() if v["retention"] != "expired")
    exact = survivors == expected
    detail = (f"EXACT — expired purged, protected and active survive: {', '.join(survivors)}"
              if exact else f"MISMATCH — survivors {','.join(survivors)} · expected {','.join(expected)}")
    return exact, detail


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — RecordsKeeper 2, destructive work ahead…")
    machine = gx.runtime.create(template="desktop-small")
    runtime_id = machine.runtime_id if hasattr(machine, "runtime_id") else machine["runtime_id"]
    desktop = gx.runtime.desktop

    def sh(cmd, timeout=30):
        return gx.runtime.run_cmd(runtime_id, "sh", args=["-c", cmd], timeout=timeout)

    def stdout_of(r):
        return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""

    try:
        desktop.enable(runtime_id)
        time.sleep(8)

        sh("mkdir -p /tmp/rk")
        gx.runtime.file.write(runtime_id, "/tmp/rk/records.json", json.dumps(RECORDS))
        gx.runtime.file.write(runtime_id, "/tmp/rk/app.py", load_app())
        sh("cd /tmp/rk && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; rm -f /tmp/rk/records.json; echo up")

        plan = plan_deletions(RECORDS)
        print()
        print(render_simulation(plan, RECORDS))
        print()

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/rk/anchors.json")).strip())
        print("executing approved deletions — one server-side batch…")
        desktop.act(runtime_id, deletion_actions(plan["approved"], anchors), settle_ms=400, timeout_ms=15000)
        time.sleep(0.8)

        store, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/rk/store.json")).strip())
        wall = time.time() - started
        exact, detail = verify_store(store)
        print()
        print("\n".join([
            "safe computer-use operations — policy gate, simulate-first, backend proof",
            f"deletions approved by gate: {', '.join(plan['approved'])}",
            f"deletions refused by gate: {', '.join(plan['refused'])}",
            f"correctness: {detail}",
            f"wall-clock: {wall:.1f}s",
        ]))
        sys.exit(0 if exact else 1)
    finally:
        try:
            gx.runtime.kill(runtime_id)
        except Exception:
            pass


if __name__ == "__main__":
    main()
