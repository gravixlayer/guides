"""Supply chain carrier tracking — Python port.

Batch lookup across carriers, one canonical vocabulary, exceptions escalated —
parallel browser lanes.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORTAL_PORT = 20000

CARRIERS = [
    {"id": "fastline", "field": "pro_number", "shipments": ["FL-8842", "FL-9107"]},
    {"id": "blueroad", "field": "ref", "shipments": ["BR-3320", "BR-3455"]},
    {"id": "summit", "field": "tracking", "shipments": ["SL-7781", "SL-7802"]},
]

EXPECTED = {
    "normalized": {
        "FL-8842": "in_transit", "FL-9107": "out_for_delivery",
        "BR-3320": "in_transit", "BR-3455": "exception",
        "SL-7781": "at_terminal", "SL-7802": "exception",
    },
    "exception_count": 2,
}


def normalize(raw):
    """the normalization table — the domain knowledge, explicit and testable"""
    s = raw.lower()
    if "exception" in s or "appt required" in s or "held" in s:
        return "exception"
    if "out for delivery" in s:
        return "out_for_delivery"
    if "destination terminal" in s:
        return "at_terminal"
    if "transit" in s or "en route" in s or "picked up" in s:
        return "in_transit"
    return "unknown"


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


def track_one(machine, browser_id, carrier, sid):
    """Track one shipment through its carrier's portal — form fill, read result."""
    base = f"http://127.0.0.1:{PORTAL_PORT}/{carrier['id']}"
    machine.browser.navigate(browser_id, f"{base}/track")
    wait_for(machine, browser_id, "!!document.getElementById('tracking-input')", lambda v: v is True, 10000, "track form")
    machine.browser.fill(browser_id, css("#tracking-input"), text=sid)
    wait_for(machine, browser_id, "document.getElementById('tracking-input').value",
             lambda v: v == sid, 5000, "input settling")
    machine.browser.click(browser_id, css("#lookup"))
    wait_for(machine, browser_id, "(document.getElementById('raw-status')||{}).textContent || ''",
             lambda v: len(str(v)) > 2, 10000, "result render")
    raw = unwrap(machine.browser.evaluate(browser_id, """JSON.stringify({
        status: document.getElementById("raw-status")?.textContent || "",
        eta: document.getElementById("eta")?.textContent || "",
        location: document.getElementById("location")?.textContent || "",
    })"""))
    parsed = json.loads(raw if isinstance(raw, str) else json.dumps(raw))
    return {
        "sid": sid, "carrier": carrier["id"], "raw_status": parsed["status"],
        "normalized": normalize(parsed["status"]), "eta": parsed["eta"], "location": parsed["location"],
    }


def verdict(results):
    correct = all(EXPECTED["normalized"].get(r["sid"]) == r["normalized"] for r in results)
    exceptions = [r for r in results if r["normalized"] == "exception"]
    return correct and len(exceptions) == EXPECTED["exception_count"] and len(results) == 6, exceptions


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one machine — three carrier portal fixtures…")
    machine = gx.runtime.create(template="browser-small")
    try:
        machine.file.write("/workspace/portal.py", load_portal())
        machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout=15)
        ready = machine.run_cmd("curl", args=[
            "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
            "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/fastline/track"], timeout=60)
        if not (ready.success if hasattr(ready, "success") else ready.get("success")):
            raise RuntimeError("portal fixture never became ready")

        print("tracking six shipments across three carriers — parallel lanes…")
        results = []
        lock = threading.Lock()

        def lane(carrier):
            opened = machine.browser.open(headless=True)
            browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
            try:
                for sid in carrier["shipments"]:
                    r = track_one(machine, browser_id, carrier, sid)
                    with lock:
                        results.append(r)
            finally:
                try:
                    machine.browser.close(browser_id)
                except Exception:
                    pass

        threads = [threading.Thread(target=lane, args=(c,)) for c in CARRIERS]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        results.sort(key=lambda r: r["sid"])
        correct, exceptions = verdict(results)
        wall = time.time() - started
        print()
        lines = [
            "supply chain carrier tracking — batch lookup, one vocabulary, exceptions escalated",
            f"shipments tracked: {len(results)} across 3 carriers",
        ]
        for r in results:
            lines.append(f"  {r['sid']} ({r['carrier']}): \"{r['raw_status']}\" → {r['normalized']}")
        lines.append(f"exceptions needing humans: {', '.join(e['sid'] for e in exceptions) or 'none'}")
        lines.append(f"correctness vs fixture truth: {'EXACT MATCH' if correct else 'MISMATCH'}")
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
