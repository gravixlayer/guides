"""Prior authorization processing — Python port.

Clinical facts out of the EHR through a pixel-invoked export, into the payer
console through validated entry — the deterministic auth number matches.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import hashlib
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

CLINICAL = {
    "patient_id": "PT-448201",
    "diagnosis_code": "M17.9",
    "procedure_code": "27447",
    "ordering_provider": "Dr. A. Reyes",
}
NPI = "1043728195"


def load_app(name):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name)) as fh:
        return fh.read()


def export_button_actions(anchor):
    return [
        {"kind": "click", "x": anchor[0], "y": anchor[1]},
        {"kind": "wait", "ms": 400},
    ]


def payer_entry_actions(anchors, facts):
    actions = []
    for field in ["patient_id", "diagnosis_code", "procedure_code", "ordering_provider", "npi"]:
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": facts[field]}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["submit"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    return actions


def expected_auth():
    joined = "|".join([CLINICAL["patient_id"], CLINICAL["diagnosis_code"], CLINICAL["procedure_code"],
                       CLINICAL["ordering_provider"], NPI])
    return "AUTH-" + hashlib.sha256(joined.encode()).hexdigest()[:8].upper()


def verify_auth(result):
    exact = result["logged"] == result["expected"] and bool(result["logged"])
    detail = (f"EXACT — payer-issued {result['logged']} matches the independently computed authorization"
              if exact else f"MISMATCH — logged {result['logged'] or 'nothing'} · expected {result['expected']}")
    return exact, detail


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — the EHR and the payer console…")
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

        sh("mkdir -p /tmp/pa && rm -f /tmp/pa/referral.json /tmp/pa/authlog.jsonl")
        gx.runtime.file.write(runtime_id, "/tmp/pa/clinical.json", json.dumps(CLINICAL))
        gx.runtime.file.write(runtime_id, "/tmp/pa/ehr.py", load_app("ehr_app.py"))
        gx.runtime.file.write(runtime_id, "/tmp/pa/payer.py", load_app("payer_app.py"))
        sh("cd /tmp/pa && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 ehr.py > ehr.log 2>&1 & "
           "cd /tmp/pa && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 payer.py > payer.log 2>&1 & sleep 4; "
           "rm -f /tmp/pa/clinical.json; echo up")

        before = stdout_of(sh("ls /tmp/pa/referral.json 2>&1"))
        if "No such file" not in before:
            raise RuntimeError("referral export existed before invocation — proof shape broken")

        print("invoking the EHR referral export — pixel navigation…")
        ehr_anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/pa/anchors_ehr.json")).strip())
        desktop.act(runtime_id, export_button_actions(ehr_anchors["export_button"]), settle_ms=400, timeout_ms=10000)
        time.sleep(0.8)

        referral = stdout_of(sh("cat /tmp/pa/referral.json 2>/dev/null")).strip()
        if not referral:
            raise RuntimeError("menu navigation did not produce the referral export")
        facts = {**json.loads(referral), "npi": NPI}
        print(f"  exported: {facts['patient_id']} · {facts['diagnosis_code']} · {facts['procedure_code']}")

        print("entering the payer console — one server-side batch, validation is real…")
        payer_anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/pa/anchors_payer.json")).strip())
        desktop.act(runtime_id, payer_entry_actions(payer_anchors, facts), settle_ms=500, timeout_ms=20000)
        time.sleep(1.2)

        log = stdout_of(sh("cat /tmp/pa/authlog.jsonl 2>/dev/null")).strip()
        logged = json.loads(log.split("\n")[0])["auth"] if log else ""
        result = {"logged": logged, "expected": expected_auth()}

        wall = time.time() - started
        exact, detail = verify_auth(result)
        print()
        print("\n".join([
            "prior authorization processing — referral out of the EHR, auth out of the payer",
            f"payer-issued auth: {result['logged'] or 'none'}",
            f"independently computed: {result['expected']}",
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
