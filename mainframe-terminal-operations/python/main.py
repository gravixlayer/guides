"""Mainframe terminal operations — Python port.

Positional keyboard entry exactly like 3270 work, batch totals exact.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

POLICIES = [
    {"policy_no": "PL-77341", "insured": "Harrow Manufacturing", "premium": "12480.00"},
    {"policy_no": "PL-77342", "insured": "Baltic Retail Group", "premium": "8920.50"},
    {"policy_no": "PL-77343", "insured": "Cobalt Health Partners", "premium": "23150.25"},
    {"policy_no": "PL-77344", "insured": "Delta Freight Lines", "premium": "15670.00"},
]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "terminal_app.py")) as fh:
        return fh.read()


def policy_entry_actions(screen_anchor, policy):
    actions = [
        {"kind": "click", "x": screen_anchor[0], "y": screen_anchor[1]},
        {"kind": "wait", "ms": 200},
        {"kind": "type", "key": {"text": "PENT"}},
        {"kind": "press", "key": "Return"},
        {"kind": "wait", "ms": 300},
    ]
    values = [policy["policy_no"], policy["insured"], policy["premium"]]
    for i, v in enumerate(values):
        actions.append({"kind": "type", "key": {"text": v}})
        if i < len(values) - 1:
            actions.append({"kind": "press", "key": "Tab"})
        actions.append({"kind": "wait", "ms": 150})
    actions.append({"kind": "press", "key": "Return"})
    actions.append({"kind": "wait", "ms": 300})
    return actions


def expected_total():
    return round(sum(float(p["premium"]) for p in POLICIES), 2)


def verify_store(store):
    entered = store.get("entered", [])
    ids = sorted(e.get("policy_no", "") for e in entered)
    expected_ids = sorted(p["policy_no"] for p in POLICIES)
    ids_exact = ids == expected_ids
    truth = {p["policy_no"]: p for p in POLICIES}
    mismatch = next((e for e in entered
                     if e.get("policy_no") not in truth
                     or truth[e["policy_no"]]["insured"] != e.get("insured")
                     or truth[e["policy_no"]]["premium"] != e.get("premium")), None)
    exact = ids_exact and not mismatch and len(entered) == len(POLICIES)
    detail = (f"EXACT — {len(entered)}/4 policies committed positionally, batch total ${expected_total():.2f}"
              if exact else f"MISMATCH — {len(entered)} entered" + (f", first bad: {mismatch['policy_no']}" if mismatch else ""))
    return exact, detail


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — the 3270 policy terminal…")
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

        sh("mkdir -p /tmp/mf")
        gx.runtime.file.write(runtime_id, "/tmp/mf/policies.json", json.dumps(POLICIES))
        gx.runtime.file.write(runtime_id, "/tmp/mf/terminal.py", load_app())
        sh("cd /tmp/mf && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 terminal.py > t.log 2>&1 & sleep 4; rm -f /tmp/mf/policies.json; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/mf/anchors.json")).strip())

        print(f"entering {len(POLICIES)} policies — transaction-driven, positional, keyboard-only…")
        for policy in POLICIES:
            desktop.act(runtime_id, policy_entry_actions(anchors["screen"], policy), settle_ms=400, timeout_ms=20000)
            print(f"  committed: {policy['policy_no']} — {policy['insured']}")
        time.sleep(0.8)

        store_raw = stdout_of(sh("cat /tmp/mf/store.json 2>/dev/null")).strip()
        store = json.loads(store_raw) if store_raw else {"entered": []}

        wall = time.time() - started
        exact, detail = verify_store(store)
        print()
        print("\n".join([
            "mainframe terminal operations — the green screen is the only interface",
            "navigation: PENT transaction per policy · Tab field-to-field · Enter commits",
            f"batch: {len(store.get('entered', []))} policies · expected total ${expected_total():.2f}",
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
