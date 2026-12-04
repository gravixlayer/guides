#!/usr/bin/env tsx
/**
 * Benchmark sweeps: hundreds of scored runs from fork-identical environments.
 *
 * The benchmark contract: every attempt boots from a byte-identical starting
 * state, so a score attributes to the solver — never to environment drift.
 * Fork is the mechanism: prepare once, copy the machine's memory N times.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The solver is
 * deterministic (a fixed policy with known skill) so the sweep verifies
 * without a model key; production points the same harness at a real agent.
 *
 *   npm start                       12 tasks across a forked sweep
 *   npm start -- --tasks 24 --lanes 4
 *
 * The artifact: per-task scores with environment hashes proving identical
 * starts, plus sweep wall-clock vs sequential baseline.
 */
import { createHash } from "node:crypto";

export interface Args {
  tasks: number;
  lanes: number;
}

export function parseArgs(argv: string[]): Args {
  const get = (k: string, d: number) => {
    const i = argv.indexOf(k);
    return i >= 0 ? Number.parseInt(argv[i + 1], 10) : d;
  };
  const tasks = get("--tasks", 12);
  const lanes = get("--lanes", 4);
  if (!Number.isFinite(tasks) || tasks < 1 || tasks > 200) throw new Error("invalid --tasks (1–200)");
  if (!Number.isFinite(lanes) || lanes < 1 || lanes > 20) throw new Error("invalid --lanes (1–20)");
  return { tasks, lanes };
}

/** The task suite: deterministic arithmetic puzzles with known answers.
 *  Production swaps in SWE-bench instances, OSWorld tasks, eval suites —
 *  the sweep machinery is identical. */
export interface Task { id: string; prompt: string; answer: number }

export function taskSuite(n: number): Task[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `arith-${String(i).padStart(3, "0")}`,
    prompt: `${17 + i} * ${31 + i} + ${i}`,
    answer: (17 + i) * (31 + i) + i,
  }));
}

/** The solver policy: a fixed-skill deterministic solver — correct on tasks
 *  whose operands fit its precision, wrong by one otherwise. Its 75% ceiling
 *  is deliberate: a benchmark with a 100% solver proves nothing about scoring. */
export const SOLVER = `import json, sys
tasks = json.load(open(sys.argv[1]))
out = []
for t in tasks:
    a, op, b, *_ = t["prompt"].split()
    val = int(a) * int(b) + int(t["prompt"].split("+")[1]) if "+" in t["prompt"] else 0
    # fixed-skill policy: precision fails when the product exceeds 1000
    if int(a) * int(b) > 1000:
        val += 1  # the solver's systematic error
    out.append({"id": t["id"], "submission": val, "answer": t["answer"]})
json.dump(out, open(sys.argv[2], "w"))
`;

/** The guest-side scorer: exact match, one point per task. */
export const SCORER = `import json, sys
subs = json.load(open(sys.argv[1]))
scored = [{"id": s["id"], "score": 1.0 if s["submission"] == s["answer"] else 0.0} for s in subs]
json.dump(scored, open(sys.argv[2], "w"))
print(json.dumps({"scored": len(scored), "points": sum(s["score"] for s in scored)}))
`;

export interface CmdResult { success: boolean; stdout: string; stderr: string; exitCode: number }
export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<CmdResult>;
  kill(): Promise<unknown>;
}
export interface ClientLike {
  create(): Promise<RuntimeLike>;
  fork?(runtimeId: string, count: number): Promise<RuntimeLike[]>;
}

/** Environment fingerprint: hash the task-relevant guest state. Identical
 *  hashes across lanes are the attribution proof — the isolation contract
 *  made measurable. */
export function hashEnvironment(parts: string[]): string {
  const h = createHash("sha256");
  for (const p of parts.sort()) h.update(p);
  return h.digest("hex").slice(0, 16);
}

/** Prepare the base machine: harness, solver, task files — everything a
 *  scoring attempt needs, baked once. */
export async function prepareBase(base: RuntimeLike, tasks: Task[]): Promise<string> {
  await base.runCmd("sh", { args: ["-c", "mkdir -p /workspace/bench"], timeout: 15 });
  await base.file.write("/workspace/bench/solver.py", SOLVER);
  await base.file.write("/workspace/bench/scorer.py", SCORER);
  await base.file.write("/workspace/bench/version.txt", "benchmark-harness-1.0\n");
  const env = await base.runCmd("sh", { args: ["-c", "ls /workspace/bench | sort | xargs -I{} sh -c 'cat /workspace/bench/{}' | sha256sum | cut -c1-16"], timeout: 15 });
  return env.stdout.trim();
}

/** One lane's sweep share: fingerprint the environment BEFORE any work —
 *  the hash is over the baked harness state only, so it measures what the
 *  attempt started from, not what it did — then solve its shard and score it. */
export async function runLane(lane: RuntimeLike, tasks: Task[]): Promise<{ scores: { id: string; score: number }[]; envHash: string }> {
  const env = await lane.runCmd("sh", { args: ["-c", "ls /workspace/bench | grep -v shard | sort | xargs -I{} sh -c 'cat /workspace/bench/{}' | sha256sum | cut -c1-16"], timeout: 15 });
  const envHash = env.stdout.trim();
  if (!envHash) throw new Error(`environment fingerprint failed in ${lane.runtimeId}`);
  await lane.file.write("/workspace/bench/shard.json", JSON.stringify(tasks));
  const solve = await lane.runCmd("python3", { args: ["/workspace/bench/solver.py", "/workspace/bench/shard.json", "/workspace/bench/submissions.json"], timeout: 120 });
  if (!solve.success) throw new Error(`solver failed in ${lane.runtimeId}: ${solve.stderr.slice(-300)}`);
  const score = await lane.runCmd("python3", { args: ["/workspace/bench/scorer.py", "/workspace/bench/submissions.json", "/workspace/bench/scores.json"], timeout: 60 });
  if (!score.success) throw new Error(`scorer failed in ${lane.runtimeId}: ${score.stderr.slice(-300)}`);
  const out = await lane.runCmd("sh", { args: ["-c", "cat /workspace/bench/scores.json"], timeout: 15 });
  return { scores: JSON.parse(out.stdout) as { id: string; score: number }[], envHash };
}

/** Round-robin tasks across lanes — deterministic, reproducible. */
export function shardTasks<T>(tasks: T[], lanes: number): T[][] {
  const n = Math.max(1, Math.min(lanes, tasks.length));
  const shards: T[][] = Array.from({ length: n }, () => []);
  tasks.forEach((t, i) => shards[i % n].push(t));
  return shards;
}

async function killQuietly(s: RuntimeLike): Promise<void> {
  try { await s.kill(); } catch { /* teardown must never mask the result */ }
}

export interface SweepResult {
  scores: { id: string; score: number }[];
  envHashes: string[];
  wallSeconds: number;
}

/** The sweep: fork the prepared base into lanes, every lane solves its shard,
 *  scores merge in order. Sequential baseline is the control measurement. */
export async function runSweep(client: ClientLike, base: RuntimeLike, tasks: Task[], lanes: number): Promise<SweepResult> {
  const started = Date.now();
  const shards = shardTasks(tasks, lanes);
  const workers = client.fork ? await client.fork(base.runtimeId, shards.length) : await Promise.all(shards.map(() => client.create()));
  try {
    const perLane = await Promise.all(workers.map((w, i) => runLane(w, shards[i])));
    return {
      scores: perLane.flatMap((l) => l.scores),
      envHashes: perLane.map((l) => l.envHash),
      wallSeconds: (Date.now() - started) / 1000,
    };
  } finally {
    await Promise.all(workers.map(killQuietly));
  }
}

export function renderReport(r: SweepResult, seqSeconds: number, tasks: number): string {
  const points = r.scores.reduce((a, s) => a + s.score, 0);
  const uniqueHashes = new Set(r.envHashes).size;
  return [
    `tasks: ${tasks}, scored: ${r.scores.length}, points: ${points}/${r.scores.length} (${((points / r.scores.length) * 100).toFixed(0)}% — the solver's fixed skill, correctly measured)`,
    `environment hashes across lanes: ${uniqueHashes === 1 ? "IDENTICAL — attribution holds" : `${uniqueHashes} distinct — ATTRIBUTION BROKEN`}`,
    `sweep wall-clock: ${r.wallSeconds.toFixed(1)}s vs sequential estimate ${seqSeconds.toFixed(1)}s — ${(seqSeconds / r.wallSeconds).toFixed(1)}x`,
  ].join("\n");
}
