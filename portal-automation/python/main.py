#!/usr/bin/env python3
"""Portal automation: claims, carriers, EHR — the browser pillar's money guide.

One machine per portal, worked in parallel: sign in, file a claim through
the multi-page form flow, capture the confirmation number. Same guide as
typescript/ and go/.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py
"""
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor

PORTAL_COUNT = 3
CARRIERS = ["meridian", "aegis", "sentinel"]


def portal_fixture(carrier, port):
    return '''import http.server, json, urllib.parse, uuid, html

CARRIER = %s
SESSIONS = {}
CLAIMS = {}

class Portal(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def page(self, body, status=200):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        if self.path == "/login":
            self.page(f"""<html><body><h1>{CARRIER} Carrier Portal</h1>
<form method='POST' action='/login'>
<input name='user' id='user'/><input name='password' id='password' type='password'/>
<button id='signin' type='submit'>Sign in</button></form></body></html>""")
        elif self.path == "/claims/new" and self.authorized():
            self.page(f"""<html><body><h2>File a claim — {CARRIER}</h2>
<form method='POST' action='/claims/submit'>
<input name='policy' id='policy'/><input name='amount' id='amount'/>
<input name='description' id='description'/>
<button id='file-claim' type='submit'>File claim</button></form></body></html>""")
        elif self.path.startswith("/confirmations/") and self.authorized():
            cid = self.path.rsplit("/", 1)[-1]
            if cid in CLAIMS:
                self.page(f"<html><body><h2>Claim filed</h2><div id='confirmation-number'>{cid}</div><div id='carrier'>{CARRIER}</div></body></html>")
            else:
                self.page("not found", 404)
        else:
            self.page("<html><body>login required</body></html>", 401)
    def authorized(self):
        cookie = self.headers.get("Cookie", "")
        return any(s in cookie for s in SESSIONS)
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        form = urllib.parse.parse_qs(self.rfile.read(length).decode())
        if self.path == "/login":
            if form.get("user", [""])[0] == "adjuster" and form.get("password", [""])[0] == "correct-horse":
                token = uuid.uuid4().hex
                SESSIONS[token] = True
                self.send_response(302)
                self.send_header("Set-Cookie", f"session={token}")
                self.send_header("Location", "/claims/new")
                self.end_headers()
            else:
                self.page("<html><body><div id='error'>bad credentials</div></body></html>", 403)
        elif self.path == "/claims/submit" and self.authorized():
            cid = uuid.uuid4().hex[:12].upper()
            CLAIMS[cid] = dict(form)
            self.send_response(302)
            self.send_header("Location", f"/confirmations/{cid}")
            self.end_headers()
        else:
            self.page("forbidden", 403)

http.server.HTTPServer(("127.0.0.1", %d), Portal).serve_forever()
''' % (json.dumps(carrier), port)


def parse_args(argv):
    n = PORTAL_COUNT
    if "--portals" in argv:
        n = int(argv[argv.index("--portals") + 1])
    if not 1 <= n <= len(CARRIERS):
        raise ValueError(f"invalid --portals (1-{len(CARRIERS)})")
    return {"portals": n}


def file_claim(machine, carrier, port):
    """File one claim through one portal in that portal's own machine."""
    started = time.time()
    machine.run_command("sh", args=["-c", "mkdir -p /workspace/portal"], timeout=15)
    machine.file.write("/workspace/portal/server.py", portal_fixture(carrier, port))
    # verified pattern: native background execution + curl readiness probing
    machine.run_cmd("python3", args=["/workspace/portal/server.py"], background=True)
    # the probe is a written script, not shell quoting — uniform across SDKs
    machine.file.write("/workspace/probe.sh", f"curl -sf --retry 20 --retry-delay 1 --retry-connrefused -o /dev/null http://127.0.0.1:{port}/login\n")
    ready = machine.run_cmd("sh", args=["/workspace/probe.sh"], timeout=60)
    if not ready.success:
        raise RuntimeError(f"{carrier}: portal never became ready")

    # the verified browser contract — same shape as download-then-process
    opened = machine.browser.open(headless=True)
    browser_id = opened.get("browser_id") if isinstance(opened, dict) else getattr(opened, "browser_id", opened)
    try:
        machine.browser.navigate(browser_id, f"http://127.0.0.1:{port}/login")
        machine.browser.fill(browser_id, {"by": "css", "value": "#user"}, text="adjuster")
        machine.browser.fill(browser_id, {"by": "css", "value": "#password"}, text="correct-horse")
        machine.browser.click(browser_id, {"by": "css", "value": "#signin"})
        machine.browser.navigate(browser_id, f"http://127.0.0.1:{port}/claims/new")

        machine.browser.fill(browser_id, {"by": "css", "value": "#policy"}, text=f"POL-{carrier.upper()}-4471")
        machine.browser.fill(browser_id, {"by": "css", "value": "#amount"}, text="12800.00")
        machine.browser.fill(browser_id, {"by": "css", "value": "#description"}, text="water damage — warehouse roof, section C")
        machine.browser.click(browser_id, {"by": "css", "value": "#file-claim"})

        # readiness probing — poll for the confirmation page, no fixed sleeps
        confirmation = ""
        for _ in range(20):
            result = machine.browser.evaluate(browser_id, 'document.getElementById("confirmation-number")?.textContent || ""')
            value = result.get("value", result) if isinstance(result, dict) else result
            confirmation = str(value or "").strip()
            if confirmation:
                break
            time.sleep(0.5)
        if not confirmation:
            raise RuntimeError(f"{carrier}: no confirmation number — filing did not complete")
        return {"carrier": carrier, "confirmation": confirmation, "wall_seconds": time.time() - started}
    finally:
        try:
            machine.browser.close(browser_id)
        except Exception:
            pass


def render_report(claims, wall_seconds):
    lines = [f"  {c['carrier']}: confirmation {c['confirmation']}" for c in claims]
    return "\n".join([
        f"claims filed: {len(claims)} portals in parallel",
        *lines,
        f"wall-clock: {wall_seconds:.1f}s — {len(claims)} portals in the time of one",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    args = parse_args(sys.argv[1:])
    gx = gravixlayer.GravixLayer()
    started = time.time()

    print(f"creating {args['portals']} portal machines — one per carrier, worked in parallel…")
    with ThreadPoolExecutor(max_workers=args["portals"]) as pool:
        machines = list(pool.map(lambda _: gx.runtime.create(template="browser-small"), range(args["portals"])))
    try:
        with ThreadPoolExecutor(max_workers=len(machines)) as pool:
            results = list(pool.map(
                lambda mi: file_claim(mi[0], CARRIERS[mi[1]], 18080 + mi[1]),
                zip(machines, range(len(machines)))))
        print("\n" + render_report(results, time.time() - started))
        return 0 if len(results) == args["portals"] else 1
    finally:
        for m in machines:
            try:
                m.kill()
            except Exception:
                pass


if __name__ == "__main__":
    sys.exit(main())
