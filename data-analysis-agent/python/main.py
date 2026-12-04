#!/usr/bin/env python3
"""Data analysis beyond the context window — the agent never reads the
dataset; it writes code against it, and only computed results come back.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    python3 main.py                analyze 200k sales rows through 4KB of context
"""
import json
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


def main():
    import os
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        raise SystemExit("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
    import gravixlayer

    args = parse_args(sys.argv[1:])
    gx = gravixlayer.GravixLayer()
    sandbox = gx.runtime.create(template="base-small")
    try:
        print(f"generating {args['rows']:,} rows inside the machine…")
        r = analyze(sandbox, args["rows"])
        print("\n" + render_ledger(r))
        print("\nreport excerpt:", json.dumps(r["report"])[:240])
        return 0
    finally:
        try:
            sandbox.kill()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
