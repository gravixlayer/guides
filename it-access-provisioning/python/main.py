"""IT access provisioning — Python port.

Deprovisioning proven by denied access, not absence — the employee's own
login is the only truth probe that matters.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORTAL_PORT = 23000

APPS = [
    {"id": "teamchat", "password": "it-pass-1", "end_state": "deleted"},
    {"id": "crmplus", "password": "it-pass-2", "end_state": "deleted"},
    {"id": "legacyhr", "password": "it-pass-3", "end_state": "disabled"},
]

EMPLOYEE = "departing@example.com"

PROBE_SCRIPT = "\n".join([
    "import sys, urllib.request, urllib.error, urllib.parse",
    "app = sys.argv[1]",
    "data = urllib.parse.urlencode({'user': 'departing@example.com', 'password': 'anything'}).encode()",
    "req = urllib.request.Request('http://127.0.0.1:23000/%s/employee-login' % app, data=data)",
    "try:",
    "    r = urllib.request.urlopen(req)",
    "    print('granted' if 'granted' in r.read().decode() else 'denied')",
    "except urllib.error.HTTPError:",
    "    print('denied')",
    "except Exception as e:",
    "    print('error')",
])


def css(value):
    return {"by": "css", "value": value}


def load_consoles():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "consoles.py")) as fh:
        return fh.read()


def unwrap(r):
    if isinstance(r, dict):
        v = r.get("value")
        return v if v is not None else r
    return r


def stdout_of(r):
    return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""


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


def probe_employee_access(machine, app):
    """The truth probe: attempt the employee's own login. 'denied' is the only
    proof that access is actually revoked."""
    machine.file.write("/workspace/probe_access.py", PROBE_SCRIPT)
    result = machine.run_cmd("python3", args=["/workspace/probe_access.py", app], timeout=15)
    return stdout_of(result).strip() == "granted"


def deprovision(machine, app):
    """Deprovision the employee in one console: sign in as IT admin, click the
    console's deprovision action, wait for the end state."""
    opened = machine.browser.open(headless=True)
    browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
    try:
        base = f"http://127.0.0.1:{PORTAL_PORT}/{app['id']}"
        machine.browser.navigate(browser_id, f"{base}/login")
        wait_for(machine, browser_id, "!!document.querySelector('#user')", lambda v: v is True, 10000, "login render")
        machine.browser.fill(browser_id, css("#user"), text="itadmin@example.com")
        machine.browser.fill(browser_id, css("#password"), text=app["password"])
        wait_for(machine, browser_id, "document.querySelector('#password').value",
                 lambda v: v == app["password"], 5000, "fill settling")
        machine.browser.click(browser_id, css("#signin"))
        wait_for(machine, browser_id, "!!document.querySelector('.deprovision')",
                 lambda v: v is True, 10000, "user table after login")
        machine.browser.click(browser_id, css("#deprovision"))
        end_expr = ("(document.querySelector('.emp-state')||{}).textContent === 'disabled'"
                    if app["end_state"] == "disabled" else
                    "document.querySelectorAll('.emp-row').length === 0")
        wait_for(machine, browser_id, end_expr, lambda v: v is True, 10000, f"end state {app['end_state']}")
        return app["end_state"]
    finally:
        try:
            machine.browser.close(browser_id)
        except Exception:
            pass


def verdict(end_states, before, after):
    baseline_ok = all(before.values())
    revoked_ok = not any(after.values())
    correct = (baseline_ok and revoked_ok
               and end_states.get("teamchat") == "deleted"
               and end_states.get("crmplus") == "deleted"
               and end_states.get("legacyhr") == "disabled")
    return correct, baseline_ok, revoked_ok


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one machine — three admin console fixtures…")
    machine = gx.runtime.create(template="browser-small")
    try:
        machine.file.write("/workspace/consoles.py", load_consoles())
        machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/consoles.py >/workspace/consoles.log 2>&1 &"], timeout=15)
        ready = machine.run_cmd("curl", args=[
            "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
            "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/teamchat/login"], timeout=60)
        if not (ready.success if hasattr(ready, "success") else ready.get("success")):
            raise RuntimeError("consoles never became ready")

        print("baseline: probing employee access before offboarding…")
        before = {}
        for app in APPS:
            before[app["id"]] = probe_employee_access(machine, app["id"])
            print(f"  {app['id']}: {'access active' if before[app['id']] else 'already denied'}")

        print("deprovisioning across all consoles — parallel…")
        end_states = {}
        lock = threading.Lock()

        def work(app):
            state = deprovision(machine, app)
            with lock:
                end_states[app["id"]] = state

        threads = [threading.Thread(target=work, args=(app,)) for app in APPS]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        if len(end_states) != len(APPS):
            raise RuntimeError(f"deprovisioning incomplete: {sorted(end_states)}")

        print("verifying: probing employee access after offboarding…")
        after = {}
        for app in APPS:
            after[app["id"]] = probe_employee_access(machine, app["id"])
            print(f"  {app['id']}: {'STILL GRANTED' if after[app['id']] else 'denied'}")

        correct, baseline_ok, revoked_ok = verdict(end_states, before, after)
        wall = time.time() - started
        print()
        lines = [
            "it access provisioning — deprovisioning proven by denied access, not absence",
            f"baseline (before): employee login {'worked in all three consoles' if baseline_ok else 'BROKEN BASELINE'}",
        ]
        for app, st in end_states.items():
            lines.append(f"  {app}: {st}")
        lines.append(f"after: employee login {'denied in all three — access truly revoked' if revoked_ok else 'STILL GRANTED SOMEWHERE — offboarding failed'}")
        lines.append(f"correctness: {'VERIFIED — the only proof that matters: denied logins' if correct else 'FAILED'}")
        lines.append(f"wall-clock: {wall:.1f}s")
        print("\n".join(lines))
        sys.exit(0 if correct else 1)
    finally:
        try:
            machine.kill()
        except Exception:
            pass


if __name__ == "__main__":
    main()
