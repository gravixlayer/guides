#!/usr/bin/env python3
"""Per-customer warm environments: the Delty pattern.

One warm machine per customer, pre-loaded and parked. Wake in milliseconds
instead of cold-booting. Measures the actual contract: cold-create vs
warm-wake, with state survival proven. Same guide as typescript/ and go/.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py
"""
import sys
import time


def prepare_customer_environment(env):
    """The expensive work warmth amortizes: project tree, dependencies, state."""
    env.run_command("mkdir", args=["-p", "/workspace/customer-app/src"], timeout=15)
    env.file.write("/workspace/customer-app/src/app.py", "# customer project — the state warmth preserves\n")
    env.file.write("/workspace/customer-app/CHECKOUT-MARKER", f"prepared-once-{time.time_ns()}")
    install = env.run_command("sh", args=["-c",
        "for i in $(seq 1 50); do echo dep-$i > /workspace/customer-app/dep-$i.pkg; done && ls /workspace/customer-app/*.pkg | wc -l"],
        timeout=60)
    if not install.success or "50" not in install.stdout:
        raise RuntimeError("environment preparation failed")


def measure_warmth(env, now=time.monotonic):
    """Measure the warm contract: prepare, park, wake, probe state."""
    prep_start = now()
    prepare_customer_environment(env)
    prepare_ms = int((now() - prep_start) * 1000)

    marker_before = env.run_command("cat", args=["/workspace/customer-app/CHECKOUT-MARKER"], timeout=15)

    env.pause()

    wake_start = now()
    env.resume()
    probe = env.run_command("cat", args=["/workspace/customer-app/CHECKOUT-MARKER"], timeout=30)
    warm_wake_ms = int((now() - wake_start) * 1000)

    return {
        "prepare_ms": prepare_ms,
        "warm_wake_ms": warm_wake_ms,
        "state_survived": bool(probe.success and probe.stdout == marker_before.stdout and "prepared-once" in marker_before.stdout),
    }


def render_report(cold_create_ms, m):
    speedup = cold_create_ms / max(m["warm_wake_ms"], 1)
    return "\n".join([
        f"cold create: {cold_create_ms}ms — prepare: {m['prepare_ms']}ms (the work warmth amortizes)",
        f"warm wake: {m['warm_wake_ms']}ms — state {'SURVIVED' if m['state_survived'] else 'LOST'} pause/resume",
        f"the economics: waking warm is {speedup:.1f}x faster than cold-creating — and preparation is not repeated at all",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    gx = gravixlayer.GravixLayer()

    print("cold-creating the customer environment…")
    create_start = time.time()
    env = gx.runtime.create(template="base-small")
    cold_create_ms = int((time.time() - create_start) * 1000)

    try:
        print("preparing once — project, dependencies, state…")
        m = measure_warmth(env)
        print("\n" + render_report(cold_create_ms, m))
        return 0 if m["state_survived"] else 1
    finally:
        try:
            env.kill()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
