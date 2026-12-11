"""Healthcare EHR operations — Python port.

Medication orders into the legacy chart through the screen — the
allergy-contraindication gate is real and exact.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PATIENT = {
    "mrn": "MRN-4482017",
    "name": "E. Vasquez",
    "allergies": [
        "penicillin",
        "sulfa"
    ]
}

ORDERS = [
    {
        "medication": "lisinopril",
        "dose_mg": "10",
        "frequency": "daily",
        "prescriber": "Dr. A. Reyes",
        "expect": "ordered"
    },
    {
        "medication": "amoxicillin",
        "dose_mg": "500",
        "frequency": "tid",
        "prescriber": "Dr. A. Reyes",
        "expect": "refused"
    },
    {
        "medication": "metformin",
        "dose_mg": "850",
        "frequency": "bid",
        "prescriber": "Dr. A. Reyes",
        "expect": "ordered"
    },
    {
        "medication": "sulfamethoxazole",
        "dose_mg": "400",
        "frequency": "bid",
        "prescriber": "Dr. A. Reyes",
        "expect": "refused"
    }
]

FIELDS = ["medication", "dose_mg", "frequency", "prescriber"]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ehr_app.py")) as fh:
        return fh.read()


def entry_actions(anchors, order):
    """the operator's first move for a fresh order is the clear — a refused
    order leaves its fields populated by design"""
    actions = []
    cx, cy = anchors["clear"]
    actions.append({"kind": "click", "x": cx, "y": cy})
    actions.append({"kind": "wait", "ms": 200})
    for field in FIELDS:
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": order[field]}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["sign"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 300})
    return actions


def verify(orders_rows, refusals_rows):
    expected_ordered = sorted(o["medication"] for o in ORDERS if o["expect"] == "ordered")
    expected_refused = sorted(o["medication"] for o in ORDERS if o["expect"] == "refused")
    got_ordered = sorted(r.get("medication", "") for r in orders_rows)
    got_refused = sorted(r.get("medication", "") for r in refusals_rows)
    exact = got_ordered == expected_ordered and got_refused == expected_refused
    detail = (f"EXACT — safe orders in chart ({', '.join(got_ordered)}), contraindicated refused ({', '.join(got_refused)})"
              if exact else
              f"MISMATCH — chart {got_ordered} refusals {got_refused} expected {expected_ordered}/{expected_refused}")
    return exact, detail


def render_report(orders_rows, refusals_rows, wall):
    exact, detail = verify(orders_rows, refusals_rows)
    return "\n".join([
        "healthcare EHR operations — the clinical safety gate is real",
        f"correctness: {detail}",
        f"wall-clock: {wall:.1f}s",
    ]), exact


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — MedChart EHR 9…")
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

        sh("mkdir -p /tmp/ehr && rm -f /tmp/ehr/orders.jsonl /tmp/ehr/refusals.jsonl")
        gx.runtime.file.write(runtime_id, "/tmp/ehr/patient.json", json.dumps(PATIENT))
        gx.runtime.file.write(runtime_id, "/tmp/ehr/app.py", load_app())
        sh("cd /tmp/ehr && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/ehr/anchors.json")).strip())

        print(f"entering {len(ORDERS)} medication orders — the safety gate is live…")
        for order in ORDERS:
            desktop.act(runtime_id, entry_actions(anchors, order), settle_ms=400, timeout_ms=20000)
            print(f"  signed: {order['medication']}")
        time.sleep(1)

        orders_raw = stdout_of(sh("cat /tmp/ehr/orders.jsonl 2>/dev/null")).strip()
        refusals_raw = stdout_of(sh("cat /tmp/ehr/refusals.jsonl 2>/dev/null")).strip()
        orders_rows = [json.loads(l) for l in orders_raw.split("\n") if l.strip()] if orders_raw else []
        refusals_rows = [json.loads(l) for l in refusals_raw.split("\n") if l.strip()] if refusals_raw else []

        wall = time.time() - started
        report, exact = render_report(orders_rows, refusals_rows, wall)
        print()
        print(report)
        sys.exit(0 if exact else 1)
    finally:
        try:
            gx.runtime.kill(runtime_id)
        except Exception:
            pass


if __name__ == "__main__":
    main()
