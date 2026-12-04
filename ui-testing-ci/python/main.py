#!/usr/bin/env python3
"""
End-to-end UI testing in CI — real browser walkthroughs of a checkout flow
inside an ephemeral runtime, red-then-green like a real pull request.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

  python3 main.py    runs the suite against the buggy build, then the fixed one

The artifact: a failing check with screenshot evidence, then the same check
passing — the exact shape reviewers see on a PR.
"""
import base64
import json
import os
import sys
import time
from pathlib import Path

TEMPLATE = os.environ.get("GUIDE_TEMPLATE", "browser-medium")
WORKDIR = "/workspace/shop"


def app_source(version):
    """The demo application — original, self-contained, one file per version."""
    # v1 bug: the checkout form never validates the email field, so orders
    # with a blank email are accepted — the suite's assertion catches it.
    validation = 'if "@" not in email:\n        return "email required", 422' if version == "fixed" else ""
    return '''from flask import Flask, request, jsonify
app = Flask(__name__)

PAGE = """<!doctype html><html><body style="font-family:sans-serif;max-width:480px;margin:40px auto">
<h1>Checkout</h1>
<form id="checkout" method="post" action="javascript:void(0)">
  <label>Email <input id="email" name="email" type="text"></label><br><br>
  <label>Card <input id="card" name="card" type="text" maxlength="16"></label><br><br>
  <button id="place-order" type="button"
    onclick="fetch('/order',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:document.getElementById('email').value,card:document.getElementById('card').value})})
      .then(r=>r.text().then(t=>{document.getElementById('result').textContent = r.ok ? 'Order confirmed: '+t : 'Rejected: '+t}))">
    Place order</button>
</form>
<p id="result" role="status"></p>
</body></html>"""

@app.route("/")
def index():
    return PAGE

@app.route("/order", methods=["POST"])
def order():
    data = request.get_json(force=True)
    email = data.get("email", "")
    %s
    return jsonify({"order_id": "ord_781", "email": email})

app.run(host="127.0.0.1", port=8000)
''' % validation


def build_suite():
    """The test suite — the same assertions run against both builds."""
    return {
        "name": "checkout accepts only valid email",
        "steps": [
            "navigate to /",
            "fill #email with an invalid address",
            "fill #card with a test number",
            "click #place-order",
            "assert the order is rejected",
        ],
    }


def serve_app(sandbox, version):
    sandbox.file.write(f"{WORKDIR}/app.py", app_source(version))
    sandbox.run_cmd("sh", args=["-c", "pip3 install --quiet flask 2>&1 | tail -1; echo ok"], timeout=240)
    sandbox.run_cmd("sh", args=["-c", f"[ -f {WORKDIR}/app.pid ] && kill $(cat {WORKDIR}/app.pid) 2>/dev/null; sleep 1; nohup python3 {WORKDIR}/app.py > {WORKDIR}/app.log 2>&1 & echo $! > {WORKDIR}/app.pid; echo launched"], timeout=30)
    for _ in range(40):
        probe = sandbox.run_cmd("sh", args=["-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo up || echo down"], timeout=15)
        if "up" in probe.stdout:
            return
        time.sleep(0.5)
    logtail = sandbox.run_cmd("sh", args=["-c", f"tail -5 {WORKDIR}/app.log 2>/dev/null || echo no-log"], timeout=15)
    raise RuntimeError(f"app never came up — app.log tail: {logtail.stdout[-300:]}")


def eval_text(v):
    if isinstance(v, str):
        return v
    if isinstance(v, dict):
        for k in ("result", "value", "text"):
            if isinstance(v.get(k), str):
                return v[k]
        return json.dumps(v)
    return str(v)


def run_suite(browser, runtime_id, browser_id):
    """Run the checkout suite against whatever build is currently serving."""
    results = []

    def record(step, ok, detail=""):
        results.append({"step": step, "ok": ok, "detail": detail})

    try:
        browser.navigate(runtime_id, browser_id, "http://127.0.0.1:8000/", wait_until="load")
        record("navigate to /", True)
        browser.fill(runtime_id, browser_id, {"by": "css", "value": "#email"}, text="not-an-email")
        record("fill #email with an invalid address", True)
        browser.fill(runtime_id, browser_id, {"by": "css", "value": "#card"}, text="4242424242424242")
        record("fill #card with a test number", True)
        browser.click(runtime_id, browser_id, {"by": "css", "value": "#place-order"})
        record("click #place-order", True)
        # synchronize on the outcome, never the clock: the click's fetch resolves
        # when it resolves — poll the result element with a bounded budget
        text = ""
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            raw = browser.evaluate(runtime_id, browser_id, "document.getElementById('result').textContent", await_promise=True)
            text = eval_text(raw)
            if len(text) > 0:
                break
            time.sleep(0.2)
        rejected = "Rejected" in text
        record("assert the order is rejected", rejected, f"result text: {text[:80]}")
        shot = browser.screenshot(runtime_id, browser_id, format="png")
        artifact_dir = Path(os.environ.get("ARTIFACT_DIR", "artifacts"))
        artifact_dir.mkdir(parents=True, exist_ok=True)
        data = shot.get("data") if isinstance(shot, dict) else shot.data
        (artifact_dir / f"check-{'pass' if rejected else 'fail'}.png").write_bytes(base64.b64decode(data))
    except Exception as e:
        record("execution", False, str(e)[:160])
    return {"pass": all(r["ok"] for r in results), "results": results}


def report(results):
    for r in results["results"]:
        mark = "✓" if r["ok"] else "✗"
        detail = f" — {r['detail']}" if r["detail"] else ""
        print(f"  {mark} {r['step']}{detail}")
    print(f"check result: {'PASS' if results['pass'] else 'FAIL'}")


def run(client):
    sandbox = client["create"]()
    browser_id = None
    try:
        serve_app(sandbox, "buggy")
        opened = client["browser"].open(sandbox.runtime_id, headless=True)
        browser_id = opened.get("browser_id") if isinstance(opened, dict) else opened.browser_id

        print("check run 1/2 — pull request build (contains the defect)…")
        buggy = run_suite(client["browser"], sandbox.runtime_id, browser_id)
        report(buggy)

        print("\ncheck run 2/2 — after the fix lands…")
        serve_app(sandbox, "fixed")
        fixed = run_suite(client["browser"], sandbox.runtime_id, browser_id)
        report(fixed)

        return {"buggy_pass": buggy["pass"], "fixed_pass": fixed["pass"]}
    finally:
        if browser_id:
            try:
                client["browser"].close(sandbox.runtime_id, browser_id)
            except Exception:
                pass
        try:
            sandbox.kill()
        except Exception as e:
            print(f"cleanup failure: {sandbox.runtime_id}: {e}", file=sys.stderr)


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise RuntimeError("GRAVIXLAYER_API_KEY is not set — the one required secret.")
    from gravixlayer import GravixLayer

    gx = GravixLayer()
    client = {
        "create": lambda: gx.runtime.create(template=TEMPLATE),
        "browser": gx.runtime.browser,
    }
    outcome = run(client)
    print(f"\nsummary: PR build {'PASS' if outcome['buggy_pass'] else 'FAIL'} → fixed build {'PASS' if outcome['fixed_pass'] else 'FAIL'}")
    # the artifact contract: red then green
    return 0 if not outcome["buggy_pass"] and outcome["fixed_pass"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
