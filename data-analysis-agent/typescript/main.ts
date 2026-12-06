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


export const DIM_ANALYZE = `import csv, json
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
`;

export interface LaneReport {
  dimension: string;
  rows: number;
  breakdown: Record<string, number>;
  datasetSha256: string;
  contextBytes: number;
}

/** Generate the dataset inside one machine — the expensive step, paid once.
 *  The analysis scripts travel with the machine, so forked lanes inherit
 *  them byte-identically. */
export async function prepareDataset(sandbox: RuntimeLike, rows: number): Promise<{ meta: { rows: number; columns: string[] }; datasetBytes: number }> {
  await sandbox.runCmd("sh", { args: ["-c", "mkdir -p /workspace/data"], timeout: 15 });
  await sandbox.file.write("/workspace/data/generate.py", GENERATOR);
  await sandbox.file.write("/workspace/data/probe.py", PROBE);
  await sandbox.file.write("/workspace/data/analyze.py", ANALYZE);
  await sandbox.file.write("/workspace/data/dim_analyze.py", DIM_ANALYZE);
  const gen = await sandbox.runCmd("python3", { args: ["/workspace/data/generate.py", String(rows)], timeout: 300 });
  if (!gen.success) throw new Error(`generation failed: ${gen.stderr.slice(-300)}`);
  const size = await sandbox.runCmd("sh", { args: ["-c", "stat -c%s /workspace/data/events.csv"], timeout: 15 });
  const probe = await sandbox.runCmd("python3", { args: ["/workspace/data/probe.py"], timeout: 60 });
  if (!probe.success) throw new Error(`probe failed: ${probe.stderr.slice(-300)}`);
  return { meta: JSON.parse(probe.stdout), datasetBytes: Number.parseInt(size.stdout.trim(), 10) };
}

/** One fork lane: hash the inherited dataset, compute one dimensional
 *  breakdown. The hash is the attribution proof — forked lanes must see
 *  byte-identical input. Only aggregates ever leave the machine. */
export async function laneAnalysis(sandbox: RuntimeLike, dimension: string): Promise<LaneReport> {
  await sandbox.file.write("/workspace/data/dimension.txt", dimension);
  const hashOut = await sandbox.runCmd("sh", { args: ["-c", "sha256sum /workspace/data/events.csv | cut -d' ' -f1"], timeout: 60 });
  const run = await sandbox.runCmd("python3", { args: ["/workspace/data/dim_analyze.py"], timeout: 300 });
  if (!run.success) throw new Error(`lane ${dimension} failed: ${run.stderr.slice(-300)}`);
  const reportOut = await sandbox.runCmd("sh", { args: ["-c", "cat /workspace/data/dim_report.json"], timeout: 15 });
  const report = JSON.parse(reportOut.stdout);
  report.datasetSha256 = hashOut.stdout.trim();
  report.contextBytes = run.stdout.length + reportOut.stdout.length;
  return report as LaneReport;
}

export function renderLaneLedger(meta: { rows: number }, datasetBytes: number, reports: LaneReport[], wallSeconds: number): string {
  const hashes = new Set(reports.map((r) => r.datasetSha256));
  const contextBytes = reports.reduce((a, r) => a + r.contextBytes, 0);
  const lines = [
    `dataset: ${meta.rows.toLocaleString()} rows, ${(datasetBytes / 1e6).toFixed(1)}MB — generated once, never transferred`,
    `lanes: ${reports.length} fork-identical analysis lanes, dataset sha256 ${hashes.size === 1 ? "IDENTICAL across all lanes" : "MISMATCH — attribution broken"}: ${reports[0].datasetSha256.slice(0, 16)}…`,
    ...reports.map((r) => {
      const top = Object.entries(r.breakdown).slice(0, 3).map(([k, v]) => `${k} $${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`).join(", ");
      return `  ${r.dimension}: ${Object.keys(r.breakdown).length} groups, top: ${top}`;
    }),
    `context: ${(contextBytes / 1e3).toFixed(1)}KB total across all lanes — compression ${(datasetBytes / Math.max(contextBytes, 1)).toFixed(0)}x`,
    `wall-clock: ${wallSeconds.toFixed(1)}s — generation once, dimensions in parallel`,
  ];
  return lines.join("\n");
}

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
