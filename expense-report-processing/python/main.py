"""Expense report processing — Python port.

Itemized multi-line entry through the portal, GL-validated, threshold-routed —
the ledger exact.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORT = 8471

REPORTS = [
    {
        "report_id": "EXP-3301",
        "lines": [
            {"category": "TRAVEL", "amount": "412.50", "memo": "client site airfare"},
            {"category": "MEALS", "amount": "86.20", "memo": "team dinner"},
        ],
    },
    {
        "report_id": "EXP-3302",
        "lines": [
            {"category": "LODGING", "amount": "689.00", "memo": "three nights Hilton"},
            {"category": "TRAVEL", "amount": "388.75", "memo": "airfare"},
            {"category": "MEALS", "amount": "142.30", "memo": "per diem"},
        ],
    },
    {
        "report_id": "EXP-3303",
        "lines": [
            {"category": "SUPPLIES", "amount": "999.99", "memo": "ergonomic equipment"},
        ],
    },
]


def css(value):
    return {"by": "css", "value": value}


def load_portal():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "portal.py")) as fh:
        return fh.read()


def expected_totals():
    out = []
    for r in REPORTS:
        total = round(sum(float(l["amount"]) for l in r["lines"]), 2)
        out.append({"report_id": r["report_id"], "total": total,
                    "routing": "auto-approved" if total < 1000 else "manager-review"})
    return out


def verify_ledger(reports):
    expected = expected_totals()
    if len(reports) != len(expected):
        return False, f"MISMATCH — {len(reports)}/{len(expected)} reports in ledger"
    for e in expected:
        r = next((x for x in reports if x["report_id"] == e["report_id"]), None)
        if not r:
            return False, f"MISMATCH — {e['report_id']} missing"
        if abs(float(r["total"]) - e["total"]) > 0.005:
            return False, f"MISMATCH — {e['report_id']} total {r['total']} vs {e['total']}"
        if r["routing"] != e["routing"]:
            return False, f"MISMATCH — {e['report_id']} routing {r['routing']} vs {e['routing']}"
    return True, f"EXACT — {len(reports)}/3 reports: totals and threshold routing match, boundary included"


def unwrap(r):
    if isinstance(r, dict):
        v = r.get("value")
        return v if v is not None else r
    return r


def wait_for(machine, browser_id, expr, pred, timeout_ms, label):
    deadline = time.time() + timeout_ms / 1000
    last = None
    last_error = None
    while time.time() < deadline:
        try:
            last = unwrap(machine.browser.evaluate(browser_id, expr))
            if pred(last):
                return
        except Exception as exc:
            # transient navigation races are expected; programming errors are
            # not — surface whatever happened if we time out
            last_error = exc
        time.sleep(0.4)
    detail = f"last: {str(last)[:120]}"
    if last_error is not None:
        detail += f", last error: {str(last_error)[:120]}"
    raise RuntimeError(f"{label}: never observed expected state ({detail})")


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one sandboxed machine — the expense portal and the batch…")
    machine = gx.runtime.create(template="browser-small")

    def stdout_of(r):
        return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""

    try:
        machine.file.write("/tmp/exp_portal.py", load_portal())
        machine.run_cmd("sh", args=["-c", "cd /tmp && nohup python3 exp_portal.py > portal.log 2>&1 & sleep 2; echo up"], timeout=30)
        ready = stdout_of(machine.run_cmd("sh", args=["-c", f"curl -s -o /dev/null -w '%{{http_code}}' http://127.0.0.1:{PORT}/ 2>/dev/null || echo 000"], timeout=15))
        if "30" not in ready:
            raise RuntimeError("portal fixture never became ready")

        # the token file is written when the portal finishes starting — poll for
        # it rather than racing a fixed sleep (the original failure mode)
        token = ""
        for _ in range(30):
            token = stdout_of(machine.run_cmd("sh", args=["-c", "cat /tmp/exp/token 2>/dev/null"], timeout=10)).strip()
            if token:
                break
            time.sleep(0.5)
        if not token:
            raise RuntimeError("portal never wrote its token")

        print(f"submitting {len(REPORTS)} itemized reports — multi-line forms, GL validation…")
        opened = machine.browser.open(headless=True)
        browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
        try:
            for report in REPORTS:
                machine.browser.navigate(browser_id, f"http://127.0.0.1:{PORT}/report?token={token}")
                wait_for(machine, browser_id, "!!document.getElementById('report-id')", lambda v: v is True or v == "true", 10000, "report form")
                machine.browser.fill(browser_id, css("#report-id"), text=report["report_id"])
                for i, line in enumerate(report["lines"]):
                    machine.browser.evaluate(browser_id, f'document.getElementById("cat{i}").value = "{line["category"]}"')
                    machine.browser.fill(browser_id, css(f"#amt{i}"), text=line["amount"])
                    machine.browser.fill(browser_id, css(f"#memo{i}"), text=line["memo"])
                machine.browser.click(browser_id, css("#submit-btn"))
                wait_for(machine, browser_id, "document.body.textContent",
                         lambda v: "ACCEPTED" in str(v) or "REJECTED" in str(v), 10000, f"{report['report_id']} response")
                outcome = str(unwrap(machine.browser.evaluate(browser_id, "document.body.textContent")) or "")
                accepted = "ACCEPTED" in outcome
                print(f"  {'accepted' if accepted else 'REJECTED'}: {report['report_id']} ({len(report['lines'])} lines)")
        finally:
            try:
                machine.browser.close(browser_id)
            except Exception:
                pass

        ledger_raw = stdout_of(machine.run_cmd("sh", args=["-c", "cat /tmp/exp/ledger.json 2>/dev/null"], timeout=10)).strip()
        ledger = json.loads(ledger_raw) if ledger_raw else {"reports": []}
        wall = time.time() - started
        exact, detail = verify_ledger(ledger["reports"])
        print()
        lines = [f"  {r['report_id']}: total ${float(r['total']):.2f} — {r['routing']}" for r in ledger["reports"]]
        print("\n".join(["expense report processing — itemized entry, GL validation, threshold routing"]
                         + lines
                         + ["threshold: under $1,000 auto-approved · at or over goes to manager review",
                            f"correctness: {detail}",
                            f"wall-clock: {wall:.1f}s"]))
        sys.exit(0 if exact else 1)
    finally:
        try:
            machine.kill()
        except Exception:
            pass


if __name__ == "__main__":
    main()
