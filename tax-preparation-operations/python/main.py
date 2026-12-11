"""Tax preparation operations — Python port.

Client organizers in, computed returns out — through the screen.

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
        "taxpayer_id": "TP-10231",
        "wages": "87400",
        "interest": "312",
        "dividends": "1180",
        "withholding": "14200"
    },
    {
        "taxpayer_id": "TP-10232",
        "wages": "45200",
        "interest": "88",
        "dividends": "0",
        "withholding": "5100"
    },
    {
        "taxpayer_id": "TP-10233",
        "wages": "158900",
        "interest": "2410",
        "dividends": "8750",
        "withholding": "33500"
    }
]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "tax_app.py")) as fh:
        return fh.read()


FIELDS = ["taxpayer_id", "wages", "interest", "dividends", "withholding"]


def bracket_tax(income):
    brackets = [(11925, 0.10), (48475, 0.12), (103350, 0.22), (197300, 0.24), (250525, 0.32), (1e18, 0.35)]
    tax, prev = 0.0, 0.0
    for cap, rate in brackets:
        if income > prev:
            tax += (min(income, cap) - prev) * rate
            prev = cap
        else:
            break
    return round(tax, 2)


def expected_return(c):
    income = round(float(c["wages"]) + float(c["interest"]) + float(c["dividends"]), 2)
    tax = bracket_tax(income)
    return {"income": income, "tax": tax, "balance": round(tax - float(c["withholding"]), 2)}


def entry_actions(anchors, c):
    actions = []
    for field in FIELDS:
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": c[field]}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["compute"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 300})
    return actions


def verify(rows):
    if len(rows) != len(DATA):
        return False, f"MISMATCH — {len(rows)}/{len(DATA)} returns"
    for i, c in enumerate(DATA):
        e = expected_return(c)
        r = rows[i]
        for key in ["income", "tax", "balance"]:
            if abs(float(r.get(key, 0)) - e[key]) > 0.005:
                return False, f"MISMATCH — {c['taxpayer_id']} {key}: {r.get(key)} vs {e[key]}"
    return True, "EXACT — 3/3 returns: income, progressive-bracket tax, balance all match the independent computation"


def render_report(rows, wall):
    lines = [f"  {r['taxpayer_id']}: income ${r['income']:.2f} · tax ${r['tax']:.2f} · {'refund' if r['balance'] < 0 else 'due'} ${abs(r['balance']):.2f}" for r in rows]
    return "\n".join(["tax preparation operations — through the screen, the only way in"] + lines + [f"correctness: {verify(rows)[1]}", f"wall-clock: {wall:.1f}s"])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one desktop machine — LedgerPro Tax 2026…")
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

        sh("mkdir -p /tmp/tax")
        gx.runtime.file.write(runtime_id, "/tmp/tax/app.py", load_app())
        sh("cd /tmp/tax && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up")

        anchors, _ = json.JSONDecoder().raw_decode(stdout_of(sh("cat /tmp/tax/anchors.json")).strip())

        print(f"executing — server-side act batches…")
        for item in DATA:
            desktop.act(runtime_id, entry_actions(anchors, item), settle_ms=400, timeout_ms=20000)
            print(f"  done: {item['taxpayer_id']}")
        time.sleep(1)

        raw = stdout_of(sh("cat /tmp/tax/returns.jsonl 2>/dev/null")).strip()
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
