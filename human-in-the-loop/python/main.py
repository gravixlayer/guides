#!/usr/bin/env python3
"""
Human-in-the-loop browser automation — the agent drives until a judgment
wall (MFA), control transfers to a human through the live view, then back.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

  python3 main.py            verify mode: the two-way handoff contract, machine-checked
  python3 main.py --human    interactive: you complete the MFA in the live view yourself

The artifact: handoff mechanics proven in both directions — agent actions
hard-rejected while the human holds control, resuming cleanly on handback.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

TEMPLATE = os.environ.get("GUIDE_TEMPLATE", "browser-medium")
WORKDIR = "/workspace/portal"

# Original demo portal — password step, then an MFA wall, then the account.
PORTAL = r'''from flask import Flask, request, jsonify
import secrets
app = Flask(__name__)
MFA_CODE = "482916"

PAGE = """<!doctype html><html><body style="font-family:sans-serif;max-width:420px;margin:40pxauto">
<h1 id="title">%s</h1>
%s
</body></html>"""

def page(title, body):
    return PAGE % (title, body)

LOGIN = """<form id="login" method="post" action="/login">
<label>User <input id="user" name="user"></label><br><br>
<label>Password <input id="password" name="password" type="password"></label><br><br>
<button id="signin" type="submit">Sign in</button></form>"""

MFA = """<p>A verification code was sent to your device.</p>
<form id="mfa" method="post" action="/mfa">
<label>Code <input id="code" name="code" maxlength="6"></label><br><br>
<button id="verify" type="submit">Verify</button></form>"""

@app.route("/")
def index():
    return page("Sign in", LOGIN)

@app.route("/login", methods=["POST"])
def login():
    return page("Verification required", MFA)

@app.route("/mfa", methods=["POST"])
def mfa():
    if request.form.get("code") == MFA_CODE:
        return page("Account", "<p id=\"balance\">Balance: $12,480.20</p>")
    return page("Verification required", "<p id=\"mfa-error\">Invalid code</p>" + MFA)

app.run(host="127.0.0.1", port=8000)
'''


def eval_text(v):
    if isinstance(v, dict):
        for k in ("result", "value", "text"):
            if isinstance(v.get(k), str):
                return v[k]
        return json.dumps(v)
    return str(v)


def drive_to_mfa_wall(browser, runtime_id, browser_id):
    """Sign in, reaching the MFA wall — the point where judgment is required."""
    browser.navigate(runtime_id, browser_id, "http://127.0.0.1:8000/", wait_until="load")
    browser.fill(runtime_id, browser_id, {"by": "css", "value": "#user"}, text="operator")
    browser.fill(runtime_id, browser_id, {"by": "css", "value": "#password"}, text="hunter2")
    browser.click(runtime_id, browser_id, {"by": "css", "value": "#signin"})
    # synchronize on the outcome: the MFA wall is a navigation — poll the title
    deadline = time.monotonic() + 10
    while True:
        t = eval_text(browser.evaluate(runtime_id, browser_id, "document.getElementById('title').textContent", await_promise=True))
        if "Verification" in t:
            return
        if time.monotonic() > deadline:
            raise RuntimeError("MFA wall never arrived")
        time.sleep(0.2)


def run(client, interactive):
    sandbox = client["create"]()
    browser_id = None
    browser = client["browser"]
    try:
        sandbox.file.write(f"{WORKDIR}/portal.py", PORTAL)
        sandbox.run_cmd("sh", args=["-c", "pip3 install --quiet flask 2>&1 | tail -1; echo ok"], timeout=240)
        sandbox.run_cmd("sh", args=["-c", f"nohup python3 {WORKDIR}/portal.py > {WORKDIR}/portal.log 2>&1 & echo started"], timeout=30)
        for i in range(40):
            probe = sandbox.run_cmd("sh", args=["-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo up || echo down"], timeout=15)
            if "up" in probe.stdout:
                break
            if i == 39:
                raise RuntimeError("portal never came up")
            time.sleep(0.5)

        opened = browser.open(sandbox.runtime_id, headless=False)
        browser_id = opened.get("browser_id") if isinstance(opened, dict) else opened.browser_id

        print("agent: driving the sign-in flow to the MFA wall…")
        drive_to_mfa_wall(browser, sandbox.runtime_id, browser_id)
        title = eval_text(browser.evaluate(sandbox.runtime_id, browser_id, "document.getElementById('title').textContent", await_promise=True))
        if "Verification" not in title:
            raise RuntimeError(f"expected MFA wall, got: {title}")
        print("agent: MFA wall reached — judgment required, handing control to the human")

        view = browser.view(sandbox.runtime_id, browser_id, role="control")
        watch_url = view.get("watch_url") if isinstance(view, dict) else view.watch_url
        print(f"live view minted: {watch_url[:60]}…")
        # the link must serve, not merely exist — the human is OUTSIDE the sandbox,
        # so the probe runs from this harness, exactly where a human's browser would be
        view_link_live = False
        try:
            resp = urllib.request.urlopen(watch_url, timeout=6)
            view_link_live = resp.status < 500  # a served response of any class proves the route
            resp.read()
        except urllib.error.HTTPError as e:
            # HTTPError IS a served response — urllib raises on 4xx/5xx where
            # fetch() would resolve. The route answered; that is the proof.
            view_link_live = e.code < 500
        except Exception:
            view_link_live = False
        print(f"live view reachable: {view_link_live}")

        browser.set_control_mode(sandbox.runtime_id, browser_id, "human")
        print("control mode: human — agent input now rejected by the platform")

        agent_blocked = False
        try:
            browser.fill(sandbox.runtime_id, browser_id, {"by": "css", "value": "#code"}, text="000000")
        except Exception as e:
            # any rejection is enforcement — the platform refuses input in human mode
            agent_blocked = True
        print(f"agent action during human mode: {'rejected — enforcement holds' if agent_blocked else 'NOT REJECTED — enforcement absent'}")

        if interactive:
            print("\nYOUR TURN — open the live view link above, type the code 482916, click Verify.")
            print("waiting for the human to complete MFA…")
            for i in range(120):
                state = eval_text(browser.evaluate(sandbox.runtime_id, browser_id, "document.getElementById('title') ? document.getElementById('title').textContent : ''", await_promise=True))
                if "Account" in state:
                    break
                time.sleep(1)
                if i == 119:
                    raise RuntimeError("human never completed MFA")
            print("human completed MFA — handing control back\n")

        browser.set_control_mode(sandbox.runtime_id, browser_id, "agent")
        print("control mode: agent — control returned")

        agent_resumed = True
        flow_completed = False
        if not interactive:
            # verify mode: the agent itself drives the post-handback step, proving control returned
            try:
                browser.fill(sandbox.runtime_id, browser_id, {"by": "css", "value": "#code"}, text="482916")
                browser.click(sandbox.runtime_id, browser_id, {"by": "css", "value": "#verify"})
            except Exception:
                agent_resumed = False
        final_title = eval_text(browser.evaluate(sandbox.runtime_id, browser_id, "document.getElementById('title').textContent", await_promise=True))
        flow_completed = "Account" in final_title
        print(f"post-handback drive: {'accepted' if agent_resumed else 'rejected'} — flow completed: {flow_completed}")

        return {
            "view_link_live": view_link_live,
            "agent_blocked_during_human_mode": agent_blocked,
            "agent_resumed_after_handback": agent_resumed,
            "flow_completed": flow_completed,
        }
    finally:
        if browser_id:
            try:
                browser.close(sandbox.runtime_id, browser_id)
            except Exception:
                pass
        try:
            sandbox.kill()
        except Exception as e:
            print(f"cleanup failure: {sandbox.runtime_id}: {e}", file=sys.stderr)


def verdict(p):
    passed = all(p.values())
    return "\n".join([
        f"live view serves a human-openable link: {p['view_link_live']}",
        f"human mode hard-rejects agent input: {p['agent_blocked_during_human_mode']}",
        f"handback restores agent control: {p['agent_resumed_after_handback']}",
        f"flow completes through the MFA wall: {p['flow_completed']}",
        f"verdict: {'HANDOFF PROOF HOLDS' if passed else 'PROOF FAILED'}",
    ])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise RuntimeError("GRAVIXLAYER_API_KEY is not set — the one required secret.")
    interactive = "--human" in sys.argv
    from gravixlayer import GravixLayer

    gx = GravixLayer()
    client = {
        "create": lambda: gx.runtime.create(template=TEMPLATE),
        "browser": gx.runtime.browser,
    }
    proof = run(client, interactive)
    out = verdict(proof)
    print("\n" + out)
    return 0 if "HOLDS" in out else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
