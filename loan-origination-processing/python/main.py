"""Loan origination processing — Python port.

Intake into the LOS through the screen — real DTI, the 43% boundary exact.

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
        "application_id": "LN-55201",
        "borrower": "R. Calloway",
        "annual_income": "96000",
        "monthly_debt": "2400",
        "loan_amount": "385000"
    },
    {
        "application_id": "LN-55202",
        "borrower": "S. Delacroix",
        "annual_income": "58000",
        "monthly_debt": "2650",
        "loan_amount": "290000"
    },
    {
        "application_id": "LN-55203",
        "borrower": "M. Ferreira",
        "annual_income": "120000",
        "monthly_debt": "4300",
        "loan_amount": "475000"
    }
]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "los_app.py")) as fh:
        return fh.read()


FIELDS = ["application_id", "borrower", "annual_income", "monthly_debt", "loan_amount"]


def dti_of(a):
    return round(float(a["monthly_debt"]) / (float(a["annual_income"]) / 12.0) * 100, 2)


def decision_of(a):
    return "refer" if dti_of(a) > 43.0 else "eligible"


def entry_actions(anchors, a):
    actions = []
    for field in FIELDS:
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": a[field]}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["submit"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 300})
    return actions


def verify(rows):
    if len(rows) != len(DATA):
        return False, f"MISMATCH — {len(rows)}/{len(DATA)} pipeline records"
    for i, a in enumerate(DATA):
        r = rows[i]
        if abs(float(r.get("dti", 0)) - dti_of(a)) > 0.005:
            return False, f"MISMATCH — {a['application_id']} dti {r.get('dti')} vs {dti_of(a)}"
        if r.get("decision") != decision_of(a):
            return False, f"MISMATCH — {a['application_id']} decision {r.get('decision')} vs {decision_of(a)}"
    return True, "EXACT — 3/3 applications: DTI and threshold decisions match the independent computation"


def render_report(rows, wall):
    lines = [f"  {r['application_id']} — {r['borrower']}: dti {r['dti']}% · {r['decision']}" for r in rows]
    return "\n".join(["loan origination processing — through the screen, the only way in"] + lines + [f"correctness: {verify(rows)[1]}", f"wall-clock: {wall:.1f}s"])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — LoanDesk LOS 7…")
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

        sh("mkdir -p /tmp/los")
        gx.runtime.file.write(runtime_id, "/tmp/los/app.py", load_app())
        sh("cd /tmp/los && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/los/anchors.json")).strip())

        print(f"executing — server-side act batches…")
        for item in DATA:
            desktop.act(runtime_id, entry_actions(anchors, item), settle_ms=400, timeout_ms=20000)
            print(f"  done: {item['application_id']}")
        time.sleep(1)

        raw = stdout_of(sh("cat /tmp/los/pipeline.jsonl 2>/dev/null")).strip()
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
