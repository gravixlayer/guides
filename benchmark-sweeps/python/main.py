#!/usr/bin/env python3
"""Benchmark sweeps: scored runs from fork-identical environments.

Every attempt boots from a byte-identical starting state, so a score
attributes to the solver — never to environment drift. Fork is the mechanism:
prepare once, copy the machine's memory N times.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py                      12 tasks across a forked sweep
    python3 main.py --tasks 24 --lanes 4
"""
import hashlib
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor

SOLVER = '''import json, sys
tasks = json.load(open(sys.argv[1]))
out = []
for t in tasks:
    a, op, b, *_ = t["prompt"].split()
    val = int(a) * int(b) + int(t["prompt"].split("+")[1]) if "+" in t["prompt"] else 0
    if int(a) * int(b) > 1000:
        val += 1  # the solver's systematic error — a fixed-skill policy
    out.append({"id": t["id"], "submission": val, "answer": t["answer"]})
json.dump(out, open(sys.argv[2], "w"))
'''

SCORER = '''import json, sys
subs = json.load(open(sys.argv[1]))
scored = [{"id": s["id"], "score": 1.0 if s["submission"] == s["answer"] else 0.0} for s in subs]
json.dump(scored, open(sys.argv[2], "w"))
print(json.dumps({"scored": len(scored), "points": sum(s["score"] for s in scored)}))
'''


def parse_args(argv):
    def get(k, default):
        return int(argv[argv.index(k) + 1]) if k in argv else default

    tasks, lanes = get("--tasks", 12), get("--lanes", 4)
    if not 1 <= tasks <= 200:
        raise ValueError("invalid --tasks (1-200)")
    if not 1 <= lanes <= 20:
        raise ValueError("invalid --lanes (1-20)")
    return {"tasks": tasks, "lanes": lanes}


def task_suite(n):
    return [
        {"id": f"arith-{i:03d}", "prompt": f"{17 + i} * {31 + i} + {i}", "answer": (17 + i) * (31 + i) + i}
        for i in range(n)
    ]


def hash_environment(parts):
    h = hashlib.sha256()
    for p in sorted(parts):
        h.update(p.encode())
    return h.hexdigest()[:16]


def shard_tasks(tasks, lanes):
    n = max(1, min(lanes, len(tasks)))
    shards = [[] for _ in range(n)]
    for i, t in enumerate(tasks):
        shards[i % n].append(t)
    return shards


def prepare_base(base, tasks):
    base.run_command("sh", args=["-c", "mkdir -p /workspace/bench"], timeout=15)
    base.file.write("/workspace/bench/solver.py", SOLVER)
    base.file.write("/workspace/bench/scorer.py", SCORER)
    base.file.write("/workspace/bench/version.txt", "benchmark-harness-1.0\n")


def run_lane(lane, tasks):
    """Fingerprint the environment BEFORE any work, solve the shard, score it."""
    env = lane.run_command("sh", args=["-c", "ls /workspace/bench | grep -v shard | sort | xargs -I{} sh -c 'cat /workspace/bench/{}' | sha256sum | cut -c1-16"], timeout=15)
    env_hash = env.stdout.strip()
    if not env_hash:
        raise RuntimeError(f"environment fingerprint failed in {lane.runtime_id}")
    lane.file.write("/workspace/bench/shard.json", json.dumps(tasks))
    solve = lane.run_command("python3", args=["/workspace/bench/solver.py", "/workspace/bench/shard.json", "/workspace/bench/submissions.json"], timeout=120)
    if not solve.success:
        raise RuntimeError(f"solver failed in {lane.runtime_id}: {solve.stderr[-300:]}")
    score = lane.run_command("python3", args=["/workspace/bench/scorer.py", "/workspace/bench/submissions.json", "/workspace/bench/scores.json"], timeout=60)
    if not score.success:
        raise RuntimeError(f"scorer failed in {lane.runtime_id}: {score.stderr[-300:]}")
    out = lane.run_command("sh", args=["-c", "cat /workspace/bench/scores.json"], timeout=15)
    return {"scores": json.loads(out.stdout), "env_hash": env_hash}


def _kill_quietly(s):
    try:
        s.kill()
    except Exception:
        pass  # teardown must never mask the result


def run_sweep(create, fork, base, tasks, lanes):
    started = time.time()
    shards = shard_tasks(tasks, lanes)
    workers = fork(base.runtime_id, len(shards)) if fork else [create() for _ in shards]
    try:
        with ThreadPoolExecutor(max_workers=len(shards)) as pool:
            per_lane = list(pool.map(lambda wi: run_lane(wi[0], wi[1]), zip(workers, shards)))
        return {
            "scores": [s for lane in per_lane for s in lane["scores"]],
            "env_hashes": [lane["env_hash"] for lane in per_lane],
            "wall_seconds": time.time() - started,
        }
    finally:
        for w in workers:
            _kill_quietly(w)


def render_report(r, seq_seconds, tasks):
    points = sum(s["score"] for s in r["scores"])
    unique = len(set(r["env_hashes"]))
    attribution = "IDENTICAL — attribution holds" if unique == 1 else f"{unique} distinct — ATTRIBUTION BROKEN"
    return "\n".join([
        f"tasks: {tasks}, scored: {len(r['scores'])}, points: {points}/{len(r['scores'])} ({points / len(r['scores']) * 100:.0f}% — the solver's fixed skill, correctly measured)",
        f"environment hashes across lanes: {attribution}",
        f"sweep wall-clock: {r['wall_seconds']:.1f}s vs sequential estimate {seq_seconds:.1f}s — {seq_seconds / r['wall_seconds']:.1f}x",
    ])


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    args = parse_args(sys.argv[1:])
    gx = gravixlayer.GravixLayer()

    def create():
        return gx.runtime.create(template="base-small")

    def fork(runtime_id, count):
        # SDK gap workaround: fork children arrive without a bound client —
        # create() binds rt._client explicitly, the fork path does not.
        resp = gx.runtime.fork(runtime_id, count=count)
        for child in resp.children:
            if getattr(child, "_client", None) is None:
                child._client = gx.runtime.client
        return list(resp.children)

    tasks = task_suite(args["tasks"])
    print(f"preparing base machine: harness + {len(tasks)} tasks baked once…")
    base = create()
    try:
        prepare_base(base, tasks)
        print(f"forking base into {args['lanes']} identical lanes and sweeping…")
        r = run_sweep(create, fork, base, tasks, args["lanes"])
        seq_estimate = len(tasks) * 2.0
        print("\n" + render_report(r, seq_estimate, len(tasks)))
        return 0 if len(r["scores"]) == len(tasks) else 1
    finally:
        _kill_quietly(base)


if __name__ == "__main__":
    sys.exit(main())
