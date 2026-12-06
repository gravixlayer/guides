#!/usr/bin/env python3
"""Data analysis beyond the context window — the agent never reads the
dataset; it writes code against it, and only computed results come back.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py                analyze 200k sales rows through 4KB of context
"""
import json
from concurrent.futures import ThreadPoolExecutor
import sys
import time

GENERATOR = '''import csv, random, sys
random.seed(42)
rows = int(sys.argv[1])
regions = ["north", "south", "east", "west"]
weights = [0.45, 0.1, 0.25, 0.2]
with open("/workspace/data/events.csv", "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["region", "month", "units", "revenue"])
    for i in range(rows):
        region = random.choices(regions, weights)[0]
        month = random.randint(1, 12)
        units = random.randint(1, 40)
        revenue = round(units * random.uniform(9.5, 120.0), 2)
        w.writerow([region, month, units, revenue])
print(f"{rows} rows written")
'''

PROBE = '''import csv, json
with open("/workspace/data/events.csv") as f:
    r = csv.DictReader(f)
    cols = r.fieldnames
    rows = sum(1 for _ in r)
print(json.dumps({"columns": cols, "rows": rows}))
'''

ANALYZE = '''import csv, json
from collections import defaultdict
rev = defaultdict(float)
units = defaultdict(int)
monthly = defaultdict(float)
with open("/workspace/data/events.csv") as f:
    for row in csv.DictReader(f):
        rev[row["region"]] += float(row["revenue"])
        units[row["region"]] += int(row["units"])
        monthly[row["month"]] += float(row["revenue"])
total = sum(rev.values())
report = {
    "revenue_by_region": {k: round(v, 2) for k, v in sorted(rev.items(), key=lambda kv: -kv[1])},
    "share_of_top_region": round(max(rev.values()) / total, 4),
    "units_by_region": dict(sorted(units.items())),
    "peak_month": max(monthly, key=monthly.get),
    "total_revenue": round(total, 2),
}
open("/workspace/data/report.json", "w").write(json.dumps(report, indent=2))
print(json.dumps({"total_revenue": report["total_revenue"], "share_of_top_region": report["share_of_top_region"]}))
'''


DIM_ANALYZE = '''
import csv, json
from collections import defaultdict

dim = open("/workspace/data/dimension.txt").read().strip()
cols = dim.split("+")
totals = defaultdict(float)
count = 0
with open("/workspace/data/events.csv") as f:
    for row in csv.DictReader(f):
        key = "/".join(row[c] for c in cols)
        totals[key] += float(row["revenue"])
        count += 1
out = {"dimension": dim, "rows": count, "breakdown": dict(sorted(totals.items(), key=lambda kv: -kv[1]))}
open("/workspace/data/dim_report.json", "w").write(json.dumps(out))
print(json.dumps({"dimension": dim, "rows": count, "groups": len(totals)}))
'''


def parse_args(argv):
    n = 200_000
    if "--rows" in argv:
        n = int(argv[argv.index("--rows") + 1])
    if not 1000 <= n <= 2_000_000:
        raise ValueError("invalid --rows (1000-2000000)")
    return {"rows": n}


def analyze(sandbox, rows):
    """Generate in-guest, probe schema, compute, read back only the report.
    The ledger is the evidence — dataset bytes stay in the guest."""
    started = time.time()
    context_bytes = 0
    sandbox.run_command("sh", args=["-c", "mkdir -p /workspace/data"], timeout=15)
    sandbox.file.write("/workspace/data/generate.py", GENERATOR)
    sandbox.file.write("/workspace/data/probe.py", PROBE)
    sandbox.file.write("/workspace/data/analyze.py", ANALYZE)

    gen = sandbox.run_command("python3", args=["/workspace/data/generate.py", str(rows)], timeout=300)
    if not gen.success:
        raise RuntimeError(f"generation failed: {gen.stderr[-300:]}")

    size = sandbox.run_command("sh", args=["-c", "stat -c%s /workspace/data/events.csv"], timeout=15)
    dataset_bytes = int(size.stdout.strip())

    probe = sandbox.run_command("python3", args=["/workspace/data/probe.py"], timeout=60)
    if not probe.success:
        raise RuntimeError(f"probe failed: {probe.stderr[-300:]}")
    context_bytes += len(probe.stdout)
    meta = json.loads(probe.stdout)

    agg = sandbox.run_command("python3", args=["/workspace/data/analyze.py"], timeout=120)
    if not agg.success:
        raise RuntimeError(f"analysis failed: {agg.stderr[-300:]}")
    context_bytes += len(agg.stdout)

    report_out = sandbox.run_command("sh", args=["-c", "cat /workspace/data/report.json"], timeout=15)
    context_bytes += len(report_out.stdout)
    return {
        "columns": meta["columns"],
        "row_count": meta["rows"],
        "report": json.loads(report_out.stdout),
        "report_json": report_out.stdout,
        "dataset_bytes": dataset_bytes,
        "context_bytes": context_bytes,
        "seconds": time.time() - started,
    }


def render_ledger(r):
    return "\n".join([
        f"dataset: {r['row_count']:,} rows, {r['dataset_bytes'] / 1e6:.1f}MB — generated inside the machine, never transferred",
        f"context: {r['context_bytes'] / 1e3:.1f}KB total — schema probe + aggregates + final report",
        f"compression: {r['dataset_bytes'] / r['context_bytes']:.0f}x — what a context window would have paid vs what it did",
        f"columns: {', '.join(r['columns'])}",
        f"analysis time: {r['seconds']:.1f}s including machine creation",
    ])


def prepare_dataset(sandbox, rows):
    """Generate the dataset inside one machine — the expensive step, paid once.
    Returns (metadata, dataset_bytes). The analysis scripts travel with the
    machine, so forked lanes inherit them byte-identically."""
    sandbox.run_command("sh", args=["-c", "mkdir -p /workspace/data"], timeout=15)
    sandbox.file.write("/workspace/data/generate.py", GENERATOR)
    sandbox.file.write("/workspace/data/probe.py", PROBE)
    sandbox.file.write("/workspace/data/analyze.py", ANALYZE)
    sandbox.file.write("/workspace/data/dim_analyze.py", DIM_ANALYZE)
    gen = sandbox.run_command("python3", args=["/workspace/data/generate.py", str(rows)], timeout=300)
    if not gen.success:
        raise RuntimeError(f"generation failed: {gen.stderr[-300:]}")
    size = sandbox.run_command("sh", args=["-c", "stat -c%s /workspace/data/events.csv"], timeout=15)
    probe = sandbox.run_command("python3", args=["/workspace/data/probe.py"], timeout=60)
    if not probe.success:
        raise RuntimeError(f"probe failed: {probe.stderr[-300:]}")
    return json.loads(probe.stdout), int(size.stdout.strip())


def lane_analysis(sandbox, dimension):
    """One fork lane: hash the inherited dataset, compute one dimensional
    breakdown. The hash is the attribution proof — forked lanes must see
    byte-identical input. Only aggregates ever leave the machine."""
    sandbox.file.write("/workspace/data/dimension.txt", dimension)
    hash_out = sandbox.run_command("sh", args=["-c", "sha256sum /workspace/data/events.csv | cut -d' ' -f1"], timeout=60)
    run = sandbox.run_command("python3", args=["/workspace/data/dim_analyze.py"], timeout=300)
    if not run.success:
        raise RuntimeError(f"lane {dimension} failed: {run.stderr[-300:]}")
    report_out = sandbox.run_command("sh", args=["-c", "cat /workspace/data/dim_report.json"], timeout=15)
    report = json.loads(report_out.stdout)
    report["dataset_sha256"] = hash_out.stdout.strip()
    report["context_bytes"] = len(run.stdout) + len(report_out.stdout)
    return report


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    args = parse_args(sys.argv[1:])
    gx = gravixlayer.GravixLayer()
    started = time.time()
    base = gx.runtime.create(template="base-small")
    lanes = [base]
    try:
        print(f"generating {args['rows']:,} rows inside one machine — once…")
        meta, dataset_bytes = prepare_dataset(base, args["rows"])
        print("forking analysis lanes — byte-identical dataset copies…")
        dimensions = ["region", "month", "region+month"]
        if len(dimensions) > 1:
            resp = gx.runtime.fork(base.runtime_id, count=len(dimensions) - 1)
            for child in resp.children:
                if getattr(child, "_client", None) is None:
                    child._client = client_bind(gx)
                lanes.append(child)
        with ThreadPoolExecutor(max_workers=len(lanes)) as pool:
            reports = list(pool.map(lambda ld: lane_analysis(ld[0], ld[1]), zip(lanes, dimensions)))

        hashes = {r["dataset_sha256"] for r in reports}
        context_bytes = sum(r["context_bytes"] for r in reports)
        print()
        print(f"dataset: {meta['rows']:,} rows, {dataset_bytes / 1e6:.1f}MB — generated once, never transferred")
        print(f"lanes: {len(reports)} fork-identical analysis lanes, dataset sha256 {'IDENTICAL across all lanes' if len(hashes) == 1 else 'MISMATCH — attribution broken'}: {reports[0]['dataset_sha256'][:16]}…")
        for r in reports:
            top = list(r["breakdown"].items())[:3]
            print(f"  {r['dimension']}: {len(r['breakdown'])} groups, top: " + ", ".join(f"{k} ${v:,.0f}" for k, v in top))
        print(f"context: {context_bytes / 1e3:.1f}KB total across all lanes — compression {dataset_bytes / max(context_bytes, 1):.0f}x")
        print(f"wall-clock: {time.time() - started:.1f}s — generation once, dimensions in parallel")
        return 0 if len(hashes) == 1 and len(reports) == len(dimensions) else 1
    finally:
        for lane in lanes:
            try:
                lane.kill()
            except Exception:
                pass


def client_bind(gx):
    """The verified fork contract: children need their client binding."""
    return gx.runtime.client


if __name__ == "__main__":
    sys.exit(main())
