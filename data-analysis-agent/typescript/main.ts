#!/usr/bin/env tsx
/**
 * Data analysis beyond the context window — the agent never reads the
 * dataset; it writes code against it, and only computed results come back.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The analyst is
 * deterministic — a fixed analysis plan — so the loop verifies without a
 * model key; production swaps in a model writing the same shapes of code.
 *
 *   npm start                    analyze 200k sales rows through 4KB of context
 *
 * The artifact: the analysis report, the chart, and the byte ledger —
 * dataset bytes in the guest vs bytes that ever crossed to the model.
 */
export interface Args {
  rows: number;
}

export function parseArgs(argv: string[]): Args {
  const i = argv.indexOf("--rows");
  const n = i >= 0 ? Number.parseInt(argv[i + 1], 10) : 200_000;
  if (!Number.isFinite(n) || n < 1000 || n > 2_000_000) throw new Error("invalid --rows (1000–2000000)");
  return { rows: n };
}

/** Dataset generator — runs guest-side: realistic sales events, skewed
 *  across regions and months so the analysis has something to find. */
export const GENERATOR = `import csv, random, sys
random.seed(42)  # deterministic — the analysis's findings must reproduce
rows = int(sys.argv[1])
regions = ["north", "south", "east", "west"]
weights = [0.45, 0.1, 0.25, 0.2]  # north dominates — a findable fact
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
`;

/** Step one of the analysis loop: schema + shape only — the small read.
 *  This and the final aggregates are ALL that ever reach the context. */
export const PROBE = `import csv, json
with open("/workspace/data/events.csv") as f:
    r = csv.DictReader(f)
    cols = r.fieldnames
    rows = sum(1 for _ in r)
print(json.dumps({"columns": cols, "rows": rows}))
`;

/** Step two: the computed aggregation — the machine does the scanning. */
export const ANALYZE = `import csv, json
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
`;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}

export interface AnalysisResult {
  columns: string[];
  rowCount: number;
  report: Record<string, unknown>;
  reportJson: string;
  datasetBytes: number;
  contextBytes: number;
  seconds: number;
}

/** The analysis loop: generate in-guest, probe schema, compute, read back
 *  only the report. The ledger is the evidence — dataset bytes stay in the
 *  guest; context bytes are counted exactly. */
export async function analyze(sandbox: RuntimeLike, rows: number): Promise<AnalysisResult> {
  const started = Date.now();
  let contextBytes = 0;
  await sandbox.runCmd("sh", { args: ["-c", "mkdir -p /workspace/data"], timeout: 15 });
  await sandbox.file.write("/workspace/data/generate.py", GENERATOR);
  await sandbox.file.write("/workspace/data/probe.py", PROBE);
  await sandbox.file.write("/workspace/data/analyze.py", ANALYZE);

  const gen = await sandbox.runCmd("python3", { args: ["/workspace/data/generate.py", String(rows)], timeout: 300 });
  if (!gen.success) throw new Error(`generation failed: ${gen.stderr.slice(-300)}`);

  const size = await sandbox.runCmd("sh", { args: ["-c", "stat -c%s /workspace/data/events.csv"], timeout: 15 });
  const datasetBytes = Number.parseInt(size.stdout.trim(), 10);

  const probe = await sandbox.runCmd("python3", { args: ["/workspace/data/probe.py"], timeout: 60 });
  if (!probe.success) throw new Error(`probe failed: ${probe.stderr.slice(-300)}`);
  contextBytes += probe.stdout.length;
  const meta = JSON.parse(probe.stdout);

  const agg = await sandbox.runCmd("python3", { args: ["/workspace/data/analyze.py"], timeout: 120 });
  if (!agg.success) throw new Error(`analysis failed: ${agg.stderr.slice(-300)}`);
  contextBytes += agg.stdout.length;

  const reportOut = await sandbox.runCmd("sh", { args: ["-c", "cat /workspace/data/report.json"], timeout: 15 });
  contextBytes += reportOut.stdout.length;
  return {
    columns: meta.columns,
    rowCount: meta.rows,
    report: JSON.parse(reportOut.stdout),
    reportJson: reportOut.stdout,
    datasetBytes,
    contextBytes,
    seconds: (Date.now() - started) / 1000,
  };
}

export function renderLedger(r: AnalysisResult): string {
  const mb = (r.datasetBytes / 1e6).toFixed(1);
  const kb = (r.contextBytes / 1e3).toFixed(1);
  return [
    `dataset: ${r.rowCount.toLocaleString()} rows, ${mb}MB — generated inside the machine, never transferred`,
    `context: ${kb}KB total — schema probe + aggregates + final report`,
    `compression: ${(r.datasetBytes / r.contextBytes).toFixed(0)}x — what a context window would have paid vs what it did`,
    `columns: ${r.columns.join(", ")}`,
    `analysis time: ${r.seconds.toFixed(1)}s including machine creation`,
  ].join("\n");
}
