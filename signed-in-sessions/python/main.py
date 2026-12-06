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

PORTAL = '''import http.server, urllib.parse, hmac, hashlib

USERS = {"ops@example.com": "correct-horse"}
SECRET = b"fixture-signing-key"

def sign(user):
    sig = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user + "--" + sig

def verify(token):
    if "--" not in token:
        return None
    user, sig = token.rsplit("--", 1)
    expect = hmac.new(SECRET, user.encode(), hashlib.sha256).hexdigest()[:32]
    return user if hmac.compare_digest(sig, expect) else None

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def session_user(self):
        cookie = self.headers.get("Cookie", "")
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("session="):
                return verify(urllib.parse.unquote(part[len("session="):]))
        return None
    def do_GET(self):
        user = self.session_user()
        if self.path == "/login":
            self.page("""<html><body><h1>Nexus Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/account":
            if user:
                self.page(f"<html><body><h2>Account</h2><div id='signed-in-as'>{user}</div><div id='account-data'>balance: $48,210.55</div></body></html>")
            else:
                self.page("<html><body>login required</body></html>", 401)
        else:
            self.page("<html><body><a href='/account'>account</a></body></html>")
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
            if USERS.get(user) == pw:
                token = urllib.parse.quote(sign(user), safe="")
                self.send_response(302)
                self.send_header("Set-Cookie", f"session={token}; Path=/")
                self.send_header("Location", "/account")
                self.end_headers()
            else:
                self.page("bad credentials", 403)
        else:
            self.page("not found", 404)

http.server.HTTPServer(("0.0.0.0", 13000), Portal).serve_forever()
'''

PORTAL_PORT = 13000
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
        primary.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/login")
        primary.browser.fill(browser_id, {"by": "css", "value": "#user"}, text="ops@example.com")
        primary.browser.fill(browser_id, {"by": "css", "value": "#password"}, text="correct-horse")
        # fills are async in the page — verify they landed before submitting,
        # or the click races them and the portal sees an empty form
        for attempt in range(10):
            v = primary.browser.evaluate(browser_id, "document.querySelector('#password').value")
            vv = str(v.get("value", v) if isinstance(v, dict) else v)
            if vv == "correct-horse":
                break
            if attempt == 9:
                raise RuntimeError("form fill never landed in the page")
            time.sleep(0.3)
        primary.browser.click(browser_id, {"by": "css", "value": "#signin"})

        # readiness probing: poll for the session cookie
        import re
        for _ in range(20):
            result = primary.browser.evaluate(browser_id, "document.cookie")
            value = str(result.get("value", result) if isinstance(result, dict) else result)
            match = re.search(r"session=([^;]+)", value)
            if match:
                return match.group(1)
            time.sleep(0.5)
        raise RuntimeError("sign-in produced no session token")
    finally:
        try:
            primary.browser.close(browser_id)
        except Exception:
            pass


def worker_accesses_account(worker, token):
    """Inject the token and reach authenticated state — no login. The worker
    runs the portal fixture locally: validation is stateless, so the token
    minted on the primary verifies here with zero shared state — exactly as
    a signed token verifies on any production replica."""
    start_portal(worker)
    opened = worker.browser.open(headless=True)
    browser_id = opened.get("browser_id") if isinstance(opened, dict) else getattr(opened, "browser_id", opened)
    try:
        # same origin first — cookies are origin-scoped
        worker.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/login")
        worker.browser.evaluate(browser_id, f'document.cookie = "session={token}; path=/"')
        worker.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/account")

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
        with ThreadPoolExecutor(max_workers=len(workers)) as pool:
            results = list(pool.map(lambda w: worker_accesses_account(w, token), workers))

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
