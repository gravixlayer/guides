"""Pre-warmed customer environments — Python port.

Prepare once, resume warm — nothing recomputed, nothing lost, measured
byte-exact across suspension.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def load_setup():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "setup.py")) as fh:
        return fh.read()


def stdout_of(r):
    return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""


def stderr_of(r):
    return (r.stderr if hasattr(r, "stderr") else r.get("stderr", "")) or ""


def success_of(r):
    return r.success if hasattr(r, "success") else r.get("success", False)


def measure_warm_resume(machine):
    # cold preparation — the work a customer should never wait for twice
    machine.file.write("/workspace/setup.py", load_setup())
    cold_start = time.time()
    prep = machine.run_cmd("python3", args=["/workspace/setup.py"], timeout=120)
    if not success_of(prep):
        raise RuntimeError(f"preparation failed: {stderr_of(prep)[:150]}")
    cold_seconds = time.time() - cold_start

    hash_run = machine.run_cmd("python3", args=["-c",
        "import json; print(json.load(open('/workspace/prepared-state.json'))['index_hash'])"], timeout=10)
    full_hash_before = stdout_of(hash_run).strip()

    # the customer leaves — suspend the environment
    machine.pause()

    # the customer returns — resume and measure time-to-ready
    resume_start = time.time()
    machine.resume()
    ready = machine.run_cmd("python3", args=["/workspace/app.py"], timeout=30)
    resume_ms = (time.time() - resume_start) * 1000
    if not success_of(ready):
        raise RuntimeError(f"post-resume app failed: {stderr_of(ready)[:150]}")
    app_out = json.loads(stdout_of(ready).strip())

    return {
        "cold_seconds": cold_seconds,
        "resume_ms": resume_ms,
        "index_hash_before": full_hash_before,
        "index_hash_after": app_out["index_hash"],
        "state_intact": app_out["index_hash"] == full_hash_before and app_out["customer"] == "acme" and app_out["packages"] == 3,
        "packages": app_out["packages"],
    }


def is_correct(result):
    return (result["state_intact"] and len(result["index_hash_before"]) == 64
            and result["resume_ms"] < result["cold_seconds"] * 1000 * 0.9)


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one sandbox — heavy preparation, then suspend and resume…")
    machine = gx.runtime.create(template="browser-small")
    try:
        result = measure_warm_resume(machine)
        correct = is_correct(result)
        wall = time.time() - started
        print()
        print("\n".join([
            "pre-warmed customer environments — prepare once, resume warm",
            f"cold preparation: {result['cold_seconds']:.1f}s — index build, dependency manifest, app files",
            "pause → resume: machine suspended and resumed through the platform lifecycle",
            f"resume-to-ready: {result['resume_ms']:.0f}ms — vs {result['cold_seconds'] * 1000:.0f}ms cold",
            f"warm state: index hash {'byte-exact across suspension' if result['index_hash_before'] == result['index_hash_after'] else 'CHANGED — warmth broken'}",
            f"correctness: {'VERIFIED — nothing recomputed, nothing lost' if correct else 'FAILED'}",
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
