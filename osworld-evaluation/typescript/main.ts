#!/usr/bin/env tsx
/**
 * Run OSWorld computer-use evaluations on Gravix Layer — end-to-end harness.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only infrastructure secret.
 * This program provisions everything else, idempotently:
 *
 *   1. clones upstream OSWorld into ./_upstream if absent
 *   2. installs the Gravix provider (our original code, ../provider/)
 *   3. installs the benchmark's Python dependencies (once, marker-cached)
 *   4. builds the `osworld` template if your project does not have it
 *   5. writes a task-selection meta file and invokes the benchmark's own
 *      run.py — tasks execute inside Gravix runtimes, scores come from the
 *      benchmark's own evaluator
 *   6. collects scores, per-task recordings, and trajectories into ../results/
 *
 * The model under test is a parameter of the benchmark, not the
 * infrastructure: OSWorld's agents read OPENAI_API_KEY / ANTHROPIC_API_KEY.
 *
 *   export GRAVIXLAYER_API_KEY=...
 *   npm install && npm start                    # 3-task smoke subset
 *   npm start -- --tasks 10 --model gpt-4o
 *   npm start -- --domain chrome --envs 4       # parallel lanes
 *   npm start -- --clean
 */
import { execFile, execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync, readdirSync, statSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { GravixLayer } from "gravixlayer";

const HERE = new URL("./", import.meta.url).pathname;
const GUIDE = new URL("../", import.meta.url).pathname;
const UPSTREAM = `${HERE}_upstream`;
const RESULTS = `${GUIDE}results`;
const OSWORLD_REPO = "https://github.com/xlang-ai/OSWorld.git";

function sh(cmd: string, cwd?: string): string {
  console.log(`+ ${cmd}`);
  return execSync(cmd, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
}

function cloneUpstream() {
  if (existsSync(`${UPSTREAM}/desktop_env`)) return console.log("upstream OSWorld: present, reusing");
  sh(`git clone --depth 1 ${OSWORLD_REPO} ${UPSTREAM}`);
  writeFileSync(`${RESULTS}/upstream_commit.txt`, sh("git rev-parse HEAD", UPSTREAM).trim() + "\n");
}

function installProvider() {
  const dest = `${UPSTREAM}/desktop_env/providers/gravix`;
  mkdirSync(dest, { recursive: true });
  cpSync(`${GUIDE}provider`, dest, { recursive: true });
  const init = `${UPSTREAM}/desktop_env/providers/__init__.py`;
  if (existsSync(init) && !readFileSync(init, "utf-8").includes("gravix"))
    appendFileSync(init, "\nfrom desktop_env.providers.gravix.provider import GravixProvider\n");
  console.log("provider installed into upstream tree");
}

function ensurePythonDeps() {
  const marker = `${UPSTREAM}/.deps_installed`;
  if (existsSync(marker)) return;
  sh(`python3 -m pip install -q -r requirements.txt`, UPSTREAM);
  sh(`python3 -m pip install -q gravixlayer`);
  writeFileSync(marker, "ok\n");
  console.log("python dependencies installed");
}

async function ensureTemplate(client: GravixLayer) {
  const name = process.env.GRAVIX_OSWORLD_TEMPLATE ?? "osworld";
  try {
    const list = (await client.templates.list()) as unknown;
    const arr = Array.isArray(list) ? list : ((list as { templates?: { name: string }[] }).templates ?? []);
    if (arr.some((t: { name: string }) => t.name === name)) return console.log(`template ${name}: exists, reusing`);
  } catch { /* listing must never block a build attempt */ }
  console.log(`template ${name}: building — the one slow step, reused permanently after`);
  sh(`python3 -m desktop_env.providers.gravix.build_template --name ${name}`, UPSTREAM);
}

/** The benchmark selects tasks through a meta file: {domain: [task_id, ...]}.
 *  We write our subset in exactly that format — no invented flags. */
export function selectTasks(all: Record<string, string[]>, limit: number, domain?: string): Record<string, string[]> {
  const sel: Record<string, string[]> = {};
  let remaining = limit;
  for (const dom of Object.keys(all).sort()) {
    if (domain && dom !== domain) continue;
    const take = all[dom].slice().sort().slice(0, remaining);
    if (take.length) sel[dom] = take;
    remaining -= take.length;
    if (remaining <= 0) break;
  }
  return sel;
}

function writeSelection(limit: number, domain?: string): Record<string, string[]> {
  const all = JSON.parse(readFileSync(`${UPSTREAM}/evaluation_examples/test_all.json`, "utf-8")) as Record<string, string[]>;
  const sel = selectTasks(all, limit, domain);
  writeFileSync(`${UPSTREAM}/evaluation_examples/gravix_subset.json`, JSON.stringify(sel, null, 2) + "\n");
  return sel;
}

/** Scores and artifacts land at
 *  <result_dir>/<action_space>/<observation_type>/<model>/<domain>/<task_id>/
 *  with result.txt (score), recording.mp4, traj.jsonl. Walk and collect. */
function collectResults(model: string): { scores: Record<string, number>; artifacts: number } {
  const root = join(RESULTS, "osworld-runs");
  const scores: Record<string, number> = {};
  let artifacts = 0;
  const videoDir = join(RESULTS, "videos");
  mkdirSync(videoDir, { recursive: true });
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (!statSync(p).isDirectory()) continue;
      if (existsSync(join(p, "result.txt"))) {
        const parts = p.split("/");
        const key = `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
        const raw = readFileSync(join(p, "result.txt"), "utf-8").trim();
        const score = parseFloat(raw);
        scores[key] = Number.isFinite(score) ? score : -1;
        if (existsSync(join(p, "recording.mp4"))) {
          copyFileSync(join(p, "recording.mp4"), join(videoDir, `${parts[parts.length - 2]}--${parts[parts.length - 1]}.mp4`));
          artifacts++;
        }
        if (existsSync(join(p, "traj.jsonl"))) {
          copyFileSync(join(p, "traj.jsonl"), join(videoDir, `${parts[parts.length - 2]}--${parts[parts.length - 1]}.traj.jsonl`));
        }
      } else walk(p);
    }
  };
  walk(root);
  return { scores, artifacts };
}

async function main() {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = process.argv.slice(2);
  const get = (k: string, d: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  if (a.includes("--clean")) { rmSync(UPSTREAM, { recursive: true, force: true }); return console.log("upstream clone removed"); }
  mkdirSync(RESULTS, { recursive: true });
  cloneUpstream();
  installProvider();
  ensurePythonDeps();
  const client = new GravixLayer();
  await ensureTemplate(client);

  const limit = a.includes("--ci") ? 1 : parseInt(get("--tasks", "3"), 10);
  const domain = get("--domain", "") || undefined;
  const model = get("--model", "gpt-4o");
  const envs = get("--envs", "1");
  const selection = writeSelection(limit, domain);
  const domains = Object.keys(selection);
  if (!domains.length) throw new Error("no tasks selected — check --domain");
  console.log(`selection: ${JSON.stringify(selection)}`);

  // Parallelism: upstream run.py is single-environment, so lanes are separate
  // processes over round-robin shards of the selection — the provider mints
  // independent local ports per runtime, so lanes never collide.
  const lanes = Math.max(1, parseInt(envs, 10));
  const flat: [string, string][] = [];
  for (const dom of domains) for (const t of selection[dom]) flat.push([dom, t]);
  const shards: Record<string, string[]>[] = Array.from({ length: Math.min(lanes, flat.length) }, () => ({}));
  flat.forEach(([dom, task], i) => {
    const shard = shards[i % shards.length];
    (shard[dom] ??= []).push(task);
  });
  await Promise.all(shards.map((shard, i) => new Promise<void>((resolve, reject) => {
    const meta = `evaluation_examples/gravix_shard_${i}.json`;
    writeFileSync(`${UPSTREAM}/${meta}`, JSON.stringify(shard, null, 2) + "\n");
    const child = execFile("python3", [
      "run.py",
      "--provider_name", "gravix",
      "--headless", "True",
      "--test_all_meta_path", meta,
      "--domain", "all",
      "--model", model,
      "--result_dir", join(RESULTS, "osworld-runs"),
    ], { cwd: UPSTREAM, env: { ...process.env, GRAVIX_OSWORLD_TEMPLATE: process.env.GRAVIX_OSWORLD_TEMPLATE ?? "osworld" } },
      (err) => (err ? reject(new Error(`lane ${i} failed: ${err.message}`)) : resolve()));
    child.stdout?.pipe(process.stdout);
    child.stderr?.pipe(process.stderr);
  })));

  const { scores, artifacts } = collectResults(model);
  const scored = Object.values(scores).filter((s) => s >= 0);
  const summary = {
    model,
    tasks_attempted: Object.keys(scores).length,
    tasks_scored: scored.length,
    mean_score: scored.length ? +(scored.reduce((x, y) => x + y, 0) / scored.length).toFixed(4) : null,
    videos_collected: artifacts,
    ran_at: new Date().toISOString(),
    scores,
  };
  writeFileSync(join(RESULTS, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`summary: ${JSON.stringify({ ...summary, scores: undefined })}`);
  console.log(`artifacts: results/videos/ (${artifacts} recordings), results/osworld-runs/ (full harness output)`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(`error: ${e instanceof Error ? e.message : e}`); process.exit(1); });
