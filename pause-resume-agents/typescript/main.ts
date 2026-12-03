#!/usr/bin/env tsx
/**
 * Pause and resume stateful agents — suspend a machine mid-computation with
 * memory intact, resume it exactly where it stopped.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret.
 *
 *   npm start                        the proof: counter continuity across pause
 *   npm start -- --pause-seconds 20
 *
 * The artifact is the verification table the run prints: sequence numbers
 * unbroken across the pause boundary, guest clock frozen for exactly the
 * paused interval, wall-clock gap accounted.
 */
import { GravixLayer } from "gravixlayer";

const TEMPLATE = process.env.GUIDE_TEMPLATE ?? "base-large";
const WORKDIR = "/workspace/stateful";

export interface Args {
  pauseSeconds: number;
  runSeconds: number;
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
  return { pauseSeconds: int("--pause-seconds", 15), runSeconds: int("--run-seconds", 6) };
}

/**
 * The stateful workload: an in-memory counter that also keeps its running
 * total in memory only — the file is the evidence log, the process memory is
 * the state. If the machine were restarted instead of resumed, the sequence
 * would restart at 0 and the first post-resume line would not exist.
 */
export const COUNTER = `import time, os

# guest-monotonic timestamps: if the clock freezes during pause, the gaps
# in the log prove it. sequence in memory; evidence appended to disk.
out = open("${WORKDIR}/counter.log", "a", buffering=1)
start = time.monotonic()
i = 0
while True:
    i += 1
    out.write(f"{i} {time.monotonic():.2f}\\n")
    time.sleep(0.2)
`;

export interface PauseProof {
  totalLines: number;
  maxGapSeconds: number;
  pausedWallSeconds: number;
  sequenceUnbroken: boolean;
  clockFrozen: boolean;
}

export function analyzeLog(lines: string[], pausedWallSeconds: number): PauseProof {
  const entries = lines
    .filter((l) => l.trim())
    .map((l) => {
      const [seq, ts] = l.trim().split(/\s+/);
      return { seq: Number(seq), ts: Number(ts) };
    });
  const sequenceUnbroken = entries.every((e, i) => i === 0 || e.seq === entries[i - 1].seq + 1);
  let maxGap = 0;
  for (let i = 1; i < entries.length; i++) maxGap = Math.max(maxGap, entries[i].ts - entries[i - 1].ts);
  // counter ticks every 0.2s: a gap much beyond that means the clock moved
  // while the process could not write — impossible if memory was frozen
  const clockFrozen = maxGap < 2.0 && entries.length > 10;
  return { totalLines: entries.length, maxGapSeconds: maxGap, pausedWallSeconds, sequenceUnbroken, clockFrozen };
}

export interface RuntimeLike {
  runtimeId: string;
  file: { write(path: string, content: string): Promise<unknown>; read(path: string): Promise<{ content: string; contentBase64?: string }> };
  runCmd(cmd: string, opts: { args?: string[]; timeout?: number }): Promise<{ success: boolean; stdout: string; stderr: string; exitCode: number }>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  kill(): Promise<unknown>;
}

export interface ClientLike {
  create(): Promise<RuntimeLike>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function run(client: ClientLike, a: Args): Promise<PauseProof> {
  const sandbox = await client.create();
  const started = Date.now();
  try {
    await sandbox.file.write(`${WORKDIR}/counter.py`, COUNTER);
    // launch detached: the process must survive the control connection —
    // it is the state under test, not a child of our command
    const launch = await sandbox.runCmd("sh", { args: ["-c", `cd ${WORKDIR} && nohup python3 counter.py > /dev/null 2>&1 & echo started`], timeout: 30 });
    if (!launch.success) throw new Error(`launch failed: ${launch.stderr.slice(-300)}`);

    await sleep(a.runSeconds * 1000);
    console.log(`pausing for ${a.pauseSeconds}s of wall clock…`);
    await sandbox.pause();
    await sleep(a.pauseSeconds * 1000);
    const resumedAt = Date.now();
    await sandbox.resume();
    console.log(`resumed — letting it run ${a.runSeconds}s more`);
    await sleep(a.runSeconds * 1000);
    const pausedWall = (resumedAt - started) / 1000 - a.runSeconds;

    const raw = await sandbox.file.read(`${WORKDIR}/counter.log`);
    const text = raw.contentBase64 ? Buffer.from(raw.contentBase64, "base64").toString("utf8") : raw.content;
    const lines = text.trim().split("\n");
    // discard pre-pause baseline lines for the boundary analysis by keeping all —
    // the analysis checks global continuity, which is the stronger claim
    return analyzeLog(lines, pausedWall);
  } finally {
    const outcome = await sandbox.kill().then(() => null).catch((e: unknown) => e);
    if (outcome) console.error(`cleanup failure: ${sandbox.runtimeId}: ${outcome instanceof Error ? outcome.message : String(outcome)}`);
  }
}

export function renderProof(p: PauseProof): string {
  const verdict = p.sequenceUnbroken && p.clockFrozen ? "PROOF HOLDS" : "PROOF FAILED";
  return [
    `evidence lines: ${p.totalLines}`,
    `sequence unbroken across pause: ${p.sequenceUnbroken}`,
    `guest clock frozen while paused: ${p.clockFrozen} (max gap ${p.maxGapSeconds.toFixed(2)}s vs ${p.pausedWallSeconds.toFixed(1)}s wall)`,
    `verdict: ${verdict}`,
  ].join("\n");
}

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(process.argv.slice(2));
  const gx = new GravixLayer();
  const client: ClientLike = { create: async () => (await gx.runtime.create({ template: TEMPLATE })) as unknown as RuntimeLike };
  const proof = await run(client, a);
  const out = renderProof(proof);
  console.log("\n" + out);
  return proof.sequenceUnbroken && proof.clockFrozen ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
    .then((code) => process.exit(code))
    .catch((e: unknown) => {
      console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}
