"""Financial close reconciliation — Python port.

Ledger entries through pixels — the close balances exactly.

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
        "account": "6200 - Depreciation expense",
        "memo": "oct depreciation",
        "debit": "4200.00",
        "credit": ""
    },
    {
        "account": "1520 - Accumulated depreciation",
        "memo": "oct depreciation",
        "debit": "",
        "credit": "4200.00"
    },
    {
        "account": "6300 - Payroll accrual",
        "memo": "month-end accrual",
        "debit": "11850.00",
        "credit": ""
    },
    {
        "account": "2110 - Accrued payroll",
        "memo": "month-end accrual",
        "debit": "",
        "credit": "11850.00"
    },
    {
        "account": "1250 - Prepaid insurance",
        "memo": "oct amortization",
        "debit": "",
        "credit": "775.00"
    },
    {
        "account": "6150 - Insurance expense",
        "memo": "oct amortization",
        "debit": "775.00",
        "credit": ""
    }
]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ledger_app.py")) as fh:
        return fh.read()


FIELDS = ["account", "memo", "debit", "credit"]


def entry_actions(anchors, line):
    """double-entry discipline: debit or credit per line, never both — empty
    fields are skipped entirely, exactly like the disciplined operator"""
    actions = []
    for field in FIELDS:
        value = line.get(field, "")
        if not value:
            continue
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": value}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["post"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 300})
    return actions


def verify(rows):
    if len(rows) != len(DATA):
        return False, f"MISMATCH — {len(rows)}/{len(DATA)} journal lines"
    for i, line in enumerate(DATA):
        r = rows[i]
        if r.get("account") != line["account"]:
            return False, f"MISMATCH — line {i} account {r.get('account')} vs {line['account']}"
    debits = round(sum(float(r.get("debit") or 0) for r in rows), 2)
    credits = round(sum(float(r.get("credit") or 0) for r in rows), 2)
    exp_d = round(sum(float(l["debit"]) for l in DATA if l.get("debit")), 2)
    exp_c = round(sum(float(l["credit"]) for l in DATA if l.get("credit")), 2)
    if abs(debits - exp_d) > 0.005 or abs(credits - exp_c) > 0.005:
        return False, f"MISMATCH — debits {debits}/{exp_d} credits {credits}/{exp_c}"
    if abs(debits - credits) > 0.005:
        return False, f"MISMATCH — journal does not balance: {debits} vs {credits}"
    return True, f"EXACT — {len(rows)} lines, debits {debits} = credits {credits}, the close balances"


def render_report(rows, wall):
    return "\n".join([
        "financial close reconciliation — the close balances, exact to the cent",
        f"correctness: {verify(rows)[1]}",
        f"wall-clock: {wall:.1f}s",
    ])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine…")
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

        sh("mkdir -p /tmp/close && rm -f /tmp/close/journal.jsonl")
        gx.runtime.file.write(runtime_id, "/tmp/close/app.py", load_app())
        sh("cd /tmp/close && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/close/anchors.json")).strip())

        print(f"executing — server-side act batches…")
        for item in DATA:
            desktop.act(runtime_id, entry_actions(anchors, item), settle_ms=400, timeout_ms=20000)
            print(f"  done: {item.get('memo', item.get('account', '?'))}")
        time.sleep(1)

        raw = stdout_of(sh("cat /tmp/close/journal.jsonl 2>/dev/null")).strip()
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
