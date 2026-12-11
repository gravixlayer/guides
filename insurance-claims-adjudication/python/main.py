"""Insurance claims adjudication — Python port.

Examiner-side platform work — deductible then cap, boundaries exact.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

DATA = [
    {
        "claim_id": "CLM-90011",
        "policy_no": "POL-3301",
        "loss_amount": "18500",
        "deductible": "1000",
        "coverage_limit": "100000"
    },
    {
        "claim_id": "CLM-90012",
        "policy_no": "POL-3302",
        "loss_amount": "950",
        "deductible": "1000",
        "coverage_limit": "50000"
    },
    {
        "claim_id": "CLM-90013",
        "policy_no": "POL-3303",
        "loss_amount": "260000",
        "deductible": "5000",
        "coverage_limit": "200000"
    },
    {
        "claim_id": "CLM-90014",
        "policy_no": "POL-3304",
        "loss_amount": "1000",
        "deductible": "1000",
        "coverage_limit": "100000"
    }
]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "adj_app.py")) as fh:
        return fh.read()


FIELDS = ["claim_id", "policy_no", "loss_amount", "deductible", "coverage_limit"]


def adjudicate_of(c):
    loss, deductible, limit = float(c["loss_amount"]), float(c["deductible"]), float(c["coverage_limit"])
    if loss <= deductible:
        return {"payment": 0.0, "outcome": "denied"}
    net = loss - deductible
    if net > limit:
        return {"payment": round(limit, 2), "outcome": "partial"}
    return {"payment": round(net, 2), "outcome": "approved"}


def entry_actions(anchors, c):
    actions = []
    for field in FIELDS:
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": c[field]}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["adjudicate"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 300})
    return actions


def verify(rows):
    if len(rows) != len(DATA):
        return False, f"MISMATCH — {len(rows)}/{len(DATA)} decisions"
    for i, c in enumerate(DATA):
        e = adjudicate_of(c)
        r = rows[i]
        if r.get("outcome") != e["outcome"]:
            return False, f"MISMATCH — {c['claim_id']} outcome {r.get('outcome')} vs {e['outcome']}"
        if abs(float(r.get("payment", 0)) - e["payment"]) > 0.005:
            return False, f"MISMATCH — {c['claim_id']} payment {r.get('payment')} vs {e['payment']}"
    return True, "EXACT — 4/4 claims: outcomes and payments match the independent adjudication, boundaries included"


def render_report(rows, wall):
    lines = [f"  {r['claim_id']}: {r['outcome']} — payment ${float(r['payment']):.2f}" for r in rows]
    return "\n".join(["insurance claims adjudication — examiner-side platform work, exact"] + lines + [f"correctness: {verify(rows)[1]}", f"wall-clock: {wall:.1f}s"])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — ClaimDesk Examiner 5…")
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

        sh("mkdir -p /tmp/adj")
        gx.runtime.file.write(runtime_id, "/tmp/adj/app.py", load_app())
        sh("cd /tmp/adj && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/adj/anchors.json")).strip())

        print(f"executing — server-side act batches…")
        for item in DATA:
            desktop.act(runtime_id, entry_actions(anchors, item), settle_ms=400, timeout_ms=20000)
            print(f"  done: {item['claim_id']}")
        time.sleep(1)

        raw = stdout_of(sh("cat /tmp/adj/decisions.jsonl 2>/dev/null")).strip()
        rows = []
        if raw:
            for l in raw.split("\n"):
                if l.strip():
                    try:
                        rows.append(json.loads(l))
                    except json.JSONDecodeError as je:
                        print(f"DEBUG line repr: {l!r}")
                        raise

        wall = time.time() - started
        exact, detail = verify(rows)
        print()
        print(render_report(rows, wall))
        sys.exit(0 if exact else 1)
    finally:
        try:
            gx.runtime.kill(runtime_id)
        except Exception:
            pass


if __name__ == "__main__":
    main()
