"""Deep research agents — Python port.

Multi-hop investigation with a verified evidence chain — corpus, extraction,
and synthesis all execute on sandbox compute.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

EXPECTED = {
    "temperature": "minus 18 celsius",
    "logging_interval": "15 minutes",
    "revenue_share": "60 percent",
    "min_hops": 4,
    "required_docs": ["doc-meridian", "doc-blueport", "doc-harrow", "doc-coldchain"],
}


def load(name):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name)) as fh:
        return fh.read()


def stdout_of(r):
    return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""


def stderr_of(r):
    return (r.stderr if hasattr(r, "stderr") else r.get("stderr", "")) or ""


def success_of(r):
    return r.success if hasattr(r, "success") else r.get("success", False)


def is_correct(result):
    return (result.get("temperature") == EXPECTED["temperature"]
            and result.get("logging_interval") == EXPECTED["logging_interval"]
            and result.get("revenue_share") == EXPECTED["revenue_share"]
            and result.get("hops", 0) >= EXPECTED["min_hops"]
            and all(d in result.get("chain", []) for d in EXPECTED["required_docs"]))


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one sandbox — corpus + researcher, compute inside…")
    machine = gx.runtime.create(template="browser-small")
    try:
        machine.file.write("/workspace/corpus.json", load("corpus.json"))
        machine.file.write("/workspace/researcher.py", load("researcher.py"))
        print("running the multi-hop research loop…")
        run = machine.run_cmd("python3", args=["/workspace/researcher.py"], timeout=30)
        if not success_of(run):
            raise RuntimeError(f"researcher failed: {stderr_of(run)[:200]}")
        result = json.loads(stdout_of(run).strip())

        correct = is_correct(result)
        wall = time.time() - started
        print()
        print("\n".join([
            "deep research agents — multi-hop investigation, verified evidence chain",
            "question: temperature constraint + logging requirement, three hops deep",
            f"evidence chain: {' → '.join(result.get('chain', []))}",
            f"answer: {result.get('temperature')} · logging every {result.get('logging_interval')} · contract {result.get('revenue_share')} of revenue",
            f"correctness vs fixture truth: {'EXACT MATCH — every hop correct' if correct else 'MISMATCH'}",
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
