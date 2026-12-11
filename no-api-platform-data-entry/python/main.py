"""No-API platform data entry — Python port.

Claims entered into a system that offers nothing but a screen — pixel
interaction only, backend-exact verification.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

CLAIMS = [
    {
        "id": "CLM-1001",
        "provider": "MERIDIAN HEALTH",
        "amount": "1240.50"
    },
    {
        "id": "CLM-1002",
        "provider": "BLUEPORT CLINIC",
        "amount": "318.75"
    },
    {
        "id": "CLM-1003",
        "provider": "HARROW MEDICAL",
        "amount": "2915.00"
    }
]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "legacy_app.py")) as fh:
        return fh.read()


def entry_actions(anchors, claim):
    """one claim per server-side batch — three fields then submit"""
    actions = []
    for key, value in [("claim_id", claim["id"]), ("provider", claim["provider"]), ("amount", claim["amount"])]:
        x, y = anchors[key]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": value}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["submit"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 300})
    return actions


def verify(rows):
    exact = len(rows) == len(CLAIMS) and all(
        i < len(rows) and rows[i].get("Claim ID") == c["id"] and rows[i].get("Provider") == c["provider"] and rows[i].get("Amount") == c["amount"]
        for i, c in enumerate(CLAIMS)
    )
    detail = ("EXACT — every record pixel-entered and backend-verified" if exact
              else f"MISMATCH — {len(rows)}/{len(CLAIMS)} records in the application database")
    return exact, detail


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — the no-API platform…")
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

        sh("mkdir -p /tmp/legacydb && rm -f /tmp/legacydb/records.jsonl")
        gx.runtime.file.write(runtime_id, "/tmp/legacydb/app.py", load_app())
        sh("cd /tmp/legacydb && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/legacydb/anchors.json")).strip())

        print(f"entering {len(CLAIMS)} claims — pixel interaction only…")
        for claim in CLAIMS:
            desktop.act(runtime_id, entry_actions(anchors, claim), settle_ms=400, timeout_ms=20000)
            print(f"  entered: {claim['id']} — {claim['provider']}")
        time.sleep(1)

        raw = stdout_of(sh("cat /tmp/legacydb/records.jsonl 2>/dev/null")).strip()
        rows = [json.loads(l) for l in raw.split("\n") if l.strip()] if raw else []

        wall = time.time() - started
        exact, detail = verify(rows)
        print()
        print("no-api platform data entry — pixel interaction, backend truth")
        print(f"correctness: {detail}")
        print(f"wall-clock: {wall:.1f}s")
        sys.exit(0 if exact else 1)
    finally:
        try:
            gx.runtime.kill(runtime_id)
        except Exception:
            pass


if __name__ == "__main__":
    main()
