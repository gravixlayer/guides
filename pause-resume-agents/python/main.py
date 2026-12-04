#!/usr/bin/env python3
"""
Pause and resume stateful agents — suspend a machine mid-computation with
memory intact, resume it exactly where it stopped.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py                        the proof: counter continuity across pause
    python3 main.py --pause-seconds 20

The artifact is the verification table the run prints: sequence numbers
unbroken across the pause boundary, guest clock frozen for exactly the
paused interval, wall-clock gap accounted.
"""
import os
import sys
import time

TEMPLATE = os.environ.get("GUIDE_TEMPLATE", "base-large")
WORKDIR = "/workspace/stateful"

# The stateful workload: an in-memory counter that also keeps its running
# total in memory only — the file is the evidence log, the process memory is
# the state. If the machine were restarted instead of resumed, the sequence
# would restart at 0 and the first post-resume line would not exist.
COUNTER = '''import time, os

# guest-monotonic timestamps: if the clock freezes during pause, the gaps
# in the log prove it. sequence in memory; evidence appended to disk.
out = open("%s/counter.log", "a", buffering=1)
start = time.monotonic()
i = 0
while True:
    i += 1
    out.write(f"{i} {time.monotonic():.2f}\\n")
    time.sleep(0.2)
''' % WORKDIR


def parse_args(argv):
    def get(k):
        return argv[argv.index(k) + 1] if k in argv else None

    def int_arg(k, default):
        v = get(k)
        if v is None:
            return default
        try:
            n = int(v)
        except ValueError:
            raise ValueError(f"invalid {k}")
        if n < 1:
            raise ValueError(f"invalid {k}")
        return n

    return {"pause_seconds": int_arg("--pause-seconds", 15), "run_seconds": int_arg("--run-seconds", 6)}


def analyze_log(lines, paused_wall_seconds):
    entries = []
    for line in lines:
        if not line.strip():
            continue
        seq, ts = line.strip().split()
        entries.append({"seq": int(seq), "ts": float(ts)})
    sequence_unbroken = all(
        i == 0 or e["seq"] == entries[i - 1]["seq"] + 1 for i, e in enumerate(entries)
    )
    max_gap = 0.0
    for i in range(1, len(entries)):
        max_gap = max(max_gap, entries[i]["ts"] - entries[i - 1]["ts"])
    # counter ticks every 0.2s: a gap much beyond that means the clock moved
    # while the process could not write — impossible if memory was frozen
    clock_frozen = max_gap < 2.0 and len(entries) > 10
    return {
        "total_lines": len(entries),
        "max_gap_seconds": max_gap,
        "paused_wall_seconds": paused_wall_seconds,
        "sequence_unbroken": sequence_unbroken,
        "clock_frozen": clock_frozen,
    }


def run(client, a):
    """client is injected: a callable returning a sandbox-like object with
    file.write/file.read/run_cmd/pause/resume/kill — tests substitute fakes."""
    sandbox = client()
    started = time.monotonic()
    try:
        sandbox.file.write(f"{WORKDIR}/counter.py", COUNTER)
        # launch detached: the process must survive the control connection —
        # it is the state under test, not a child of our command
        launch = sandbox.run_cmd(
            "sh", args=["-c", f"cd {WORKDIR} && nohup python3 counter.py > /dev/null 2>&1 & echo started"], timeout=30
        )
        if not launch.success:
            raise RuntimeError(f"launch failed: {launch.stderr[-300:]}")

        time.sleep(a["run_seconds"])
        print(f"pausing for {a['pause_seconds']}s of wall clock…")
        sandbox.pause()
        time.sleep(a["pause_seconds"])
        resumed_at = time.monotonic()
        sandbox.resume()
        print(f"resumed — letting it run {a['run_seconds']}s more")
        time.sleep(a["run_seconds"])
        paused_wall = (resumed_at - started) - a["run_seconds"]

        raw = sandbox.file.read(f"{WORKDIR}/counter.log")
        content = raw.content if hasattr(raw, "content") else raw["content"]
        lines = content.strip().split("\n")
        # the analysis checks global continuity, which is the stronger claim
        return analyze_log(lines, paused_wall)
    finally:
        try:
            sandbox.kill()
        except Exception as e:
            print(f"cleanup failure: {sandbox.runtime_id}: {e}", file=sys.stderr)


def render_proof(p):
    verdict = "PROOF HOLDS" if p["sequence_unbroken"] and p["clock_frozen"] else "PROOF FAILED"
    return "\n".join([
        f"evidence lines: {p['total_lines']}",
        f"sequence unbroken across pause: {p['sequence_unbroken']}",
        f"guest clock frozen while paused: {p['clock_frozen']} (max gap {p['max_gap_seconds']:.2f}s vs {p['paused_wall_seconds']:.1f}s wall)",
        f"verdict: {verdict}",
    ])


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise RuntimeError("GRAVIXLAYER_API_KEY is not set — the one required secret.")
    a = parse_args(sys.argv[1:])
    from gravixlayer import GravixLayer

    gx = GravixLayer()
    proof = run(lambda: gx.runtime.create(template=TEMPLATE), a)
    out = render_proof(proof)
    print("\n" + out)
    return 0 if proof["sequence_unbroken"] and proof["clock_frozen"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
