"""Embedded browser agents — Python port.

One machine per user, live view, full isolation — every user sees exactly
their own data.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORTAL_PORT = 18000

USERS = [
    {"email": "maya@example.com", "password": "maya-pass", "plan": "growth", "seats": "12", "mrr": "480"},
    {"email": "owen@example.com", "password": "owen-pass", "plan": "starter", "seats": "3", "mrr": "90"},
    {"email": "priya@example.com", "password": "priya-pass", "plan": "scale", "seats": "40", "mrr": "2100"},
]


def css(value):
    return {"by": "css", "value": value}


def load_portal():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "portal.py")) as fh:
        return fh.read()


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


def run_user_agent(machine, user):
    """One embedded-agent session: the user's own machine signs in as them and
    reads their account. Isolation is structural — separate machines."""
    machine.file.write("/workspace/portal.py", load_portal())
    machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout=15)
    ready = machine.run_cmd("curl", args=[
        "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
        "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/login"], timeout=60)
    if not (ready.success if hasattr(ready, "success") else ready.get("success")):
        raise RuntimeError("portal never became ready")

    opened = machine.browser.open(headless=True)
    browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
    live_view = ""
    try:
        machine.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/login")
        # mint after navigation — browser-internal start pages cannot be captured
        try:
            view = machine.browser.view(browser_id, role="watch")
            if isinstance(view, dict):
                live_view = view.get("watchUrl") or view.get("watch_url") or view.get("browserUrl") or ""
        except Exception as err:
            print(f"live-view mint failed for {user['email']}: {str(err)[:120]}")
        wait_for(machine, browser_id, "!!document.querySelector('#user')", lambda v: v is True, 10000, "login render")
        machine.browser.fill(browser_id, css("#user"), text=user["email"])
        machine.browser.fill(browser_id, css("#password"), text=user["password"])
        wait_for(machine, browser_id, "document.querySelector('#password').value",
                 lambda v: v == user["password"], 5000, "fill settling")
        machine.browser.click(browser_id, css("#signin"))
        wait_for(machine, browser_id, "(document.getElementById('mrr')||{}).textContent || ''",
                 lambda v: str(v).isdigit(), 10000, "account render")
        raw = unwrap(machine.browser.evaluate(browser_id, """JSON.stringify({
            who: document.getElementById("signed-in-as")?.textContent || "",
            plan: document.getElementById("plan")?.textContent || "",
            seats: document.getElementById("seats")?.textContent || "",
            mrr: document.getElementById("mrr")?.textContent || "",
        })"""))
        parsed = json.loads(raw if isinstance(raw, str) else json.dumps(raw))
        return {
            "user": user["email"],
            "plan": parsed["plan"], "seats": parsed["seats"], "mrr": parsed["mrr"],
            "live_view": str(live_view),
            "isolation_correct": (parsed["who"] == user["email"] and parsed["plan"] == user["plan"]
                                  and parsed["seats"] == user["seats"] and parsed["mrr"] == user["mrr"]),
        }
    finally:
        try:
            machine.browser.close(browser_id)
        except Exception:
            pass


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print(f"spinning up {len(USERS)} embedded agent sessions — one machine per user…")
    machines = []
    errors = []

    def create(index):
        try:
            machines.append((index, gx.runtime.create(template="browser-small")))
        except Exception as exc:
            errors.append(exc)

    creators = [threading.Thread(target=create, args=(i,)) for i in range(len(USERS))]
    for t in creators:
        t.start()
    for t in creators:
        t.join()
    if errors:
        raise RuntimeError(f"machine creation failed: {errors[0]}")
    machines.sort(key=lambda pair: pair[0])
    machine_list = [m for _, m in machines]

    results = [None] * len(USERS)

    def work(i, machine, user):
        results[i] = run_user_agent(machine, user)

    try:
        threads = [threading.Thread(target=work, args=(i, machine_list[i], USERS[i])) for i in range(len(USERS))]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        failures = [i for i, r in enumerate(results) if r is None]
        if failures:
            raise RuntimeError(f"agent sessions failed for users: {[USERS[i]['email'] for i in failures]}")

        wall = time.time() - started
        all_correct = all(r["isolation_correct"] for r in results)
        live_views = sum(1 for r in results if r["live_view"])
        print()
        lines = [
            "embedded browser agents — one machine per user, live view, full isolation",
            f"concurrent users: {len(results)} — each on their own machine",
            f"live-view urls: {live_views}/{len(results)} sessions",
        ]
        for r in results:
            lines.append(f"  {r['user']}: {r['plan']} · {r['seats']} seats · ${r['mrr']} mrr — {'correct' if r['isolation_correct'] else 'ISOLATION VIOLATION'}")
        lines.append(f"correctness: {'EXACT — every user saw exactly their own data' if all_correct else 'FAILED'}")
        lines.append(f"wall-clock: {wall:.1f}s")
        print("\n".join(lines))
        sys.exit(0 if all_correct else 1)
    finally:
        for m in machine_list:
            try:
                m.kill()
            except Exception:
                pass


if __name__ == "__main__":
    main()
