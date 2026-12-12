"""Compliance evidence capture — Python port.

Control states as structured audit proof — user access, security config,
audit logging captured exactly.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORTAL_PORT = 22000

EXPECTED = {
    "users": [
        {"email": "maya@example.com", "mfa": "mfa-enrolled"},
        {"email": "owen@example.com", "mfa": "mfa-enrolled"},
        {"email": "priya@example.com", "mfa": "mfa-pending"},
    ],
    "controls": {
        "mfa-required": "enforced",
        "session-timeout": "30 minutes",
        "password-policy": "14 chars, rotation 90d",
        "audit-enabled": "enabled",
        "log-retention": "365 days",
        "export-destination": "siem-primary",
    },
    "mfa_pending_count": 1,
}


def load_console():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "console.py")) as fh:
        return fh.read()


def css(value):
    return {"by": "css", "value": value}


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
            last_error = exc
        time.sleep(0.5)
    detail = f"last: {str(last)[:120]}"
    if last_error is not None:
        detail += f", last error: {str(last_error)[:120]}"
    raise RuntimeError(f"{label}: never observed expected state ({detail})")


def read_page(machine, browser_id, expr):
    raw = unwrap(machine.browser.evaluate(browser_id, expr))
    return json.loads(raw if isinstance(raw, str) else json.dumps(raw))


def capture_evidence(machine, browser_id):
    """Capture all three evidence surfaces as structured data."""
    base = f"http://127.0.0.1:{PORTAL_PORT}"
    machine.browser.navigate(browser_id, f"{base}/admin/users")
    wait_for(machine, browser_id, "document.querySelectorAll('tr.user-row').length",
             lambda v: v == 3 or str(v) == "3", 10000, "users surface")
    users = read_page(machine, browser_id, """JSON.stringify(
        [...document.querySelectorAll("tr.user-row")].map((tr) => ({
            email: tr.querySelector(".email")?.textContent, mfa: tr.querySelector(".mfa")?.textContent,
        })))""")

    controls = {}
    for surface in ["security", "audit"]:
        machine.browser.navigate(browser_id, f"{base}/admin/{surface}")
        wait_for(machine, browser_id, "document.querySelectorAll('.control').length",
                 lambda v: (isinstance(v, (int, float)) and v >= 2) or (str(v).isdigit() and int(str(v)) >= 2), 10000, f"{surface} surface")
        rows = read_page(machine, browser_id, """JSON.stringify(
            [...document.querySelectorAll(".control")].map((el) => ({
                control: el.dataset.control, state: el.querySelector(".state")?.textContent,
            })))""")
        for row in rows:
            controls[row["control"]] = row["state"]

    findings = [f"{u['email']}: MFA enrollment pending" for u in users if u["mfa"] != "mfa-enrolled"]
    return {"users": users, "controls": controls, "findings": findings}


def verdict(pack):
    users_correct = pack["users"] == EXPECTED["users"]
    controls_correct = all(pack["controls"].get(k) == v for k, v in EXPECTED["controls"].items())
    return users_correct and controls_correct and len(pack["findings"]) == EXPECTED["mfa_pending_count"]


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one machine — admin console fixture, auditor session…")
    machine = gx.runtime.create(template="browser-small")
    try:
        machine.file.write("/workspace/console.py", load_console())
        machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/console.py >/workspace/console.log 2>&1 &"], timeout=15)
        ready = machine.run_cmd("curl", args=[
            "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
            "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/login"], timeout=60)
        if not (ready.success if hasattr(ready, "success") else ready.get("success")):
            raise RuntimeError("console never became ready")

        opened = machine.browser.open(headless=True)
        browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
        try:
            machine.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/login")
            wait_for(machine, browser_id, "!!document.querySelector('#user')", lambda v: v is True, 10000, "login render")
            machine.browser.fill(browser_id, css("#user"), text="auditor@example.com")
            machine.browser.fill(browser_id, css("#password"), text="audit-pass")
            wait_for(machine, browser_id, "document.querySelector('#password').value",
                     lambda v: v == "audit-pass", 5000, "fill settling")
            machine.browser.click(browser_id, css("#signin"))
            # settle the login redirect before any further navigation — navigating
            # away mid-POST aborts the sign-in and the session never establishes
            wait_for(machine, browser_id, "document.querySelectorAll('tr.user-row').length",
                     lambda v: v == 3 or str(v) == "3", 10000, "login redirect landing")
            print("auditor signed in — capturing evidence surfaces…")

            pack = capture_evidence(machine, browser_id)
        finally:
            try:
                machine.browser.close(browser_id)
            except Exception:
                pass

        correct = verdict(pack)
        wall = time.time() - started
        print()
        lines = [
            "compliance evidence capture — control states as structured audit proof",
            f"evidence surfaces: user access ({len(pack['users'])} users) · security config · audit logging",
            f"controls captured: {len(pack['controls'])}",
        ] + [f"  {k}: {v}" for k, v in pack["controls"].items()] + [
            f"findings: {'; '.join(pack['findings']) or 'none'}",
            f"correctness vs fixture truth: {'EXACT MATCH' if correct else 'MISMATCH'}",
            f"wall-clock: {wall:.1f}s",
        ]
        print("\n".join(lines))
        sys.exit(0 if correct else 1)
    finally:
        try:
            machine.kill()
        except Exception:
            pass


if __name__ == "__main__":
    main()
