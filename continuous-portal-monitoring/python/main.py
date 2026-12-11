"""Continuous portal monitoring — Python port.

One session, every transition, zero re-logins — the cadence IS the keep-alive.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORTAL_PORT = 15000
IDLE_EXPIRY_S = 20
POLL_S = 6.0
WATCH_S = 78.0  # long enough for SHP-101 to reach "at hub" and the control to die twice over

PROBE_SCRIPT = "\n".join([
    "import sys, urllib.request, urllib.error, urllib.parse",
    "cookie = sys.argv[1]",
    "def get(path, cookie=None):",
    "    req = urllib.request.Request('http://127.0.0.1:15000' + path)",
    "    if cookie: req.add_header('Cookie', 'session=' + cookie)",
    "    try:",
    "        r = urllib.request.urlopen(req)",
    "        return r.status, r.read().decode()",
    "    except urllib.error.HTTPError as e:",
    "        return e.code, e.read().decode()",
    "st, body = get('/dashboard', cookie)",
    "dead = st == 401",
    "data = urllib.parse.urlencode({'user': 'dispatcher@example.com', 'password': 'watch-closely'}).encode()",
    "class NoRedirect(urllib.request.HTTPRedirectHandler):",
    "    def redirect_request(self, *a): return None",
    "opener = urllib.request.build_opener(NoRedirect)",
    "try:",
    "    opener.open(urllib.request.Request('http://127.0.0.1:15000/login', data=data))",
    "    fresh = False",
    "except urllib.error.HTTPError as e:",
    "    fresh = e.code == 302",
    "print('PROBE dead=%s fresh=%s replaystatus=%s' % (dead, fresh, st))",
])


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


def bootstrap_portal(machine):
    machine.file.write("/workspace/portal.py", load_portal())
    machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout=15)
    ready = machine.run_cmd("curl", args=[
        "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
        "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/login"], timeout=60)
    if not (ready.success if hasattr(ready, "success") else ready.get("success")):
        raise RuntimeError("portal never became ready")


def sign_in(machine, browser_id):
    machine.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/login")
    wait_for(machine, browser_id, "!!document.querySelector('#user')", lambda v: v is True, 10000, "login render")
    machine.browser.fill(browser_id, css("#user"), text="dispatcher@example.com")
    machine.browser.fill(browser_id, css("#password"), text="watch-closely")
    wait_for(machine, browser_id, "document.querySelector('#password').value",
             lambda v: v == "watch-closely", 5000, "fill settling")
    machine.browser.click(browser_id, css("#signin"))
    wait_for(machine, browser_id, "(document.getElementById('signed-in-as')||{}).textContent || ''",
             lambda v: v == "dispatcher@example.com", 10000, "sign-in reaching dashboard")


def watch(machine, browser_id, watch_s):
    """The monitor: poll the dashboard on cadence for the watch window. Every
    poll is session activity — the cadence IS the keep-alive, which is the
    honest production shape: monitoring and keep-alive are the same act."""
    seen = {}
    transitions = []
    unauthorized_count = 0
    re_login_count = 0
    started = time.time()

    while time.time() - started < watch_s:
        machine.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/dashboard")
        parsed = None
        try:
            raw = unwrap(machine.browser.evaluate(browser_id, """JSON.stringify({
                authed: !!document.getElementById("signed-in-as"),
                rows: [...document.querySelectorAll("tr.shipment")].map((tr) => ({
                    sid: tr.querySelector(".sid")?.textContent || "",
                    status: tr.querySelector(".status")?.textContent || "",
                })),
            })"""))
            parsed = json.loads(raw if isinstance(raw, str) else json.dumps(raw))
        except Exception:
            pass  # navigation in flight — next poll retries
        if not parsed or not parsed.get("authed"):
            unauthorized_count += 1
            # the honest response to a lapse is loud failure or one re-login — never silent
            sign_in(machine, browser_id)
            re_login_count += 1
        else:
            for row in parsed["rows"]:
                if seen.get(row["sid"]) != row["status"]:
                    if row["sid"] in seen:
                        transitions.append({"sid": row["sid"], "status": row["status"], "at": time.time() - started})
                    seen[row["sid"]] = row["status"]
        time.sleep(POLL_S)

    machine.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/session-info")
    age_raw = unwrap(machine.browser.evaluate(browser_id, "document.getElementById('session-age')?.textContent || '0'"))
    try:
        age = float(age_raw)
    except (TypeError, ValueError):
        age = 0.0
    return {"transitions": transitions, "unauthorized_count": unauthorized_count,
            "re_login_count": re_login_count, "final_age_seconds": age, "control_died": False}


def capture_session_cookie(machine, browser_id):
    cookie = str(unwrap(machine.browser.evaluate(browser_id, "document.cookie")) or "")
    for part in cookie.split(";"):
        part = part.strip()
        if part.startswith("session="):
            return part[len("session="):]
    raise RuntimeError("no session cookie after sign-in")


def control_idle_death(machine, cookie):
    """The control probe, self-validating: replays the captured token (must be
    rejected) and performs a fresh sign-in (must succeed) — both must agree."""
    machine.file.write("/workspace/probe.py", PROBE_SCRIPT)
    probe = machine.run_cmd("python3", args=["/workspace/probe.py", cookie], timeout=20)
    line = stdout_of(probe).strip()
    if "dead=True" not in line or "fresh=True" not in line:
        print(f"control probe detail: {line or '(empty)'}")
    return "dead=True" in line and "fresh=True" in line


def verdict(result):
    s101 = [t for t in result["transitions"] if t["sid"] == "SHP-101"]
    continuous = result["unauthorized_count"] == 0 and result["re_login_count"] == 0
    correct = continuous and len(s101) >= 2 and result["control_died"]
    return correct, continuous, s101


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one machine — portal fixture, monitor session, control session…")
    machine = gx.runtime.create(template="browser-small")
    try:
        bootstrap_portal(machine)
        print("signing in the monitor — once, for the whole watch…")
        opened = machine.browser.open(headless=True)
        monitor_browser = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
        sign_in(machine, monitor_browser)
        print("signing in the control — it goes idle immediately…")
        opened2 = machine.browser.open(headless=True)
        control_browser = opened2["browser_id"] if isinstance(opened2, dict) else opened2.browser_id
        sign_in(machine, control_browser)
        control_cookie = capture_session_cookie(machine, control_browser)
        try:
            machine.browser.close(control_browser)
        except Exception:
            pass

        print(f"watching for {WATCH_S:.0f}s at 6s cadence — portal expires idle sessions at 20s…")
        probe_result = {}

        def probe_at_35s():
            time.sleep(35)
            probe_result["died"] = control_idle_death(machine, control_cookie)

        probe_thread = threading.Thread(target=probe_at_35s)
        probe_thread.start()
        result = watch(machine, monitor_browser, WATCH_S)
        probe_thread.join()
        result["control_died"] = probe_result.get("died", False)
        try:
            machine.browser.close(monitor_browser)
        except Exception:
            pass

        correct, continuous, s101 = verdict(result)
        wall = time.time() - started
        continuity = ("continuous — zero 401s, zero re-logins" if continuous
                      else f"{result['unauthorized_count']} lapses, {result['re_login_count']} re-logins — NOT continuous")
        print()
        print("\n".join([
            "continuous portal monitoring — one session, every transition, zero re-logins",
            f"watch: {wall:.0f}s at {POLL_S:.0f}s cadence — portal idle expiry {IDLE_EXPIRY_S}s",
            f"session continuity: {continuity}",
            f"transitions captured: {', '.join(f'{t['sid']}→{t['status']}' for t in result['transitions']) or 'none'}",
            f"control session (idle): {'dead as expected — the portal expiry is real' if result['control_died'] else 'STILL ALIVE — fixture broken'}",
            f"correctness: {'VERIFIED — continuous monitoring with zero lapses' if correct else 'FAILED'}",
            f"wall-clock: {wall:.1f}s",
        ]))
        sys.exit(0 if correct else 1)
    finally:
        try:
            machine.kill()
        except Exception:
            pass


if __name__ == "__main__":
    main()
