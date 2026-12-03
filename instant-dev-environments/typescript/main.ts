#!/usr/bin/env tsx
/**
 * Instant dev environments from snapshots — boot once, snapshot warm,
 * measure cold-vs-warm startup.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start                    3 cold boots vs 3 warm restores, median table
 *   npm start -- --iterations 5
 *
 * The artifact is the comparison table: time from create() to the dev server
 * actually answering HTTP, cold vs warm.
 */
import { GravixLayer } from "gravixlayer";

const TEMPLATE = process.env.GUIDE_TEMPLATE ?? "base-large";
const WORKDIR = "/workspace/dev";
const SNAP_NAME = `devwarm-${process.pid}`;

export interface Args {
  iterations: number;
}

export function parseArgs(argv: string[]): Args {
  const i = argv.indexOf("--iterations");
  const n = i >= 0 ? Number.parseInt(argv[i + 1], 10) : 3;
  if (!Number.isFinite(n) || n < 1 || n > 20) throw new Error("invalid --iterations");
  return { iterations: n };
}

/** A dev server with a dependency chain — realistic, not a toy http.server. */
export const SERVER = `from flask import Flask, jsonify
import numpy
app = Flask(__name__)

@app.route("/")
def index():
    return jsonify({"status": "ready", "numpy": numpy.__version__})

app.run(host="0.0.0.0", port=8000)
`;

export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<{ success: boolean; stdout: string; stderr: string; exitCode: number }>;
  kill(): Promise<unknown>;
}

export interface ClientLike {
  create(opts?: { snapshot?: string }): Promise<RuntimeLike>;
  createSnapshot(runtimeId: string, name: string, opts?: { kind?: string }): Promise<unknown>;
  deleteSnapshot(name: string): Promise<unknown>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Install deps, write the server, launch it — the cold-boot ritual. */
export async function prepareCold(sandbox: RuntimeLike): Promise<void> {
  const deps = await sandbox.runCmd("sh", { args: ["-c", "pip install --quiet flask numpy 2>&1 | tail -1; echo done"], timeout: 300 });
  if (!deps.success) throw new Error(`dependency install failed: ${deps.stderr.slice(-300)}`);
  await sandbox.file.write(`${WORKDIR}/server.py`, SERVER);
  const launch = await sandbox.runCmd("sh", { args: ["-c", `cd ${WORKDIR} && nohup python3 server.py > server.log 2>&1 & echo launched`], timeout: 30 });
  if (!launch.success) throw new Error(`server launch failed: ${launch.stderr.slice(-300)}`);
}

/** Poll inside the guest until the server answers — readiness is serving, not booting. */
export async function awaitReady(sandbox: RuntimeLike, budgetMs = 60000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const probe = await sandbox.runCmd("sh", { args: ["-c", "curl -sf -m 2 http://127.0.0.1:8000/ >/dev/null 2>&1 && echo ready || echo waiting"], timeout: 15 });
    if (probe.stdout.includes("ready")) return;
    if (Date.now() > deadline) throw new Error("server never became ready");
    await sleep(500);
  }
}

async function killQuietly(sandbox: RuntimeLike): Promise<void> {
  try {
    await sandbox.kill();
  } catch (e) {
    console.error(`cleanup failure: ${sandbox.runtimeId}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Cold boot: fresh machine, full install, start server, wait for serving. */
export async function measureCold(client: ClientLike): Promise<number> {
  const started = Date.now();
  const sandbox = await client.create();
  try {
    await prepareCold(sandbox);
    await awaitReady(sandbox);
    return Date.now() - started;
  } finally {
    await killQuietly(sandbox);
  }
}

/** Warm boot: restore the snapshot — server is already running in memory. */
export async function measureWarm(client: ClientLike, snapshot: string): Promise<number> {
  const started = Date.now();
  const sandbox = await client.create({ snapshot });
  try {
    await awaitReady(sandbox);
    return Date.now() - started;
  } finally {
    await killQuietly(sandbox);
  }
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export function renderTable(cold: number[], warm: number[]): string {
  const cm = median(cold);
  const wm = median(warm);
  const fmt = (xs: number[]) => xs.map((x) => `${(x / 1000).toFixed(1)}s`).join(" ");
  return [
    `cold boots (${cold.length}):  ${fmt(cold)}  → median ${(cm / 1000).toFixed(1)}s`,
    `warm boots (${warm.length}):  ${fmt(warm)}  → median ${(wm / 1000).toFixed(1)}s`,
    `speedup at median: ${(cm / wm).toFixed(1)}x`,
  ].join("\n");
}

export async function run(client: ClientLike, a: Args): Promise<{ cold: number[]; warm: number[] }> {
  // bake the warm snapshot once: full cold prepare, then capture with memory —
  // the server process is frozen mid-serve, not merely the files
  console.log("baking snapshot: cold prepare, then hot capture with the server running…");
  const baker = await client.create();
  try {
    await prepareCold(baker);
    await awaitReady(baker);
    await client.createSnapshot(baker.runtimeId, SNAP_NAME, { kind: "hot" });
  } finally {
    await killQuietly(baker);
  }

  const cold: number[] = [];
  const warm: number[] = [];
  try {
    for (let i = 0; i < a.iterations; i++) {
      const c = await measureCold(client);
      cold.push(c);
      console.log(`cold boot ${i + 1}: ${(c / 1000).toFixed(1)}s`);
    }
    for (let i = 0; i < a.iterations; i++) {
      const w = await measureWarm(client, SNAP_NAME);
      warm.push(w);
      console.log(`warm boot ${i + 1}: ${(w / 1000).toFixed(1)}s`);
    }
  } finally {
    try {
      await client.deleteSnapshot(SNAP_NAME);
    } catch (e) {
      console.error(`snapshot cleanup failure: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { cold, warm };
}

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const client: ClientLike = {
    create: async (opts) => (await gx.runtime.create(opts?.snapshot ? { snapshot: opts.snapshot } : { template: TEMPLATE })) as unknown as RuntimeLike,
    createSnapshot: async (id, name, opts) => gx.snapshots.create(id, name, opts as { kind?: "hot" | "cold" }),
    deleteSnapshot: async (name) => gx.snapshots.delete(name),
  };
  const { cold, warm } = await run(client, a);
  console.log("\n" + renderTable(cold, warm));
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
