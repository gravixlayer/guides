"""Cross-application office workflows — Python port.

Hours out of the tracker through a pixel-invoked export, invoices into the
writer through pixel entry — amounts exact.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

HOURS = [
    {"consultant": "A. Whitfield", "client": "Meridian Bank", "hours": "12.5", "rate": "180"},
    {"consultant": "J. Okafor", "client": "Meridian Bank", "hours": "8", "rate": "150"},
    {"consultant": "A. Whitfield", "client": "Cypress Health", "hours": "6.25", "rate": "180"},
]


def load_app(name):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name)) as fh:
        return fh.read()


def export_button_actions(anchor):
    return [
        {"kind": "click", "x": anchor[0], "y": anchor[1]},
        {"kind": "wait", "ms": 400},
    ]


def invoice_entry_actions(anchors, row):
    actions = []
    for field in ["client", "consultant", "hours", "rate"]:
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": row[field]}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["save"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 250})
    return actions


def expected_amounts():
    return [round(float(r["hours"]) * float(r["rate"]), 2) for r in HOURS]


def expected_total():
    return round(sum(expected_amounts()), 2)


def verify_invoices(invoices):
    amounts = [i["amount"] for i in invoices]
    expected = expected_amounts()
    exact = amounts == expected
    detail = (f"EXACT — {len(invoices)} invoices, amounts {' + '.join(str(a) for a in amounts)} = ${expected_total():.2f}"
              if exact else f"MISMATCH — amounts {amounts} · expected {expected}")
    return exact, detail


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — the tracker and the invoice writer…")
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

        sh("mkdir -p /tmp/of && rm -f /tmp/of/hours_export.csv /tmp/of/invoices.jsonl")
        gx.runtime.file.write(runtime_id, "/tmp/of/hours.json", json.dumps(HOURS))
        gx.runtime.file.write(runtime_id, "/tmp/of/tracker.py", load_app("tracker_app.py"))
        gx.runtime.file.write(runtime_id, "/tmp/of/invoicer.py", load_app("invoicer_app.py"))
        sh("cd /tmp/of && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 tracker.py > t.log 2>&1 & "
           "cd /tmp/of && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 invoicer.py > i.log 2>&1 & sleep 4; "
           "rm -f /tmp/of/hours.json; echo up")

        before = stdout_of(sh("ls /tmp/of/hours_export.csv 2>&1"))
        if "No such file" not in before:
            raise RuntimeError("export existed before invocation — proof shape broken")

        print("invoking the tracker export — pixels only…")
        tracker_anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/of/anchors_tracker.json")).strip())
        desktop.act(runtime_id, export_button_actions(tracker_anchors["export_button"]), settle_ms=400, timeout_ms=10000)
        time.sleep(0.8)

        csv = stdout_of(sh("cat /tmp/of/hours_export.csv 2>/dev/null")).strip()
        if not csv:
            raise RuntimeError("the pixel click did not produce the export")
        rows = []
        for line in csv.split("\n")[1:]:
            if line.strip():
                consultant, client, hours, rate = line.split(",")
                rows.append({"consultant": consultant, "client": client, "hours": hours, "rate": rate})
        print(f"  exported {len(rows)} rows — entering invoices…")

        invoicer_anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/of/anchors_invoicer.json")).strip())
        for row in rows:
            desktop.act(runtime_id, invoice_entry_actions(invoicer_anchors, row), settle_ms=400, timeout_ms=20000)
            print(f"  entered: {row['consultant']} · {row['client']} · {row['hours']}h")
        time.sleep(1)

        log = stdout_of(sh("cat /tmp/of/invoices.jsonl 2>/dev/null")).strip()
        invoices = [json.loads(l) for l in log.split("\n") if l.strip()] if log else []

        wall = time.time() - started
        exact, detail = verify_invoices(invoices)
        print()
        print("\n".join([
            "cross-application office workflows — hours out of the tracker, invoices in the writer",
            f"grand total: ${expected_total():.2f} across {len(invoices)} invoices",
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
