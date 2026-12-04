#!/usr/bin/env tsx
/**
 * Parallel agent execution — fork one prepared runtime into identical workers.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start                          scaling sweep: 8 shards over 1, 2, 4, 8 workers
 *   npm start -- --shards 16 --fanout 1,2,4,8 --rounds 50000
 *
 * The measured artifact is the scaling table the run prints: identical total
 * work at increasing fan-out, wall-clock per configuration.
 */
import { GravixLayer } from "gravixlayer";

const TEMPLATE = process.env.GUIDE_TEMPLATE ?? "base-large";
const WORKDIR = "/workspace/job";

export interface Args {
  shards: number;
  fanout: number[];
  rounds: number;
}

export function parseArgs(argv: string[]): Args {
  const get = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const int = (k: string, d: number) => {
    const v = get(k);
    if (v === undefined) return d;
    const n = Number.parseInt(v, 10);
    if (!Number.isFinite(n) || n < 1) throw new Error(`invalid ${k}`);
    return n;
  };
  const fanout = (get("--fanout") ?? "1,2,5,10").split(",").map((s) => {
    const n = Number.parseInt(s.trim(), 10);
    if (!Number.isFinite(n) || n < 1 || n > 10) throw new Error(`invalid --fanout entry: ${s} — this guide caps fan-out at 10`);
    return n;
  });
  return { shards: int("--shards", 10), fanout, rounds: int("--rounds", 50000) };
}

/** Deterministic per-document CPU work, identical across workers and runs. */
export const PROCESSOR = `import sys, hashlib, json

# fixed-cost CPU work: hash-chaining — the measurement is the parallelism,
# not input noise. args: shard paths..., rounds last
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
`;

export function shardManifest(shards: number): Record<string, string> {
  const files: Record<string, string> = {};
  for (let i = 0; i < shards; i++) {
    const lines = Array.from({ length: 400 }, (_, j) => `shard-${i} line ${j}: event op=${j % 7} latency_ms=${(j * 37) % 211}`);
    files[`shard-${i}.log`] = lines.join("\n") + "\n";
  }
  return files;
}

export interface ScalingRow {
  workers: number;
  wallMs: number;
  shardsProcessed: number;
  lines: number;
}

export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; workingDir?: string; timeout?: number }): Promise<{ success: boolean; stdout: string; stderr: string; exitCode: number }>;
  fork(opts?: { count?: number }): Promise<{ children: unknown[] }>;
  kill(): Promise<unknown>;
}

export interface ClientLike {
  create(): Promise<RuntimeLike>;
  connect(runtimeId: string): Promise<RuntimeLike>;
}

/** Partition shard indices into n round-robin groups — deterministic, lossless. */
export function partition(shards: number, n: number): number[][] {
  const groups: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < shards; i++) groups[i % n].push(i);
  return groups.filter((g) => g.length > 0);
}

async function runConfiguration(client: ClientLike, files: Record<string, string>, workers: number, rounds: number): Promise<ScalingRow> {
  const parent = await client.create();
  const children: RuntimeLike[] = [];
  const started = Date.now();
  try {
    await Promise.all(Object.entries({ "process.py": PROCESSOR, ...files }).map(([name, content]) => parent.file.write(`${WORKDIR}/${name}`, content)));

    let pool: RuntimeLike[];
    if (workers === 1) {
      pool = [parent];
    } else {
      // fork copies the machine byte-for-byte — dataset and processor included,
      // nothing is re-uploaded. children arrive as infos; connect binds handles.
      const response = await parent.fork({ count: workers - 1 });
      const infos = response.children.filter((c): c is { runtimeId: string } => typeof (c as { runtimeId?: string }).runtimeId === "string");
      const failures = response.children.length - infos.length;
      if (failures) throw new Error(`${failures} of ${workers - 1} forks failed: ${JSON.stringify(response.children)}`);
      children.push(...(await Promise.all(infos.map((info) => client.connect(info.runtimeId)))));
      pool = [parent, ...children];
    }

    const groups = partition(Object.keys(files).length, pool.length);
    const results = await Promise.all(
      groups.map(async (shardIdxs, w) => {
        const paths = shardIdxs.map((i) => `${WORKDIR}/shard-${i}.log`);
        const r = await pool[w].runCmd("python3", { args: [`${WORKDIR}/process.py`, ...paths, String(rounds)], timeout: 600 });
        if (!r.success) throw new Error(`worker ${w} failed (exit ${r.exitCode}): ${r.stderr.slice(-400)}`);
        return JSON.parse(r.stdout.trim().split("\n").pop()!) as { processed: number; lines: number };
      }),
    );
    return {
      workers: pool.length,
      wallMs: Date.now() - started,
      shardsProcessed: results.reduce((a, r) => a + r.processed, 0),
      lines: results.reduce((a, r) => a + r.lines, 0),
    };
  } finally {
    // destruction is part of the contract: failures are reported, never
    // swallowed — a leaked machine is an operator-visible event, not silence
    const targets = [...children, parent];
    const outcomes = await Promise.allSettled(targets.map((t) => t.kill()));
    outcomes.forEach((o, i) => {
      if (o.status === "rejected") console.error(`cleanup failure: ${targets[i].runtimeId}: ${o.reason instanceof Error ? o.reason.message : String(o.reason)}`);
    });
  }
}

export async function run(client: ClientLike, a: Args): Promise<ScalingRow[]> {
  const files = shardManifest(a.shards);
  const rows: ScalingRow[] = [];
  for (const workers of a.fanout) {
    if (workers > a.shards) continue;
    console.log(`fan-out ${workers}: prepare once, fork ${workers - 1}, process ${a.shards} shards…`);
    const row = await runConfiguration(client, files, workers, a.rounds);
    rows.push(row);
    console.log(`fan-out ${row.workers}: ${row.shardsProcessed} shards, ${row.lines} lines in ${(row.wallMs / 1000).toFixed(1)}s`);
  }
  return rows;
}

export function renderTable(rows: ScalingRow[]): string {
  const base = rows.find((r) => r.workers === 1)?.wallMs ?? rows[0]?.wallMs ?? 1;
  // fixed-width columns: every cell padded to its header width — the table
  // must align in any monospace rendering, artifact or docs embed
  const cols = [
    { head: "workers", width: 7, cell: (r: ScalingRow) => String(r.workers) },
    { head: "wall-clock", width: 10, cell: (r: ScalingRow) => `${(r.wallMs / 1000).toFixed(1)}s` },
    { head: "speedup", width: 7, cell: (r: ScalingRow) => `${(base / r.wallMs).toFixed(2)}x` },
    { head: "shards", width: 6, cell: (r: ScalingRow) => String(r.shardsProcessed) },
    { head: "lines", width: 5, cell: (r: ScalingRow) => String(r.lines) },
  ];
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(cols[i].width)).join(" | ");
  const out = [line(cols.map((c) => c.head)), cols.map((c) => "-".repeat(c.width)).join("-+-")];
  for (const r of rows) out.push(line(cols.map((c) => c.cell(r))));
  return out.join("\n");
}

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const client: ClientLike = {
    create: async () => (await gx.runtime.create({ template: TEMPLATE })) as unknown as RuntimeLike,
    connect: async (id) => (await gx.runtime.connect(id)) as unknown as RuntimeLike,
  };
  const rows = await run(client, a);
  console.log("\n" + renderTable(rows));
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
    .then((code) => process.exit(code))
    .catch((e: unknown) => {
      console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}
