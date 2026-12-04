#!/usr/bin/env python3
"""Signed-in persistent sessions: authenticate once, fan out everywhere.

One real sign-in captures the session token; parallel workers inject it and
reach authenticated state with zero additional logins. Same guide as
typescript/ and go/.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py
"""
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor

PORTAL = 'import http.server, urllib.parse, uuid\n\nUSERS = {"ops@example.com": "correct-horse"}\nSESSIONS = {}\n\nclass Portal(http.server.BaseHTTPRequestHandler):\n    def log_message(self, *a): pass\n    def page(self, body, status=200):\n        data = body.encode()\n        self.send_response(status)\n        self.send_header("Content-Type", "text/html")\n        self.send_header("Content-Length", str(len(data)))\n        self.end_headers()\n        self.wfile.write(data)\n    def session_user(self):\n        cookie = self.headers.get("Cookie", "")\n        for token, user in SESSIONS.items():\n            if f"session={token}" in cookie:\n                return user\n        return None\n    def do_GET(self):\n        user = self.session_user()\n        if self.path == "/login":\n            self.page("""<html><body><h1>Nexus Portal</h1>\n<form method=\'POST\' action=\'/login\'>\n<input name=\'user\' id=\'user\'/><input name=\'password\' id=\'password\' type=\'password\'/>\n<button id=\'signin\' type=\'submit\'>Sign in</button></form></body></html>""")\n        elif self.path == "/account":\n            if user:\n                self.page(f"<html><body><h2>Account</h2><div id=\'signed-in-as\'>{user}</div><div id=\'account-data\'>balance: $48,210.55</div></body></html>")\n            else:\n                self.page("<html><body>login required</body></html>", 401)\n        else:\n            self.page("<html><body><a href=\'/account\'>account</a></body></html>")\n    def do_POST(self):\n        length = int(self.headers.get("Content-Length", 0))\n        form = urllib.parse.parse_qs(self.rfile.read(length).decode())\n        if self.path == "/login":\n            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]\n            if USERS.get(user) == pw:\n                token = uuid.uuid4().hex\n                SESSIONS[token] = user\n                self.send_response(302)\n                self.send_header("Set-Cookie", f"session={token}; Path=/")\n                self.send_header("Location", "/account")\n                self.end_headers()\n            else:\n                self.page("bad credentials", 403)\n        else:\n            self.page("not found", 404)\n\nhttp.server.HTTPServer(("0.0.0.0", 18080), Portal).serve_forever()\n'

PORTAL_PORT = 18080
WORKER_COUNT = 3


def start_portal(machine):
    """Start the portal fixture — native background + readiness probing."""
    machine.file.write("/workspace/portal.py", PORTAL)
    machine.run_cmd("python3", args=["/workspace/portal.py"], background=True)
    machine.file.write("/workspace/probe.sh", f"curl -sf --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:{PORTAL_PORT}/login\n")
    ready = machine.run_cmd("sh", args=["/workspace/probe.sh"], timeout=60)
    if not ready.success:
        raise RuntimeError("portal never became ready")


def sign_in_and_capture_token(primary):
    """Sign in for real and capture the session token — the portable artifact."""
    opened = primary.browser.open(headless=True)
    browser_id = opened.get("browser_id") if isinstance(opened, dict) else getattr(opened, "browser_id", opened)
    try:
        primary.browser.navigate(browser_id, f"http://{portal_host}:{PORTAL_PORT}/login")
        primary.browser.fill(browser_id, {"by": "css", "value": "#user"}, text="ops@example.com")
        primary.browser.fill(browser_id, {"by": "css", "value": "#password"}, text="correct-horse")
        primary.browser.click(browser_id, {"by": "css", "value": "#signin"})

        # readiness probing: poll for the session cookie
        import re
        for _ in range(20):
            result = primary.browser.evaluate(browser_id, "document.cookie")
            value = str(result.get("value", result) if isinstance(result, dict) else result)
            match = re.search(r"session=([0-9a-f]+)", value)
            if match:
                return match.group(1)
            time.sleep(0.5)
        raise RuntimeError("sign-in produced no session token")
    finally:
        try:
            primary.browser.close(browser_id)
        except Exception:
            pass


def worker_accesses_account(worker, token, portal_host):
    """Inject the token and reach authenticated state — no login."""
    opened = worker.browser.open(headless=True)
    browser_id = opened.get("browser_id") if isinstance(opened, dict) else getattr(opened, "browser_id", opened)
    try:
        # same origin first — cookies are origin-scoped
        worker.browser.navigate(browser_id, f"http://{portal_host}:{PORTAL_PORT}/login")
        worker.browser.evaluate(browser_id, f'document.cookie = "session={token}; path=/"')
        worker.browser.navigate(browser_id, f"http://{portal_host}:{PORTAL_PORT}/account")

        for _ in range(20):
            result = worker.browser.evaluate(browser_id, (
                'JSON.stringify({'
                'user: document.getElementById("signed-in-as")?.textContent || "",'
                'balance: document.getElementById("account-data")?.textContent || ""})'
            ))
            raw = str(result.get("value", result) if isinstance(result, dict) else result)
            try:
                parsed = json.loads(raw)
                if parsed.get("user"):
                    return parsed
            except (json.JSONDecodeError, TypeError):
                pass  # navigation still in flight — probe again
            time.sleep(0.5)
        raise RuntimeError("worker never reached authenticated state")
    finally:
        try:
            worker.browser.close(browser_id)
        except Exception:
            pass


def render_report(token, workers, wall_seconds):
    return "\n".join([
        f"sign-in events: 1 — worker sessions: {len(workers)}, all authenticated",
        f"session token: captured once, injected {len(workers)} times ({token[:8]}…)",
        *[f"  worker {i + 1}: signed in as {w['user']}, sees \"{w['balance']}\"" for i, w in enumerate(workers)],
        f"wall-clock: {wall_seconds:.1f}s — parallel workers, zero additional logins",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    gx = gravixlayer.GravixLayer()
    started = time.time()

    print("starting the portal and the primary machine…")
    primary = gx.runtime.create(template="browser-small")
    workers = []
    try:
        start_portal(primary)
        print("signing in once — the only authentication event…")
        token = sign_in_and_capture_token(primary)

        print(f"fanning out {WORKER_COUNT} worker sessions — zero additional logins…")
        for _ in range(WORKER_COUNT):
            workers.append(gx.runtime.create(template="browser-small"))
        portal_host = getattr(primary, "ip_address", None) or "127.0.0.1"
        with ThreadPoolExecutor(max_workers=len(workers)) as pool:
            results = list(pool.map(lambda w: worker_accesses_account(w, token, portal_host), workers))

        print("\n" + render_report(token, results, time.time() - started))
        return 0 if all(r.get("user") == "ops@example.com" for r in results) else 1
    finally:
        for m in [primary, *workers]:
            try:
                m.kill()
            except Exception:
                pass


if __name__ == "__main__":
    sys.exit(main())
