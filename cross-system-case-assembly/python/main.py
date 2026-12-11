"""Cross-system case assembly — Python port.

Two systems that never integrated; the case file assembled through
pixel-invoked exports.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

CASE_TRUTH = {
    "insured": "Harrow Manufacturing LLC",
    "policy_no": "POL-88412-HM",
    "coverage_limit": "2500000",
    "claim_id": "CLM-2024-0884",
    "loss_amount": "184250.00",
    "loss_date": "2024-09-14",
    "status": "under review",
}


def load_app(name):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name)) as fh:
        return fh.read()


def export_button_actions(anchor):
    return [
        {"kind": "click", "x": anchor[0], "y": anchor[1]},
        {"kind": "wait", "ms": 400},
    ]


def assemble_case_file(facts):
    return "\n".join([
        "CASE FILE — assembled for review",
        f"insured: {facts['insured']}",
        f"policy: {facts['policy_no']} · coverage limit ${facts['coverage_limit']}",
        f"claim: {facts['claim_id']} · loss ${facts['loss_amount']} on {facts['loss_date']}",
        f"status: {facts['status']}",
    ])


def verify_assembly(facts):
    mismatches = [k for k in CASE_TRUTH if facts.get(k) != CASE_TRUTH[k]]
    exact = not mismatches and all(facts.get(k) for k in CASE_TRUTH)
    detail = ("EXACT — every fact exported through pixel-invoked menus and assembled correctly"
              if exact else f"MISMATCH on: {', '.join(mismatches) or 'missing fields'}")
    return exact, detail


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — two systems that never integrated…")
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

        sh("mkdir -p /tmp/case && rm -f /tmp/case/export_a.json /tmp/case/export_b.json")
        gx.runtime.file.write(runtime_id, "/tmp/case/system_a.json", json.dumps({
            "insured": CASE_TRUTH["insured"], "policy_no": CASE_TRUTH["policy_no"],
            "coverage_limit": CASE_TRUTH["coverage_limit"],
        }))
        gx.runtime.file.write(runtime_id, "/tmp/case/system_b.json", json.dumps({
            "claim_id": CASE_TRUTH["claim_id"], "loss_amount": CASE_TRUTH["loss_amount"],
            "loss_date": CASE_TRUTH["loss_date"], "status": CASE_TRUTH["status"],
        }))
        gx.runtime.file.write(runtime_id, "/tmp/case/system_a.py", load_app("system_a.py"))
        gx.runtime.file.write(runtime_id, "/tmp/case/system_b.py", load_app("system_b.py"))
        sh("cd /tmp/case && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 system_a.py > a.log 2>&1 & "
           "cd /tmp/case && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 system_b.py > b.log 2>&1 & sleep 4; "
           "rm -f /tmp/case/system_a.json /tmp/case/system_b.json; echo up")

        before = stdout_of(sh("ls /tmp/case/export_a.json /tmp/case/export_b.json 2>&1"))
        if "No such file" not in before:
            raise RuntimeError("exports existed before invocation — the proof shape is broken")

        anchors_a, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/case/anchors_a.json")).strip())
        anchors_b, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/case/anchors_b.json")).strip())

        print("invoking PolicyAdmin export — pixel navigation…")
        desktop.act(runtime_id, export_button_actions(anchors_a["export_button"]), settle_ms=400, timeout_ms=10000)
        print("invoking ClaimsDesk export — pixel navigation…")
        desktop.act(runtime_id, export_button_actions(anchors_b["export_button"]), settle_ms=400, timeout_ms=10000)
        time.sleep(1)

        export_a = stdout_of(sh("cat /tmp/case/export_a.json 2>/dev/null")).strip()
        export_b = stdout_of(sh("cat /tmp/case/export_b.json 2>/dev/null")).strip()
        if not export_a or not export_b:
            raise RuntimeError(f"menu navigation did not produce exports — a: {bool(export_a)}, b: {bool(export_b)}")

        facts = {**json.loads(export_a), **json.loads(export_b)}
        wall = time.time() - started
        exact, detail = verify_assembly(facts)
        print()
        print("\n".join([
            "cross-system case assembly — pixel-invoked exports, one exact case file",
            "systems: PolicyAdmin v6 (coverage) · ClaimsDesk 3.1 (loss) — never integrated",
            "",
            assemble_case_file(facts),
            "",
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
