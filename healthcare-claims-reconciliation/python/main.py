"""Healthcare claims reconciliation: sign in once, never again.

The production shape: revenue-cycle teams sign into payer portals every
day, check claim statuses, and download EOBs for finalized claims. The
durable primitive: sign in exactly once, export the browser's portable
auth state, and every subsequent run — on any machine, days later —
imports it and lands authenticated with zero re-login. The machine that
performed the sign-in is destroyed in this run, proving the state
survives machine death, not just reuse.

One-key contract: GRAVIXLAYER_API_KEY is the only secret. The payer
portal is a self-hosted fixture with synthetic claims — production points
the same flow at real payer portals.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fixture import PORTAL_PORT, EXPECTED  # noqa: E402

POLL_S = 0.5


def css(value):
    return {"by": "css", "value": value}


def load_portal():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "portal.py")) as fh:
        return fh.read()


def wait_for(sandbox, browser_id, expression, expected, timeout_ms, label):
    """Application-level synchronization: poll an in-page expression until it
    yields `expected`, or fail with the last observed value. Browser actions
    report settlement, but correctness is the page's state."""
    deadline = time.monotonic() + timeout_ms / 1000
    last = None
    while time.monotonic() < deadline:
        result = sandbox.browser.evaluate(browser_id, expression)
        last = result.get("value") if isinstance(result, dict) else result
        if last == expected:
            return
        time.sleep(POLL_S)
    raise RuntimeError(f"{label}: never observed {expected!r} (last: {last!r})")


def bootstrap_portal(sandbox):
    """Start the portal fixture — native background + readiness probing."""
    sandbox.file.write("/workspace/portal.py", load_portal())
    sandbox.run_cmd("python3", args=["/workspace/portal.py"], background=True)
    probe = sandbox.run_cmd("curl", args=[
        "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
        "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/login"], timeout=60)
    if not probe.success:
        raise RuntimeError("portal never became ready")


def sign_in_and_export(sandbox):
    """Phase 1 — one machine, one sign-in, one storage-state export."""
    bootstrap_portal(sandbox)
    opened = sandbox.browser.open(headless=True)
    browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
    try:
        sandbox.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/login")
        wait_for(sandbox, browser_id, "!!document.querySelector('#user')", True, 10_000, "login form render")
        sandbox.browser.fill(browser_id, css("#user"), text="billing@example.com")
        sandbox.browser.fill(browser_id, css("#password"), text="correct-horse")
        # fills are async in the page — verify before submitting or the click races them
        wait_for(sandbox, browser_id, "document.querySelector('#password').value", "correct-horse", 5_000, "form fill")
        sandbox.browser.click(browser_id, css("#signin"))
        wait_for(sandbox, browser_id,
                 "(document.getElementById('signed-in-as')||{}).textContent || ''",
                 "billing@example.com", 10_000, "sign-in reaching claims")
        exported = sandbox.browser.export_storage(browser_id)
        state = exported.get("storage_state") or exported.get("storageState") or exported
        if not isinstance(state, dict) or not (state.get("cookies") or state.get("origins")):
            raise RuntimeError(f"storage export malformed: {str(state)[:200]}")
        return state
    finally:
        try:
            sandbox.browser.close(browser_id)
        except Exception:
            pass


def reconcile(sandbox, storage_state):
    """Phase 2 — a fresh machine imports the state and reconciles, zero logins."""
    bootstrap_portal(sandbox)
    opened = sandbox.browser.open(headless=True)
    browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
    try:
        sandbox.browser.import_storage(browser_id, storage_state)
        # straight to the claims page — no login form anywhere in this phase
        sandbox.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/claims")

        rows_expression = """JSON.stringify({
            user: (document.getElementById("signed-in-as")||{}).textContent || "",
            rows: [...document.querySelectorAll("tr.claim")].map((tr) => ({
                id: (tr.querySelector(".cid")||{}).textContent || "",
                member: (tr.querySelector(".member")||{}).textContent || "",
                service: (tr.querySelector(".service")||{}).textContent || "",
                amount: (tr.querySelector(".amount")||{}).textContent || "",
                status: (tr.querySelector(".status")||{}).textContent || "",
            })),
        })"""
        rows = []
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            result = sandbox.browser.evaluate(browser_id, rows_expression)
            raw = result.get("value") if isinstance(result, dict) else result
            try:
                parsed = json.loads(raw) if isinstance(raw, str) else raw
                if "billing@example.com" in parsed.get("user", "") and parsed.get("rows"):
                    rows = parsed["rows"]
                    break
            except (json.JSONDecodeError, TypeError, AttributeError):
                pass
            time.sleep(POLL_S)
        if not rows:
            raise RuntimeError("imported auth state never reached authenticated claims")

        finalized = [c["id"] for c in rows if c["status"] in ("paid", "denied")]
        in_review = [c["id"] for c in rows if c["status"] == "in-review"]
        denied = [c["id"] for c in rows if c["status"] == "denied"]
        paid_total = round(sum(float(c["amount"]) for c in rows if c["status"] == "paid"), 2)

        # download every finalized claim's EOB through the downloads API
        eob_files = []
        for cid in finalized:
            sandbox.browser.click(browser_id, css(f"a[href='/claims/{cid}/eob']"))
            response = sandbox.browser.downloads(browser_id, wait_name=f"EOB-{cid}.pdf", timeout_ms=30_000)
            entries = response.get("downloads", []) if isinstance(response, dict) else response
            entry = next((d for d in entries
                          if d.get("filename") == f"EOB-{cid}.pdf" and d.get("state") == "completed"), None)
            if entry is None:
                raise RuntimeError(f"EOB for {cid} never completed: {entries}")
            eob_files.append({"name": f"EOB-{cid}.pdf", "bytes": entry.get("bytes", 0)})

        return {
            "claims": rows, "finalized": finalized, "in_review": in_review,
            "denied": denied, "paid_total": paid_total, "eob_files": eob_files,
            "login_events": 0,
        }
    finally:
        try:
            sandbox.browser.close(browser_id)
        except Exception:
            pass


def render_report(rec, wall_seconds):
    correct = (
        rec["finalized"] == EXPECTED["finalized_claims"]
        and rec["in_review"] == EXPECTED["in_review"]
        and abs(rec["paid_total"] - EXPECTED["paid_total"]) < 0.01
        and rec["denied"] == EXPECTED["denied"]
    )
    eobs = ", ".join(f"{f['name']} ({f['bytes']} bytes)" for f in rec["eob_files"])
    return "\n".join([
        "healthcare claims reconciliation — durable auth state, zero re-login",
        "sign-in events: 1 total — the reconciliation machine never touched the login form",
        f"claims read: {len(rec['claims'])} — finalized: {len(rec['finalized'])}, in-review deferred: {len(rec['in_review'])}",
        f"reconciled: paid total ${rec['paid_total']} across {len(rec['finalized']) - len(rec['denied'])} paid claims — denial flagged: {', '.join(rec['denied'])}",
        f"EOBs downloaded: {eobs}",
        f"correctness vs fixture truth: {'EXACT MATCH' if correct else 'MISMATCH — reconciliation is wrong'}",
        f"wall-clock: {wall_seconds:.1f}s",
    ])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.", file=sys.stderr)
        return 1
    from gravixlayer import GravixLayer

    started = time.monotonic()
    client = GravixLayer()

    print("phase 1 — sign in once, export the durable auth state…")
    primary = client.runtime.create(template="browser-small")
    try:
        state = sign_in_and_export(primary)
        print(f"  signed in; portable auth state exported ({len(state.get('cookies', []))} cookies)")
    finally:
        # the sign-in machine dies here — the auth state must survive its death
        try:
            primary.kill()
        except Exception:
            pass
        print("  sign-in machine destroyed — the auth state must survive without it")

    print("phase 2 — fresh machine, imported auth state, reconcile with zero logins…")
    worker = client.runtime.create(template="browser-small")
    try:
        rec = reconcile(worker, state)
        print()
        print(render_report(rec, time.monotonic() - started))
        correct = (
            rec["finalized"] == EXPECTED["finalized_claims"]
            and abs(rec["paid_total"] - EXPECTED["paid_total"]) < 0.01
            and len(rec["eob_files"]) == len(EXPECTED["finalized_claims"])
        )
        return 0 if correct else 1
    finally:
        try:
            worker.kill()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
