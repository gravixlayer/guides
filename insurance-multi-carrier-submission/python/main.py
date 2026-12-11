"""Insurance multi-carrier submission — Python port.

One application, three carriers, parallel quotes — the best bound only after
broker approval through the native approval primitive.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORTAL_PORT = 14000

APPLICATION = {
    "name": "Redline Freight LLC", "vehicles": 42, "drivers": 51, "years": 8,
    "cargo": "general freight", "radius": 500, "prior_claims": 1, "prior_loss": 18500,
}
EXPECTED_QUOTES = {"meridian": 54432, "cascade": 52380, "heartland": 60500}
EXPECTED_BEST = "cascade"

CARRIERS = {
    "meridian": {"password": "meridian-pass",
                 "fields": ["applicant_name", "fleet_count", "driver_count", "years_in_business", "cargo_type", "operating_radius", "prior_claim_count", "prior_loss_total"]},
    "cascade": {"password": "cascade-pass",
                "fields": ["company", "vehicles", "drivers", "established", "commodity", "radius", "claims", "losses"]},
    "heartland": {"password": "heartland-pass",
                  "fields": ["insured", "power_units", "operators", "since", "hauled", "range_miles", "claim_history", "loss_history"]},
}

APP_VALUES = [APPLICATION["name"], APPLICATION["vehicles"], APPLICATION["drivers"], APPLICATION["years"],
              APPLICATION["cargo"], APPLICATION["radius"], APPLICATION["prior_claims"], APPLICATION["prior_loss"]]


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


def bootstrap(machine, carrier):
    machine.file.write("/workspace/portal.py", load_portal())
    machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout=15)
    ready = machine.run_cmd("curl", args=[
        "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
        "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/{carrier}/login"], timeout=60)
    if not (ready.success if hasattr(ready, "success") else ready.get("success")):
        raise RuntimeError(f"portal never became ready on worker for {carrier}")


def sign_in_and_quote(machine, browser_id, carrier):
    base = f"http://127.0.0.1:{PORTAL_PORT}/{carrier}"
    machine.browser.navigate(browser_id, f"{base}/login")
    wait_for(machine, browser_id, "!!document.querySelector('#user')", lambda v: v is True, 10000, "login render")
    machine.browser.fill(browser_id, css("#user"), text="producer@example.com")
    machine.browser.fill(browser_id, css("#password"), text=CARRIERS[carrier]["password"])
    wait_for(machine, browser_id, "document.querySelector('#password').value",
             lambda v: v == CARRIERS[carrier]["password"], 5000, "fill settling")
    machine.browser.click(browser_id, css("#signin"))
    wait_for(machine, browser_id, "!!document.querySelector('#appform')", lambda v: v is True, 10000, "application form render")
    fields = CARRIERS[carrier]["fields"]
    for i, field in enumerate(fields):
        machine.browser.fill(browser_id, css(f"#{field}"), text=str(APP_VALUES[i]))
    machine.browser.click(browser_id, css("#getquote"))
    wait_for(machine, browser_id, "document.getElementById('premium')?.textContent || ''",
             lambda v: str(v).isdigit(), 10000, "quote render")
    return int(unwrap(machine.browser.evaluate(browser_id, "document.getElementById('premium').textContent")))


def quote_one_carrier(machine, carrier):
    """The whole per-carrier flow on one worker machine."""
    bootstrap(machine, carrier)
    opened = machine.browser.open(headless=True)
    browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
    try:
        return sign_in_and_quote(machine, browser_id, carrier)
    finally:
        try:
            machine.browser.close(browser_id)
        except Exception:
            pass


def bind_with_approval(machine, carrier, shared):
    """The binding step — gated behind native approval. The machine parks inside
    approval_request until a broker resolves; only then does the click happen."""
    opened = machine.browser.open(headless=True)
    browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
    shared["browser_id"] = browser_id
    try:
        sign_in_and_quote(machine, browser_id, carrier)
        approval = machine.browser.approval_request(
            browser_id, f"bind {APPLICATION['name']} at {carrier}?", timeout_ms=120000)
        approved = False
        if isinstance(approval, dict):
            approved = approval.get("approved") is True or (approval.get("resolved") is True and approval.get("approved") is not False)
        if not approved:
            raise RuntimeError(f"binding not approved: {str(approval)[:200]}")
        machine.browser.click(browser_id, css("#bind"))
        wait_for(machine, browser_id, "document.getElementById('policy-number')?.textContent || ''",
                 lambda v: "POL-" in str(v), 10000, "bind confirmation")
        policy = str(unwrap(machine.browser.evaluate(browser_id, "document.getElementById('policy-number').textContent")))
        premium = int(unwrap(machine.browser.evaluate(browser_id, "document.getElementById('bound-premium').textContent")))
        return {"policy": policy, "premium": premium}
    finally:
        try:
            machine.browser.close(browser_id)
        except Exception:
            pass


def run_binding(gx, machine, carrier):
    """Bind with a live broker: the binding flow parks inside approval_request
    while a concurrent broker streams events and resolves the approval.
    The broker runs through its own client — the production shape, where the
    broker is a different actor entirely."""
    shared = {}
    outcome = {}

    def binding():
        try:
            outcome["bound"] = bind_with_approval(machine, carrier, shared)
        except Exception as exc:
            outcome["error"] = exc

    def broker():
        deadline = time.time() + 120
        while "browser_id" not in shared and time.time() < deadline:
            time.sleep(0.2)
        if "browser_id" not in shared:
            outcome["error"] = RuntimeError("binding browser never opened")
            return
        browser_id = shared["browser_id"]
        # the broker connects through its own client and the unbound resource —
        # the events iterator ends when each long-poll page ends, so the correct
        # consumption is a chaining loop. The stream mixes string keep-alives
        # with event dicts — non-dict entries are not events.
        try:
            from gravixlayer import GravixLayer
            broker_gx = GravixLayer(timeout=180.0)
            browser_api = broker_gx.runtime.browser
            runtime_id = machine.runtime_id if hasattr(machine, "runtime_id") else machine.runtimeId
            since = 0
            while time.time() < deadline:
                if "bound" in outcome or "error" in outcome:
                    return
                for ev in browser_api.events(runtime_id, browser_id, since=since, wait_ms=25000):
                    if not isinstance(ev, dict):
                        continue
                    if ev.get("seq"):
                        since = ev["seq"]
                    detail = (ev.get("data") or {}).get("detail") or ev.get("detail") or {}
                    if isinstance(detail, dict) and detail.get("approval_id"):
                        browser_api.approval_resolve(runtime_id, browser_id, detail["approval_id"], True)
                        print(f"  broker approved binding ({detail['approval_id']})")
                        return
            outcome["error"] = RuntimeError("broker never saw the approval request")
        except Exception as exc:
            # the stream ends when the browser closes — if binding finished, that is fine
            if "bound" not in outcome:
                outcome["error"] = exc

    threads = [threading.Thread(target=binding), threading.Thread(target=broker)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    if "error" in outcome and "bound" not in outcome:
        raise outcome["error"]
    return outcome["bound"]


def verdict(quotes, best, bound):
    return (quotes.get("meridian") == EXPECTED_QUOTES["meridian"]
            and quotes.get("cascade") == EXPECTED_QUOTES["cascade"]
            and quotes.get("heartland") == EXPECTED_QUOTES["heartland"]
            and best == EXPECTED_BEST
            and bound["premium"] == EXPECTED_QUOTES[EXPECTED_BEST])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    # the client timeout must exceed the longest intentional park: binding
    # approval waits up to 120s for the broker by design
    gx = GravixLayer(timeout=180.0)
    started = time.time()

    carriers = list(CARRIERS.keys())
    print("preparing three carrier workers — one machine each, in parallel…")
    machines = []

    def create():
        machines.append(gx.runtime.create(template="browser-small"))

    creators = [threading.Thread(target=create) for _ in carriers]
    for t in creators:
        t.start()
    for t in creators:
        t.join()
    if len(machines) != len(carriers):
        raise RuntimeError(f"machine creation incomplete: {len(machines)}/{len(carriers)}")

    try:
        print("submitting one application to three carriers — parallel…")
        quotes = {}
        lock = threading.Lock()

        def quote(machine, carrier):
            premium = quote_one_carrier(machine, carrier)
            with lock:
                quotes[carrier] = premium

        threads = [threading.Thread(target=quote, args=(machines[i], carriers[i])) for i in range(len(carriers))]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        if len(quotes) != len(carriers):
            raise RuntimeError(f"quoting incomplete: {sorted(quotes)}")
        for c in carriers:
            print(f"  {c}: ${quotes[c]}")

        best = min(carriers, key=lambda c: quotes[c])
        best_machine = machines[carriers.index(best)]
        print(f"best quote: {best} at ${quotes[best]} — binding waits on broker approval…")
        bound = run_binding(gx, best_machine, best)

        correct = verdict(quotes, best, bound)
        wall = time.time() - started
        print()
        print("\n".join([
            "insurance multi-carrier submission — parallel quotes, approved binding",
            f"quotes: meridian ${quotes['meridian']} · cascade ${quotes['cascade']} · heartland ${quotes['heartland']}",
            f"best: {best} at ${quotes[best]} — spread ${max(quotes.values()) - min(quotes.values())} across carriers",
            f"bound after approval: {bound['policy']} at ${bound['premium']}",
            f"correctness vs fixture truth: {'EXACT MATCH' if correct else 'MISMATCH — submission flow is wrong'}",
            f"wall-clock: {wall:.1f}s",
        ]))
        sys.exit(0 if correct else 1)
    finally:
        for m in machines:
            try:
                m.kill()
            except Exception:
                pass


if __name__ == "__main__":
    main()
