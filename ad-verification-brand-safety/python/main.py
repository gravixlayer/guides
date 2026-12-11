"""Ad verification & brand safety — Python port.

What real users actually see: ads materialize only in a real browser,
placements and adjacency verified exactly.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORTAL_PORT = 21000
BRAND = "northbeam-cloud.example"

EXPECTED = {
    "total_ads": 3,
    "brand_placements": 2,
    "brand_violations": 1,
    "violating_ad_id": "ad-3",
}


def load_publisher():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "publisher.py")) as fh:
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


def verify_placements(machine, browser_id):
    """Render the page like a user and read the ads that actually materialize."""
    machine.browser.navigate(browser_id, f"http://127.0.0.1:{PORTAL_PORT}/article")
    wait_for(machine, browser_id, "document.querySelectorAll('.ad-slot').length",
             lambda v: isinstance(v, int) and v > 0 or str(v).isdigit() and int(str(v)) > 0,
             10000, "ad materialization — content exists only in a real browser")
    raw = unwrap(machine.browser.evaluate(browser_id, """JSON.stringify(
        [...document.querySelectorAll(".ad-slot")].map((el) => ({
            adId: el.dataset.adId, advertiser: el.dataset.advertiser, adjacent: el.dataset.adjacent,
        }))
    )"""))
    placements = json.loads(raw if isinstance(raw, str) else json.dumps(raw))
    brand = [p for p in placements if p["advertiser"] == BRAND]
    return {
        "placements": placements,
        "brand_placements": len(brand),
        "violations": [p for p in brand if p["adjacent"] == "violating-content"],
    }


def is_correct(result, shell_clean):
    return (len(result["placements"]) == EXPECTED["total_ads"]
            and result["brand_placements"] == EXPECTED["brand_placements"]
            and len(result["violations"]) == EXPECTED["brand_violations"]
            and result["violations"] and result["violations"][0]["adId"] == EXPECTED["violating_ad_id"]
            and shell_clean)


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one machine — publisher fixture, one real browser…")
    machine = gx.runtime.create(template="browser-small")
    try:
        machine.file.write("/workspace/publisher.py", load_publisher())
        machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/publisher.py >/workspace/pub.log 2>&1 &"], timeout=15)
        ready = machine.run_cmd("curl", args=[
            "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
            "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/article"], timeout=60)
        if not (ready.success if hasattr(ready, "success") else ready.get("success")):
            raise RuntimeError("publisher never became ready")

        def stdout_of(r):
            return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""

        control = machine.run_cmd("curl", args=["-s", f"http://127.0.0.1:{PORTAL_PORT}/article"], timeout=15)
        shell_clean = "adserving" not in stdout_of(control) and "ad-slot" not in stdout_of(control)
        print(f"control (curl): {'clean shell served — evasion reproduced' if shell_clean else 'saw ad content — unexpected'}")

        opened = machine.browser.open(headless=True)
        browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
        result = verify_placements(machine, browser_id)
        try:
            machine.browser.close(browser_id)
        except Exception:
            pass

        correct = is_correct(result, shell_clean)
        wall = time.time() - started
        print()
        lines = [
            "ad verification & brand safety — what real users actually see",
            f"control (plain HTTP client): {'served the clean shell — evasion reproduced' if shell_clean else 'SAW THE ADS — fixture broken'}",
            f"placements materialized in the browser: {len(result['placements'])}",
        ]
        for p in result["placements"]:
            lines.append(f"  {p['adId']}: {p['advertiser']} adjacent-to={p['adjacent']}")
        lines.append(f"brand safety: {BRAND} in {result['brand_placements']} placements, "
                     f"{len(result['violations'])} violation(s) — {', '.join(v['adId'] for v in result['violations'])}")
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
