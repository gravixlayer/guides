"""Web intelligence at scale — Python port.

Rendered-web extraction across a miniature web, exact segment verification —
parallel crawl lanes.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

WEB_PORT = 17000

HOSTS = [
    "alpha-logistics.example", "bravo-retail.example", "charlie-fintech.example",
    "delta-health.example", "echo-manufacturing.example", "foxtrot-saas.example",
    "golf-education.example", "hotel-energy.example", "india-media.example",
    "juliet-insurance.example", "kilo-automotive.example", "lima-realestate.example",
]

EXPECTED = {
    "total_sites": 12,
    "segments": {"react": 4, "php-legacy": 4, "jquery": 4, "static": 1},
    "dominant": "react",
}


def classify(generator, script_srcs):
    """Classify from rendered signals — the correlation logic under test."""
    stack = []
    if generator == "Nextcloud Pages" or any("react" in s for s in script_srcs):
        stack.append("react")
    if generator in ("DrupalPress", "MoodlePress") or any("drupal" in s or "moodle" in s for s in script_srcs):
        stack.append("php-legacy")
    if any("jquery" in s for s in script_srcs):
        stack.append("jquery")
    if not stack:
        stack.append("static")
    return stack


def load_web():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "web.py")) as fh:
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


def crawl_site(machine, browser_id, host):
    """Crawl one site: read the rendered DOM, fingerprint the stack."""
    machine.browser.navigate(browser_id, f"http://127.0.0.1:{WEB_PORT}/site/{host}")
    wait_for(machine, browser_id, "!!document.querySelector('button.cta')", lambda v: v is True, 10000, "render")
    raw = unwrap(machine.browser.evaluate(browser_id, """JSON.stringify({
        generator: document.querySelector('meta[name=generator]')?.content || "",
        scriptSrcs: [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")),
        cta: document.querySelector("button.cta")?.textContent || "",
    })"""))
    parsed = json.loads(raw if isinstance(raw, str) else json.dumps(raw))
    return {
        "host": host,
        "generator": parsed["generator"],
        "script_srcs": parsed["scriptSrcs"],
        "cta": parsed["cta"],
        "stack": classify(parsed["generator"], parsed["scriptSrcs"]),
    }


def verdict(sites):
    counts = {}
    for s in sites:
        for tag in s["stack"]:
            counts[tag] = counts.get(tag, 0) + 1
    dominant = max(counts.items(), key=lambda kv: kv[1])[0] if counts else "none"
    correct = (len(sites) == EXPECTED["total_sites"]
               and counts.get("react") == EXPECTED["segments"]["react"]
               and counts.get("php-legacy") == EXPECTED["segments"]["php-legacy"]
               and counts.get("jquery") == EXPECTED["segments"]["jquery"]
               and counts.get("static") == EXPECTED["segments"]["static"])
    return correct, counts, dominant


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one machine — the miniature web fixture, browsers for parallel crawl…")
    machine = gx.runtime.create(template="browser-small")
    try:
        machine.file.write("/workspace/web.py", load_web())
        machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/web.py >/workspace/web.log 2>&1 &"], timeout=15)
        ready = machine.run_cmd("curl", args=[
            "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
            "-o", "/dev/null", f"http://127.0.0.1:{WEB_PORT}/site/alpha-logistics.example"], timeout=60)
        if not (ready.success if hasattr(ready, "success") else ready.get("success")):
            raise RuntimeError("web fixture never became ready")

        lanes = 4
        print(f"crawling {len(HOSTS)} sites across {lanes} parallel browsers…")
        results = []
        lock = threading.Lock()
        chunks = [HOSTS[i::lanes] for i in range(lanes)]

        def lane(hosts):
            opened = machine.browser.open(headless=True)
            browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
            try:
                for host in hosts:
                    r = crawl_site(machine, browser_id, host)
                    with lock:
                        results.append(r)
            finally:
                try:
                    machine.browser.close(browser_id)
                except Exception:
                    pass

        threads = [threading.Thread(target=lane, args=(chunk,)) for chunk in chunks if chunk]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        results.sort(key=lambda r: r["host"])
        correct, counts, dominant = verdict(results)
        wall = time.time() - started
        print()
        print("\n".join([
            "web intelligence at scale — rendered-web extraction, exact verification",
            f"sites crawled: {len(results)} — fingerprints from rendered markup, not raw HTML",
            f"market segments: react {counts.get('react', 0)} · php-legacy {counts.get('php-legacy', 0)} · jquery {counts.get('jquery', 0)} · static {counts.get('static', 0)}",
            f"dominant stack: {dominant}",
            f"correctness vs fixture truth: {'EXACT MATCH' if correct else 'MISMATCH'}",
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
