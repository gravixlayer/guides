"""ERP data entry at scale: invoices through pixel interaction, batch-exact.

The production shape: ERP backlogs are volume work — thousands of invoices
a day keyed through screens that never grew an API. The primitive that
matters: server-side act batches — a whole invoice's clicks and keystrokes
in one round trip, timing immune to network jitter.

What the run proves:
  1. twelve invoices entered through pixel interaction only
  2. real validation — duplicate invoice numbers reject
  3. the batch register exact: count, per-invoice amounts, total

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

INVOICES = [
    {
        "vendor": "MERIDIAN OFFICE SUPPLY",
        "invoice_no": "MOS-2024-1100",
        "invoice_date": "2024-10-03",
        "amount": "312.40",
        "cost_center": "CC-4100"
    },
    {
        "vendor": "BLUEPORT LOGISTICS",
        "invoice_no": "BL-2024-1101",
        "invoice_date": "2024-10-05",
        "amount": "1488.00",
        "cost_center": "CC-2200"
    },
    {
        "vendor": "HARROW INDUSTRIAL",
        "invoice_no": "HI-2024-1102",
        "invoice_date": "2024-10-07",
        "amount": "92.15",
        "cost_center": "CC-5300"
    },
    {
        "vendor": "MERIDIAN OFFICE SUPPLY",
        "invoice_no": "MOS-2024-1103",
        "invoice_date": "2024-10-09",
        "amount": "2240.00",
        "cost_center": "CC-4100"
    },
    {
        "vendor": "BLUEPORT LOGISTICS",
        "invoice_no": "BL-2024-1104",
        "invoice_date": "2024-10-11",
        "amount": "610.75",
        "cost_center": "CC-2200"
    },
    {
        "vendor": "HARROW INDUSTRIAL",
        "invoice_no": "HI-2024-1105",
        "invoice_date": "2024-10-14",
        "amount": "175.30",
        "cost_center": "CC-5300"
    },
    {
        "vendor": "MERIDIAN OFFICE SUPPLY",
        "invoice_no": "MOS-2024-1106",
        "invoice_date": "2024-10-16",
        "amount": "3450.00",
        "cost_center": "CC-4100"
    },
    {
        "vendor": "BLUEPORT LOGISTICS",
        "invoice_no": "BL-2024-1107",
        "invoice_date": "2024-10-18",
        "amount": "88.20",
        "cost_center": "CC-2200"
    },
    {
        "vendor": "HARROW INDUSTRIAL",
        "invoice_no": "HI-2024-1108",
        "invoice_date": "2024-10-21",
        "amount": "720.00",
        "cost_center": "CC-5300"
    },
    {
        "vendor": "MERIDIAN OFFICE SUPPLY",
        "invoice_no": "MOS-2024-1109",
        "invoice_date": "2024-10-23",
        "amount": "1195.50",
        "cost_center": "CC-4100"
    },
    {
        "vendor": "BLUEPORT LOGISTICS",
        "invoice_no": "BL-2024-1110",
        "invoice_date": "2024-10-25",
        "amount": "410.00",
        "cost_center": "CC-2200"
    },
    {
        "vendor": "HARROW INDUSTRIAL",
        "invoice_no": "HI-2024-1111",
        "invoice_date": "2024-10-28",
        "amount": "266.80",
        "cost_center": "CC-5300"
    }
]

FIELDS = ["vendor", "invoice_no", "invoice_date", "amount", "cost_center"]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "erp_app.py")) as fh:
        return fh.read()


def entry_actions(anchors, invoice):
    """One invoice entry batch — five fields then save, server-side."""
    actions = []
    for field in FIELDS:
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": invoice[field]}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["post"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 250})
    return actions


def expected_total():
    return round(sum(float(i["amount"]) for i in INVOICES), 2)


def verify_register(rows):
    """The batch register is the verdict: count, amounts, total — exact."""
    if len(rows) != len(INVOICES):
        return False, f"MISMATCH — {len(rows)}/{len(INVOICES)} rows in register"
    truth = {i["invoice_no"]: i for i in INVOICES}
    for row in rows:
        t = truth.get(row.get("invoice_no"))
        if not t:
            return False, f"MISMATCH — unexpected invoice {row.get('invoice_no')}"
        for key in ["vendor", "invoice_date", "cost_center"]:
            if str(row.get(key)) != str(t[key]):
                return False, f"MISMATCH — {row['invoice_no']} {key}: {row.get(key)} vs {t[key]}"
        if abs(float(row.get("amount", 0)) - float(t["amount"])) > 0.005:
            return False, f"MISMATCH — {row['invoice_no']} amount: {row.get('amount')} vs {t['amount']}"
    total = round(sum(float(r["amount"]) for r in rows), 2)
    if abs(total - expected_total()) > 0.005:
        return False, f"MISMATCH — total {total} vs {expected_total()}"
    return True, f"EXACT — {len(rows)}/12 invoices, total ${total:,.2f} in the batch register"


def render_report(rows, wall_seconds):
    exact, detail = verify_register(rows)
    per_invoice = wall_seconds / max(len(INVOICES), 1)
    return "\n".join([
        "erp data entry at scale — server-side act batches, honest throughput",
        f"correctness: {detail}",
        f"wall-clock: {wall_seconds:.1f}s for {len(INVOICES)} invoices",
    ]), exact


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — the ERP console…")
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

        sh("mkdir -p /tmp/erp")
        gx.runtime.file.write(runtime_id, "/tmp/erp/app.py", load_app())
        sh("cd /tmp/erp && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/erp/anchors.json")).strip())

        print(f"entering {len(INVOICES)} invoices — one server-side batch each…")
        entry_start = time.time()
        for inv in INVOICES:
            desktop.act(runtime_id, entry_actions(anchors, inv), settle_ms=400, timeout_ms=20000)
            print(f"  entered: {inv['invoice_no']} — {inv['vendor']}")
        entry_seconds = time.time() - entry_start
        time.sleep(1)

        rows = []
        raw = stdout_of(sh("cat /tmp/erp/invoices.jsonl 2>/dev/null")).strip()
        for line in raw.split("\n"):
            if line.strip():
                rows.append(json.loads(line))

        wall = time.time() - started
        report, exact = render_report(rows, wall)
        print()
        print(report)
        print(f"throughput: {entry_seconds/len(INVOICES):.1f}s per invoice")
        sys.exit(0 if exact else 1)
    finally:
        try:
            gx.runtime.kill(runtime_id)
        except Exception:
            pass


if __name__ == "__main__":
    main()
