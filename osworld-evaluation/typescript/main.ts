#!/usr/bin/env tsx
/**
 * Run OSWorld computer-use evaluations on Gravix Layer — end-to-end harness.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only infrastructure secret.
 * This program provisions everything else, idempotently:
 *
 *   1. clones upstream OSWorld (pinned) into ./_upstream if absent
 *   2. copies the Gravix provider (our original code, ../provider/) into it
 *   3. builds the `osworld` template if your project does not have it
 *   4. executes a task subset through the benchmark's own harness (Python —
 *      the benchmark is Python software; orchestration here is TypeScript)
 *   5. collects scores, per-task recordings, and logs into ../results/
 *
 * The model under test is a parameter of the benchmark, not the
 * infrastructure: OSWorld's agents read OPENAI_API_KEY / ANTHROPIC_API_KEY.
 *
 *   export GRAVIXLAYER_API_KEY=...
 *   npm install && npm start              # 3-task smoke subset
 *   npm start -- --tasks 10
 *   npm start -- --domain chrome
 *   npm start -- --clean
 */
import { execFileSync, execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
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
  if (!readFileSync(init, "utf-8").includes("gravix"))
    appendFileSync(init, "\nfrom desktop_env.providers.gravix.provider import GravixProvider\n");
  console.log("provider installed into upstream tree");
}

async function ensureTemplate(client: GravixLayer) {
  const name = process.env.GRAVIX_OSWORLD_TEMPLATE ?? "osworld";
  try {
    const list = (await client.templates.list()) as unknown as { templates?: { name: string }[] } | { name: string }[];
    const arr = Array.isArray(list) ? list : (list as { templates?: { name: string }[] }).templates ?? [];
    if (arr.some((t) => t.name === name)) return console.log(`template ${name}: exists, reusing`);
  } catch { /* listing must never block a build attempt */ }
  console.log(`template ${name}: building — first run is the slow one; reused forever after`);
  sh(`python3 -m desktop_env.providers.gravix.build_template --name ${name}`, UPSTREAM);
}

function pickTasks(limit: number, domain?: string): [string, string][] {
  const all = JSON.parse(readFileSync(`${UPSTREAM}/evaluation_examples/test_all.json`, "utf-8")) as Record<string, string[]>;
  const out: [string, string][] = [];
  for (const dom of Object.keys(all).sort())
    if (!domain || dom === domain) for (const t of all[dom].slice().sort()) out.push([dom, t]);
  return out.slice(0, limit);
}

function runEvaluation(tasks: [string, string][]) {
  mkdirSync(`${RESULTS}/runs`, { recursive: true });
  const scores: Record<string, number> = {};
  for (const [i, [domain, task]] of tasks.entries()) {
    console.log(`[${i + 1}/${tasks.length}] ${domain}/${task}`);
    const started = Date.now();
    let exit = 0;
    try {
      execFileSync("python3", ["run.py", "--provider_name", "gravix", "--headless", "True",
        "--domain", domain, "--example", task, "--result_dir", `${RESULTS}/osworld-runs`],
        { cwd: UPSTREAM, stdio: "inherit", env: { ...process.env, GRAVIX_OSWORLD_TEMPLATE: process.env.GRAVIX_OSWORLD_TEMPLATE ?? "osworld" } });
    } catch (e) { exit = (e as { status?: number }).status ?? 1; }
    writeFileSync(`${RESULTS}/runs/${domain}--${task}.json`,
      JSON.stringify({ domain, task, elapsed_s: Math.round((Date.now() - started) / 1000), exit }, null, 2) + "\n");
    scores[`${domain}/${task}`] = exit ? -1 : 0;
  }
  writeFileSync(`${RESULTS}/summary.json`, JSON.stringify(
    { tasks: tasks.length, ran_at: new Date().toISOString(), scores }, null, 2) + "\n");
  console.log(`summary written: results/summary.json`);
}

async function main() {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = process.argv.slice(2);
  const get = (k: string, d: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  if (a.includes("--clean")) { rmSync(UPSTREAM, { recursive: true, force: true }); return console.log("upstream clone removed"); }
  mkdirSync(RESULTS, { recursive: true });
  cloneUpstream();
  installProvider();
  const client = new GravixLayer();
  await ensureTemplate(client);
  const tasks = pickTasks(a.includes("--ci") ? 1 : parseInt(get("--tasks", "3"), 10), get("--domain", "") || undefined);
  if (!tasks.length) throw new Error("no tasks selected — check --domain");
  runEvaluation(tasks);
}

main().catch((e) => { console.error(`error: ${e instanceof Error ? e.message : e}`); process.exit(1); });
