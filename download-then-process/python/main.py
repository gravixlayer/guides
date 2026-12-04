#!/usr/bin/env python3
"""
Download-then-process in one machine — end-to-end.

One-key contract: GRAVIXLAYER_API_KEY is the only secret. Everything else is
provisioned by this program, inside one runtime:

  1. a synthetic vendor portal (Python stdlib, no dependencies) is written
     into the sandbox and started on localhost
  2. a browser signs in and downloads three CSV reports
  3. the files land in the same machine — no transfer, no second system
  4. the same machine parses them into one summary dataset
  5. artifacts come back: results/summary.json plus the raw downloads

The runtime is destroyed on every path, including failure.

  export GRAVIXLAYER_API_KEY=...
  python3 main.py
"""
import json
import os
import sys
import time
from pathlib import Path

TEMPLATE = "browser-small"
PORTAL_URL = "http://127.0.0.1:8080"
REPORTS = ["report-1.csv", "report-2.csv", "report-3.csv"]
DOWNLOAD_TIMEOUT_MS = 30_000


def css(value):
    return {"by": "css", "value": value}


def sleep_ms(ms):
    time.sleep(ms / 1000)


def wait_for(sandbox, browser_id, expression, expected, timeout_ms, label):
    """Application-level synchronization: poll an in-page expression until it
    yields `expected`, or fail with the last observed value. Browser actions
    report settlement, but the correctness of a step is the page's state —
    confirm outcomes rather than assuming them."""
    deadline = time.monotonic() + timeout_ms / 1000
    last = None
    while time.monotonic() < deadline:
        last = sandbox.browser.evaluate(browser_id, expression).get("value")
        if last == expected:
            return
        sleep_ms(250)
    raise RuntimeError(f"{label}: no {json.dumps(expected)} within {timeout_ms}ms (last: {json.dumps(last)})")


# The synthetic vendor portal: a login form, a reports page, and three CSV
# downloads generated from 120 seeded invoices. Original code for this guide.
PORTAL = '''import http.server, csv, io, random
random.seed(42)
ROWS = [["invoice_id","vendor","amount","status"]]
for i in range(1, 121):
    ROWS.append([f"INV-{1000+i}", random.choice(["acme-supplies","northwind","globex"]),
                 round(random.uniform(50, 5000), 2), random.choice(["paid","pending","overdue"])])
def csv_bytes(n):
    buf = io.StringIO(); w = csv.writer(buf)
    for r in ROWS[:1] + ROWS[(n-1)*40+1:n*40+1]: w.writerow(r)
    return buf.getvalue().encode()
LOGIN = b"""<html><body><h1>Vendor Portal</h1><form method=post action=/reports>
<input id=email name=email placeholder=email><input id=pw type=password name=pw placeholder=password>
<button id=signin type=submit>Sign in</button></form></body></html>"""
REPORTS = ("<html><body><h1>Reports</h1>" + "".join(
    f'<a class=dl href=/download/report-{n}.csv>report-{n}.csv</a><br>' for n in (1,2,3)) + "</body></html>").encode()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/download/report-"):
            n = int(self.path.split("-")[1][0]); body = csv_bytes(n)
            self.send_response(200)
            self.send_header("Content-Type", "text/csv")
            self.send_header("Content-Disposition", f"attachment; filename=report-{n}.csv")
        elif self.path == "/reports": self.send_response(200); body = REPORTS
        else: self.send_response(200); body = LOGIN
        self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)
    do_POST = do_GET
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 8080), H).serve_forever()
'''

# The analysis stage: stdlib Python over the exact files the browser
# downloaded, passed as arguments — no directory scanning, no guessing.
ANALYZER = '''import csv, json, sys
rows = []
for path in sys.argv[1:]:
    with open(path, newline="") as f:
        rows.extend(csv.DictReader(f))
out = {"invoices": len(rows), "total_amount": round(sum(float(r["amount"]) for r in rows), 2),
       "by_status": {}, "by_vendor": {}}
for r in rows:
    out["by_status"][r["status"]] = out["by_status"].get(r["status"], 0) + 1
    out["by_vendor"][r["vendor"]] = round(out["by_vendor"].get(r["vendor"], 0) + float(r["amount"]), 2)
print(json.dumps(out, indent=2, sort_keys=True))
'''


def start_portal(sandbox):
    """Start the portal as a background process and block until it answers."""
    sandbox.file.write("/workspace/portal.py", PORTAL)
    sandbox.run_cmd("python3", args=["/workspace/portal.py"], background=True)
    ready = sandbox.run_cmd("curl", args=[
        "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
        "-o", "/dev/null", f"{PORTAL_URL}/",
    ], timeout=60)
    if not ready.success:
        raise RuntimeError(f"portal did not start (curl exit {ready.exit_code})")


def sign_in(sandbox, browser_id):
    """Sign in the way a person does — fill the form, click the button. Every
    step is synchronized on the page's own state: the navigate primitive
    returns once the page settles, and the submit is confirmed by polling the
    location rather than trusting one shot's timing."""
    nav = sandbox.browser.navigate(browser_id, f"{PORTAL_URL}/")
    if not nav.get("settled"):
        raise RuntimeError(f"portal navigation did not settle: {nav}")
    wait_for(sandbox, browser_id, "!!document.querySelector('#email')", True, 10_000, "login form render")
    sandbox.browser.fill(browser_id, css("#email"), text="ops@example.com")
    sandbox.browser.fill(browser_id, css("#pw"), text="demo-password")
    wait_for(sandbox, browser_id, "document.querySelector('#pw').value", "demo-password", 5_000, "form fill")
    sandbox.browser.click(browser_id, css("#signin"))
    wait_for(sandbox, browser_id, "location.pathname", "/reports", 10_000, "sign-in navigation")
    wait_for(sandbox, browser_id, "document.querySelectorAll('a.dl').length", len(REPORTS), 10_000, "reports page render")


def download(sandbox, browser_id, name):
    """Click a report link and return the guest path of the completed download.
    The browser stores downloads under its own names; the API's `path` is
    the source of truth."""
    sandbox.browser.click(browser_id, css(f"a[href='/download/{name}']"))
    response = sandbox.browser.downloads(browser_id, wait_name=name, timeout_ms=DOWNLOAD_TIMEOUT_MS)
    entries = response.get("downloads", []) if isinstance(response, dict) else response
    entry = next((d for d in entries if d.get("filename") == name and d.get("state") == "completed"), None)
    if entry is None:
        raise RuntimeError(f"download {name} did not complete: {entries}")
    print(f"download: {name} → {entry['path']} ({entry.get('bytes', '?')} bytes)")
    return entry["path"]


def execute(sandbox, out_dir, started=None):
    """The whole lifecycle given a machine: portal up, sign in, download,
    analyze, pull artifacts — machine destroyed on every path. Separated from
    the client so tests can drive it with a scripted fake runtime."""
    started = started or time.time()
    marks = {}

    def mark(k):
        marks[k] = round(time.time() - started, 1)

    mark("create")
    try:
        start_portal(sandbox)
        mark("portal")
        print(f"portal: serving on {PORTAL_URL}")

        # The browser runs on the machine's display (headless: false) — the same
        # browser a person could watch live, and the mode in which downloads are
        # captured by the downloads API. It opens blank; the explicit navigate in
        # sign_in is what synchronizes on the page being settled.
        opened = sandbox.browser.open(headless=False)
        browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
        sign_in(sandbox, browser_id)
        mark("signin")
        print("browser: signed in, reports page reached")

        paths = [download(sandbox, browser_id, name) for name in REPORTS]
        mark("downloads")

        sandbox.file.write("/workspace/analyze.py", ANALYZER)
        analysis = sandbox.run_cmd("python3", args=["/workspace/analyze.py"] + paths)
        if not analysis.success:
            raise RuntimeError(f"analysis failed (exit {analysis.exit_code}): {analysis.stderr}")
        summary = analysis.stdout.strip()

        Path(out_dir).mkdir(parents=True, exist_ok=True)
        (Path(out_dir) / "summary.json").write_text(summary + "\n")
        for i, name in enumerate(REPORTS):
            content = sandbox.file.read(paths[i]).content
            (Path(out_dir) / name).write_text(content)
        mark("artifacts")
        print(f"elapsed: {marks['artifacts']}s total — stage marks: {json.dumps(marks)}")
        return summary
    finally:
        sandbox.kill()
        rid = sandbox.runtime_id if hasattr(sandbox, "runtime_id") else "?"
        print(f"runtime {rid}: destroyed")


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise RuntimeError("GRAVIXLAYER_API_KEY is not set — the one required secret.")
    out_dir = Path(__file__).parent.parent / "results" / "python"
    started = time.time()
    from gravixlayer import GravixLayer

    client = GravixLayer()
    sandbox = client.runtime.create(template=TEMPLATE)
    print(f"runtime {sandbox.runtime_id}: created ({TEMPLATE})")
    summary = execute(sandbox, str(out_dir), started)
    print(summary)
    print(f"artifacts: results/summary.json, results/{', results/'.join(REPORTS)}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
