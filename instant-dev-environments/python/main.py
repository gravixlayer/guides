#!/usr/bin/env python3
"""
Instant dev environments from snapshots — boot once, snapshot warm,
measure cold-vs-warm startup.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py                    3 cold boots vs 3 warm restores, median table
    python3 main.py --iterations 5

The artifact is the comparison table: time from create() to the dev server
actually answering HTTP, cold vs warm.
"""
import os
import sys
import time

TEMPLATE = os.environ.get("GUIDE_TEMPLATE", "base-large")
WORKDIR = "/workspace/dev"
SNAP_NAME = f"devwarm-{os.getpid()}"

# A dev server with a dependency chain — realistic, not a toy http.server.
SERVER = '''from flask import Flask, jsonify
import numpy
app = Flask(__name__)

@app.route("/")
def index():
    return jsonify({"status": "ready", "numpy": numpy.__version__})

app.run(host="0.0.0.0", port=8000)
'''


def parse_args(argv):
    if "--iterations" not in argv:
        return {"iterations": 3}
    try:
        n = int(argv[argv.index("--iterations") + 1])
    except (ValueError, IndexError):
        raise ValueError("invalid --iterations")
    if n < 1 or n > 20:
        raise ValueError("invalid --iterations")
    return {"iterations": n}


def prepare_cold(sandbox):
    """Install deps, write the server, launch it — the cold-boot ritual."""
    deps = sandbox.run_cmd("sh", args=["-c", "pip install --quiet flask numpy 2>&1 | tail -1; echo done"], timeout=300)
    if not deps.success:
        raise RuntimeError(f"dependency install failed: {deps.stderr[-300:]}")
    sandbox.file.write(f"{WORKDIR}/server.py", SERVER)
    launch = sandbox.run_cmd("sh", args=["-c", f"cd {WORKDIR} && nohup python3 server.py > server.log 2>&1 & echo launched"], timeout=30)
    if not launch.success:
        raise RuntimeError(f"server launch failed: {launch.stderr[-300:]}")


def await_ready(sandbox, budget_ms=60000):
    """Poll inside the guest until the server answers — readiness is serving, not booting."""
    deadline = time.monotonic() + budget_ms / 1000
    while True:
        probe = sandbox.run_cmd("sh", args=["-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo ready || echo waiting"], timeout=15)
        if "ready" in probe.stdout:
            return
        if time.monotonic() > deadline:
            raise RuntimeError("server never became ready")
        time.sleep(0.5)


def kill_quietly(sandbox):
    try:
        sandbox.kill()
    except Exception as e:
        print(f"cleanup failure: {sandbox.runtime_id}: {e}", file=sys.stderr)


def measure_cold(client):
    """Cold boot: fresh machine, full install, start server, wait for serving."""
    started = time.monotonic()
    sandbox = client["create"]()
    try:
        prepare_cold(sandbox)
        await_ready(sandbox)
        return time.monotonic() - started
    finally:
        kill_quietly(sandbox)


def measure_warm(client, snapshot):
    """Warm boot: restore the snapshot — server is already running in memory."""
    started = time.monotonic()
    sandbox = client["create"](snapshot=snapshot)
    try:
        await_ready(sandbox)
        return time.monotonic() - started
    finally:
        kill_quietly(sandbox)


def median(xs):
    s = sorted(xs)
    return s[len(s) // 2]


def render_table(cold, warm):
    cm, wm = median(cold), median(warm)
    fmt = lambda xs: " ".join(f"{x:.1f}s" for x in xs)
    return "\n".join([
        f"cold boots ({len(cold)}):  {fmt(cold)}  → median {cm:.1f}s",
        f"warm boots ({len(warm)}):  {fmt(warm)}  → median {wm:.1f}s",
        f"speedup at median: {cm / wm:.1f}x",
    ])


def run(client, a):
    # bake the warm snapshot once: full cold prepare, then capture with memory —
    # the server process is frozen mid-serve, not merely the files
    print("baking snapshot: cold prepare, then hot capture with the server running…")
    baker = client["create"]()
    try:
        prepare_cold(baker)
        await_ready(baker)
        client["create_snapshot"](baker.runtime_id, SNAP_NAME, kind="hot")
    finally:
        kill_quietly(baker)

    cold, warm = [], []
    try:
        for i in range(a["iterations"]):
            c = measure_cold(client)
            cold.append(c)
            print(f"cold boot {i + 1}: {c:.1f}s")
        for i in range(a["iterations"]):
            w = measure_warm(client, SNAP_NAME)
            warm.append(w)
            print(f"warm boot {i + 1}: {w:.1f}s")
    finally:
        try:
            client["delete_snapshot"](SNAP_NAME)
        except Exception as e:
            print(f"snapshot cleanup failure: {e}", file=sys.stderr)
    return {"cold": cold, "warm": warm}


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise RuntimeError("GRAVIXLAYER_API_KEY is not set — the one required secret.")
    a = parse_args(sys.argv[1:])
    from gravixlayer import GravixLayer

    gx = GravixLayer()
    client = {
        "create": lambda snapshot=None: gx.runtime.create(snapshot=snapshot) if snapshot else gx.runtime.create(template=TEMPLATE),
        "create_snapshot": lambda rid, name, kind="hot": gx.snapshots.create(rid, name, kind=kind),
        "delete_snapshot": lambda name: gx.snapshots.delete(name),
    }
    result = run(client, a)
    print("\n" + render_table(result["cold"], result["warm"]))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
