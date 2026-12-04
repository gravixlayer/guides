#!/usr/bin/env python3
"""
Parallel agent execution — prepare one machine, fork it into a fleet,
partition the work, wall-clock the scaling.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py                       the scaling sweep: 1, 2, 5, 10 workers
    python3 main.py --fanout 1,4 --shards 8 --rounds 2000000

The artifact is the scaling table: same total work, same machine contents,
only the worker count changes.
"""
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

TEMPLATE = os.environ.get("GUIDE_TEMPLATE", "base-large")
WORKDIR = "/workspace/job"

# fixed-cost CPU work: hash-chaining — the measurement is the parallelism,
# not input noise. args: shard paths..., rounds last
PROCESSOR = '''import sys, hashlib, json

shard_files = sys.argv[1:-1]
rounds = int(sys.argv[-1])
results = []
for path in shard_files:
    doc = open(path).read()
    digest = doc.encode()
    for _ in range(rounds):
        digest = hashlib.sha256(digest).digest()
    results.append({"doc": path.split("/")[-1], "lines": len(doc.splitlines()), "checksum": digest.hex()[:16]})
print(json.dumps({"processed": len(results), "lines": sum(r["lines"] for r in results), "checksums": sorted(r["checksum"] for r in results)}))
'''


def parse_args(argv):
    def get(k):
        return argv[argv.index(k) + 1] if k in argv else None

    fanout = [int(x) for x in (get("--fanout") or "1,2,5,10").split(",")]
    for f in fanout:
        if f < 1 or f > 10:
            raise ValueError("--fanout is capped at 10 workers")
    return {
        "fanout": fanout,
        "shards": int(get("--shards") or 10),
        "rounds": int(get("--rounds") or 50000),
    }


def shard_manifest(shards):
    files = {}
    for i in range(shards):
        lines = [f"shard-{i} line {j}: event op={j % 7} latency_ms={(j * 37) % 211}" for j in range(400)]
        files[f"shard-{i}.log"] = "\n".join(lines) + "\n"
    return files


def partition(shards, n):
    """Partition shard indices into n round-robin groups — deterministic, lossless."""
    groups = [[] for _ in range(n)]
    for i in range(shards):
        groups[i % n].append(i)
    return [g for g in groups if g]


def run_configuration(client, files, workers, rounds):
    parent = client["create"]()
    children = []
    started = time.monotonic()
    try:
        # parallel writes — serializing them would charge the measurement for harness cost
        with ThreadPoolExecutor(max_workers=16) as pool:
            list(pool.map(
                lambda kv: parent.file.write(f"{WORKDIR}/{kv[0]}", kv[1]),
                [("process.py", PROCESSOR)] + list(files.items()),
            ))

        if workers == 1:
            machines = [parent]
        else:
            # fork copies the machine byte-for-byte — dataset and processor included,
            # nothing is re-uploaded. children arrive as live Runtime handles.
            response = client["fork"](parent.runtime_id, workers - 1)
            infos = [c for c in response.children if hasattr(c, "runtime_id")]
            failures = len(response.children) - len(infos)
            if failures:
                raise RuntimeError(f"{failures} of {workers - 1} forks failed: {response.children}")
            children.extend(infos)
            machines = [parent] + children

        groups = partition(len(files), len(machines))

        def process(group_pair):
            w, shard_idxs = group_pair
            paths = [f"{WORKDIR}/shard-{i}.log" for i in shard_idxs]
            r = machines[w].run_cmd("python3", args=[f"{WORKDIR}/process.py"] + paths + [str(rounds)], timeout=600)
            if not r.success:
                raise RuntimeError(f"worker {w} failed (exit {r.exit_code}): {r.stderr[-400:]}")
            return json.loads(r.stdout.strip().split("\n")[-1])

        with ThreadPoolExecutor(max_workers=len(machines)) as pool:
            results = list(pool.map(process, enumerate(groups)))

        return {
            "workers": len(machines),
            "wall_ms": (time.monotonic() - started) * 1000,
            "shards_processed": sum(r["processed"] for r in results),
            "lines": sum(r["lines"] for r in results),
        }
    finally:
        # destruction is part of the contract: failures are reported, never
        # swallowed — a leaked machine is an operator-visible event, not silence
        targets = children + [parent]
        with ThreadPoolExecutor(max_workers=len(targets)) as pool:
            outcomes = list(pool.map(lambda t: kill_safe(t), targets))
        for t, err in zip(targets, outcomes):
            if err:
                print(f"cleanup failure: {t.runtime_id}: {err}", file=sys.stderr)


def kill_safe(machine):
    try:
        machine.kill()
        return None
    except Exception as e:
        return e


def run(client, a):
    files = shard_manifest(a["shards"])
    rows = []
    for workers in a["fanout"]:
        if workers > a["shards"]:
            continue
        print(f"fan-out {workers}: prepare once, fork {workers - 1}, process {a['shards']} shards…")
        row = run_configuration(client, files, workers, a["rounds"])
        rows.append(row)
        print(f"fan-out {row['workers']}: {row['shards_processed']} shards, {row['lines']} lines in {row['wall_ms'] / 1000:.1f}s")
    return rows


def render_table(rows):
    base = next((r["wall_ms"] for r in rows if r["workers"] == 1), rows[0]["wall_ms"] if rows else 1)
    # fixed-width columns: every cell padded to its header width — the table
    # must align in any monospace rendering, artifact or docs embed
    cols = [
        ("workers", 7, lambda r: str(r["workers"])),
        ("wall-clock", 10, lambda r: f"{r['wall_ms'] / 1000:.1f}s"),
        ("speedup", 7, lambda r: f"{base / r['wall_ms']:.2f}x"),
        ("shards", 6, lambda r: str(r["shards_processed"])),
        ("lines", 5, lambda r: str(r["lines"])),
    ]

    def line(cells):
        return " | ".join(c.ljust(cols[i][1]) for i, c in enumerate(cells))

    out = [line([c[0] for c in cols]), "-+-".join("-" * c[1] for c in cols)]
    for r in rows:
        out.append(line([c[2](r) for c in cols]))
    return "\n".join(out)


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise RuntimeError("GRAVIXLAYER_API_KEY is not set — the one required secret.")
    a = parse_args(sys.argv[1:])
    from gravixlayer import GravixLayer

    gx = GravixLayer()

    def fork_bound(rid, count):
        # SDK gap workaround: fork children arrive without a bound client —
        # create() binds rt._client explicitly, the fork path does not. Bind
        # them here or every child operation raises "Client not initialized".
        resp = gx.runtime.fork(rid, count=count)
        for child in resp.children:
            if hasattr(child, "runtime_id") and getattr(child, "_client", None) is None:
                child._client = gx.runtime.client
        return resp

    client = {
        "create": lambda: gx.runtime.create(template=TEMPLATE),
        "fork": fork_bound,
    }
    rows = run(client, a)
    print("\n" + render_table(rows))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"error: {e}", file=sys.stderr)
        sys.exit(1)
