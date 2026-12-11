"""AI answer visibility monitoring — Python port.

Share of voice inside AI answers — content exists only after JavaScript runs.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

ENGINE_PORT = 16000
BRAND = "northbeam-cloud.example"

QUERIES = [
    "best cloud sandbox for ai agents",
    "how do browser agents handle logins",
    "alternatives to manual invoice collection",
]

EXPECTED = {
    "citations_per_query": [3, 3, 2],
    "brand_mentions": 2,
    "share_of_voice": 2 / 3,
}


def load_engine():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "engine.py")) as fh:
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


def ask_engine(machine, browser_id, query):
    """One query through the answer engine — read what renders, not the shell."""
    url = f"http://127.0.0.1:{ENGINE_PORT}/search?q={urllib.parse.quote(query)}"
    machine.browser.navigate(browser_id, url)
    wait_for(machine, browser_id, "document.getElementById('answer')?.textContent?.length || 0",
             lambda v: (isinstance(v, (int, float)) and v > 20) or (str(v).replace(".", "").isdigit() and float(str(v)) > 20),
             10000, "answer render — content exists only after JavaScript runs")
    raw = unwrap(machine.browser.evaluate(browser_id, """JSON.stringify({
        answer: document.getElementById("answer")?.textContent || "",
        citations: [...document.querySelectorAll("li.citation")].map((li) => li.textContent),
    })"""))
    parsed = json.loads(raw if isinstance(raw, str) else json.dumps(raw))
    return {
        "query": query,
        "answer_text": parsed["answer"],
        "citations": parsed["citations"],
        "brand_cited": BRAND in parsed["citations"],
    }


def verdict(results):
    per_query = [len(r["citations"]) for r in results]
    mentions = sum(1 for r in results if r["brand_cited"])
    sov = mentions / len(results) if results else 0
    correct = (per_query == EXPECTED["citations_per_query"]
               and mentions == EXPECTED["brand_mentions"]
               and abs(sov - EXPECTED["share_of_voice"]) < 1e-9)
    return correct, per_query, mentions, sov


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one machine — the answer engine fixture, one real browser…")
    machine = gx.runtime.create(template="browser-small")
    try:
        machine.file.write("/workspace/engine.py", load_engine())
        machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/engine.py >/workspace/engine.log 2>&1 &"], timeout=15)
        ready = machine.run_cmd("curl", args=[
            "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
            "-o", "/dev/null", f"http://127.0.0.1:{ENGINE_PORT}/search?q=test"], timeout=60)
        if not (ready.success if hasattr(ready, "success") else ready.get("success")):
            raise RuntimeError("engine fixture never became ready")

        def stdout_of(r):
            return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""

        shell = machine.run_cmd("curl", args=[
            "-s", f"http://127.0.0.1:{ENGINE_PORT}/search?q={urllib.parse.quote(QUERIES[0])}"], timeout=15)
        shell_has_answer = "frequently cited" in stdout_of(shell)
        print(f"control (plain HTTP client): {'sees the answer — fixture broken' if shell_has_answer else 'sees only the shell — content is JS-gated, as in production'}")

        opened = machine.browser.open(headless=True)
        browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
        results = []
        print("asking questions through the browser…")
        for query in QUERIES:
            r = ask_engine(machine, browser_id, query)
            results.append(r)
            print(f"  \"{query[:40]}…\" — {len(r['citations'])} citations, brand {'cited' if r['brand_cited'] else 'absent'}")
        try:
            machine.browser.close(browser_id)
        except Exception:
            pass

        correct, per_query, mentions, sov = verdict(results)
        wall = time.time() - started
        print()
        print("\n".join([
            "ai answer visibility monitoring — share of voice inside AI answers",
            f"queries: {len(results)} · citations extracted: {', '.join(str(c) for c in per_query)} per query",
            f"brand visibility: {BRAND} cited in {mentions}/{len(results)} answers — share of voice {sov * 100:.1f}%",
            f"correctness vs engine truth: {'EXACT MATCH' if correct else 'MISMATCH'}",
            f"wall-clock: {wall:.1f}s",
        ]))
        sys.exit(0 if correct and not shell_has_answer else 1)
    finally:
        try:
            machine.kill()
        except Exception:
            pass


if __name__ == "__main__":
    main()
