#!/usr/bin/env tsx
/**
 * Run OSWorld computer-use evaluations on Gravix Layer — end-to-end harness.
 *
 * GRAVIXLAYER_API_KEY is the only infrastructure secret. The model under test
 * is a parameter of the benchmark: evaluating a model needs that model's own
 * key (OPENAI_API_KEY for gpt-*, ANTHROPIC_API_KEY for claude-*, ...), which
 * the benchmark's agent reads. `--verify` needs no model key at all.
 *
 * Everything else is provisioned here, idempotently:
 *   1. clones upstream OSWorld into ./_upstream (commit recorded in results/)
 *   2. installs the Gravix provider (../provider/, our code) and registers it
 *      with the benchmark's provider factory
 *   3. creates a Python 3.10–3.12 virtualenv with the benchmark's dependencies
 *   4. builds the desktop template once per content — its name is
 *      `osworld-<hash>` of the Dockerfile, build script and guest server
 *      tree, so a fixed template is never confused with a stale one

 *   5. runs the benchmark's own run.py over your task selection
 *   6. collects scores, per-task recordings and trajectories into ../results/
 *
 *   npm install && npm start -- --verify             infrastructure check, no model key
 *   npm start                                        3 tasks, gpt-4o
 *   npm start -- --tasks 20 --envs 4 --model claude-sonnet-4-5
 *   npm start -- --domain chrome --observation screenshot
 *   npm start -- --clean
 */
import { createHash } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GravixLayer } from "gravixlayer";

const HERE = new URL("./", import.meta.url).pathname;
const GUIDE = new URL("../", import.meta.url).pathname;
const UPSTREAM = join(HERE, "_upstream");
const VENV = join(UPSTREAM, ".venv");
const PY = join(VENV, "bin", "python");
const RESULTS = join(GUIDE, "results");
const RUNS = join(RESULTS, "osworld-runs");
const OSWORLD_REPO = "https://github.com/xlang-ai/OSWorld.git";
/** Explicit template name escape hatch — a centrally prebuilt template, for
 *  example. When unset, the name is content-addressed (see templateName). */
const TEMPLATE_OVERRIDE = process.env.GRAVIX_OSWORLD_TEMPLATE;
const REGISTRATION_SENTINEL = "# gravix-provider-registration";

export interface Options {
  verify: boolean;
  clean: boolean;
  tasks: number;
  domain?: string;
  model: string;
  observation: string;
  envs: number;
  maxSteps: number;
}

export function parseOptions(argv: string[]): Options {
  const get = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const int = (k: string, d: number) => {
    const v = get(k);
    if (v === undefined) return d;
    const n = Number.parseInt(v, 10);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${k} must be a positive integer, got ${JSON.stringify(v)}`);
    return n;
  };
  const observation = get("--observation") ?? "screenshot";
  if (!["screenshot", "a11y_tree", "screenshot_a11y_tree", "som"].includes(observation))
    throw new Error(`--observation must be screenshot | a11y_tree | screenshot_a11y_tree | som`);
  return {
    verify: argv.includes("--verify"),
    clean: argv.includes("--clean"),
    tasks: argv.includes("--ci") ? 1 : int("--tasks", 3),
    domain: get("--domain"),
    model: get("--model") ?? "gpt-4o",
    observation,
    envs: int("--envs", 1),
    maxSteps: int("--max-steps", 15),
  };
}

/** The environment variable the benchmark's agent reads for a model family. */
export function modelKeyEnv(model: string): string | undefined {
  if (/^(gpt|o\d|chatgpt|computer-use)/i.test(model)) return "OPENAI_API_KEY";
  if (/^claude/i.test(model)) return "ANTHROPIC_API_KEY";
  if (/^gemini/i.test(model)) return "GOOGLE_API_KEY";
  if (/^qwen/i.test(model)) return "DASHSCOPE_API_KEY";
  return undefined;
}

/** Parse `Python 3.12.7` → [3, 12]; anything else → undefined. */
export function parsePythonVersion(out: string): [number, number] | undefined {
  const m = /Python (\d+)\.(\d+)/.exec(out);
  return m ? [Number(m[1]), Number(m[2])] : undefined;
}

export const supportedPython = ([maj, min]: [number, number]) => maj === 3 && min >= 10 && min <= 12;

/** Deterministic, sorted task selection in the benchmark's meta-file shape. */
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

/** Round-robin a selection into at most `lanes` independent meta files. */
export function shard(selection: Record<string, string[]>, lanes: number): Record<string, string[]>[] {
  const flat = Object.entries(selection).flatMap(([dom, ids]) => ids.map((id) => [dom, id] as const));
  const shards: Record<string, string[]>[] = Array.from({ length: Math.max(1, Math.min(lanes, flat.length)) }, () => ({}));
  flat.forEach(([dom, id], i) => (shards[i % shards.length][dom] ??= []).push(id));
  return shards;
}

/** Subprocess execution is the harness's one external seam: every git clone,
 *  pip install, benchmark lane and smoke test flows through this interface.
 *  Production uses the real implementation; tests inject a scripted fake and
 *  the orchestration becomes unit-testable without git, pip, or a cloud
 *  account. */
export interface Exec {
  run(cmd: string, args: string[], cwd?: string): void;
  capture(cmd: string, args: string[], cwd?: string): string;
}

/** The production seam. `run` streams output — long steps (dependency install,
 *  template build, the benchmark itself) show progress as it happens. */
export const systemExec: Exec = {
  run(cmd, args, cwd) {
    console.log(`+ ${cmd} ${args.join(" ")}`);
    execFileSync(cmd, args, { cwd, stdio: ["ignore", "inherit", "inherit"], env: process.env });
  },
  capture(cmd, args, cwd) {
    return execFileSync(cmd, args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  },
};

export function cloneUpstream(x: Exec = systemExec, upstream = UPSTREAM): void {
  if (existsSync(join(upstream, "desktop_env"))) return console.log("upstream OSWorld: present, reusing");
  x.run("git", ["clone", "--quiet", "--depth", "1", OSWORLD_REPO, upstream]);
}

/** The benchmark's environment keeps an allowlist of providers whose
 *  machines start every episode clean. A Gravix revert restores a fresh
 *  runtime, so `gravix` belongs in it — the same one-word change the
 *  provider's upstream contribution makes. Throws if the layout moved. */
export function markCleanStateProvider(src: string): string {
  if (/provider_name in \{[^}]*"gravix"/.test(src)) return src;
  const patched = src.replace(/(self\.provider_name in \{)("docker")/, '$1"gravix", $2');
  if (patched === src) throw new Error("upstream DesktopEnv no longer has the clean-state provider set this harness extends — pin an older OSWorld commit");
  return patched;
}

/** Hash a directory tree deterministically: sorted entries, relative path
 *  then content, so the digest depends on exactly what the build copies in. */
export function hashTree(dir: string, hash: ReturnType<typeof createHash>, rel = ""): void {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, entry.name);
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) hashTree(p, hash, r);
    else if (entry.isFile()) {
      hash.update(r);
      hash.update(readFileSync(p));
    }
  }
}

/** The template is content-addressed: its name derives from everything the
 *  build bakes in — the Dockerfile, the build script and the guest server
 *  tree copied out of the upstream checkout. Any change to those produces a
 *  new template name, so a stale template is never silently reused; no change
 *  means the existing template is reused exactly, which is what makes the
 *  one slow step idempotent. */
export function templateName(providerDir: string, serverDir: string): string {
  const hash = createHash("sha256");
  for (const f of ["osworld.Dockerfile", "build_template.py"]) hash.update(readFileSync(join(providerDir, f)));
  hashTree(serverDir, hash);
  return `osworld-${hash.digest("hex").slice(0, 8)}`;
}

/** Copy the provider in and wrap the benchmark's factory so `gravix`
 *  resolves — appended once, independent of upstream's factory layout. */
export function installProvider(upstream = UPSTREAM, guide = GUIDE): void {
  cpSync(join(guide, "provider"), join(upstream, "desktop_env", "providers", "gravix"), { recursive: true });
  copyFileSync(join(guide, "verify", "verify_tasks.py"), join(upstream, "gravix_verify_tasks.py"));
  const envPy = join(upstream, "desktop_env", "desktop_env.py");
  writeFileSync(envPy, markCleanStateProvider(readFileSync(envPy, "utf-8")));
  const init = join(upstream, "desktop_env", "providers", "__init__.py");
  const src = readFileSync(init, "utf-8");
  if (src.includes(REGISTRATION_SENTINEL) || /provider_name\s*==\s*["']gravix["']/.test(src)) return;
  appendFileSync(init, `
${REGISTRATION_SENTINEL}
_upstream_create_vm_manager_and_provider = create_vm_manager_and_provider


def create_vm_manager_and_provider(provider_name: str, region: str, use_proxy: bool = False):
    if provider_name.lower().strip() == "gravix":
        from desktop_env.providers.gravix.manager import GravixVMManager
        from desktop_env.providers.gravix.provider import GravixProvider
        return GravixVMManager(), GravixProvider(region)
    return _upstream_create_vm_manager_and_provider(provider_name, region, use_proxy)
`);
  console.log("provider installed and registered");
}

export function findPython(x: Exec = systemExec): string | undefined {
  for (const bin of ["python3.12", "python3.11", "python3.10", "python3"]) {
    try {
      const v = parsePythonVersion(x.capture(bin, ["--version"]));
      if (v && supportedPython(v)) return bin;
    } catch {
      // not installed — try the next candidate
    }
  }
  return undefined;
}

export function hasUv(x: Exec = systemExec): boolean {
  try {
    x.capture("uv", ["--version"]);
    return true;
  } catch {
    return false;
  }
}

/** A dedicated virtualenv: the benchmark pins torch and friends to versions
 *  that need Python 3.10–3.12, and modern distros forbid system-wide pip. */
export function ensurePythonEnv(x: Exec = systemExec, venv = VENV, py = PY, upstream = UPSTREAM): void {
  const marker = join(venv, ".gravix-deps-installed");
  if (existsSync(marker)) return console.log("python environment: present, reusing");
  if (!existsSync(py)) {
    const base = findPython(x);
    if (base) x.run(base, ["-m", "venv", venv]);
    else if (hasUv(x)) x.run("uv", ["venv", "--seed", "--python", "3.12", venv]);
    else throw new Error("need Python 3.10–3.12 on PATH, or uv (https://docs.astral.sh/uv/) to provision it");
  }
  x.run(py, ["-m", "pip", "install", "--quiet", "--upgrade", "pip"]);
  x.run(py, ["-m", "pip", "install", "--quiet", "-r", "requirements.txt", "gravixlayer"], upstream);
  writeFileSync(marker, "ok\n");
  console.log("python environment: ready");
}

export type ListTemplates = () => Promise<{ templates: Array<{ name: string }> }>;

export async function ensureTemplate(
  template: string,
  x: Exec = systemExec,
  listTemplates: ListTemplates = () => new GravixLayer().templates.list(),
  py = PY,
  upstream = UPSTREAM,
): Promise<void> {
  const { templates } = await listTemplates();
  if (templates.some((t) => t.name === template)) return console.log(`template ${template}: exists, reusing`);
  console.log(`template ${template}: building — the one slow step, reused until the content changes`);
  x.run(py, ["-m", "desktop_env.providers.gravix.build_template", "--name", template], upstream);
}

/** Wall-clock budget for one episode: a healthy step is seconds, so 45s per
 *  step plus five minutes of setup is generous. Some upstream tasks depend on
 *  live websites and can stall forever inside the guest — a lane that exceeds
 *  its budget is killed and its unfinished tasks are simply never scored,
 *  rather than hanging the whole run. */
export function laneBudgetMs(taskCount: number, maxSteps: number): number {
  return taskCount * (maxSteps * 45_000 + 300_000);
}

/** The asynchronous half of the subprocess seam: a lane process that pipes
 *  output through and resolves on exit, tolerating the budget SIGTERM. */
export type SpawnLane = (args: string[], budgetMs: number, meta: string) => Promise<void>;

export const systemSpawnLane: SpawnLane = (args, budget, meta) =>
  new Promise((resolve, reject) => {
    const child = execFile(PY, args, { cwd: UPSTREAM, env: process.env, maxBuffer: 1 << 30, timeout: budget }, (err) => {
      if (err?.signal === "SIGTERM" || (err?.killed && !err.code))
        return console.log(`${meta}: lane exceeded its ${Math.round(budget / 60000)}min budget — killed; unfinished tasks are unscored`);
      err ? reject(new Error(`${meta}: ${err.message}`)) : resolve();
    });
    child.stdout?.pipe(process.stdout);
    child.stderr?.pipe(process.stderr);
  });

export function runLane(meta: string, taskCount: number, o: Options, lane: number, spawn: SpawnLane = systemSpawnLane, runs = RUNS): Promise<void> {
  const args = [
    "run.py", "--provider_name", "gravix", "--headless",
    "--test_all_meta_path", meta, "--model", o.model, "--observation_type", o.observation,
    "--max_steps", String(o.maxSteps), "--result_dir", join(runs, `lane-${lane}`),
  ];
  return spawn(args, laneBudgetMs(taskCount, o.maxSteps), meta);
}

/** Walk <result_dir>/<action_space>/<observation>/<model>/<domain>/<task>/ —
 *  the benchmark writes result.txt, recording.mp4 and traj.jsonl per task. */
export function collect(o: Options, runs = RUNS, results = RESULTS, upstreamCommit?: string, x: Exec = systemExec, upstream = UPSTREAM): Record<string, unknown> {
  const videos = join(results, "videos");
  mkdirSync(videos, { recursive: true });
  const scores: Record<string, number> = {};
  let recorded = 0;
  const walk = (dir: string): void => {
    for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
      const p = join(dir, entry);
      if (!statSync(p).isDirectory()) continue;
      if (!existsSync(join(p, "result.txt"))) {
        walk(p);
        continue;
      }
      const [domain, task] = p.split("/").slice(-2);
      const score = Number.parseFloat(readFileSync(join(p, "result.txt"), "utf-8"));
      scores[`${domain}/${task}`] = Number.isFinite(score) ? score : -1;
      for (const [src, suffix] of [["recording.mp4", ".mp4"], ["traj.jsonl", ".traj.jsonl"]] as const)
        if (existsSync(join(p, src))) {
          copyFileSync(join(p, src), join(videos, `${domain}--${task}${suffix}`));
          if (src === "recording.mp4") recorded++;
        }
    }
  };
  walk(runs); // lanes write runs/lane-N/pyautogui/... — recursion merges them
  const scored = Object.values(scores).filter((s) => s >= 0);
  return {
    model: o.model,
    observation: o.observation,
    max_steps: o.maxSteps,
    tasks_scored: scored.length,
    success_rate: scored.length ? Number((scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(4)) : null,
    recordings: recorded,
    upstream_commit: upstreamCommit ?? x.capture("git", ["rev-parse", "HEAD"], upstream),
    ran_at: new Date().toISOString(),
    scores,
  };
}

/** The filesystem roots and external seams main() orchestrates over — every
 *  default is the production value, so the real entrypoint passes nothing and
 *  tests pass temp trees with scripted fakes. */
export interface MainDeps {
  x?: Exec;
  spawn?: SpawnLane;
  listTemplates?: ListTemplates;
  upstream?: string;
  venv?: string;
  py?: string;
  runs?: string;
  results?: string;
}

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env, deps: MainDeps = {}): Promise<void> {
  const x = deps.x ?? systemExec;
  const spawn = deps.spawn ?? systemSpawnLane;
  const upstream = deps.upstream ?? UPSTREAM;
  const venv = deps.venv ?? VENV;
  const py = deps.py ?? PY;
  const runs = deps.runs ?? RUNS;
  const results = deps.results ?? RESULTS;

  if (!env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required infrastructure secret.");
  const o = parseOptions(argv);
  if (o.clean) {
    rmSync(upstream, { recursive: true, force: true });
    return console.log("upstream clone and virtualenv removed; the template is server-side and kept");
  }
  const keyEnv = modelKeyEnv(o.model);
  if (!o.verify && keyEnv && !env[keyEnv])
    throw new Error(`model ${o.model} needs ${keyEnv} — the benchmark's agent calls the model directly. Run --verify to check the infrastructure without one.`);

  mkdirSync(results, { recursive: true });
  cloneUpstream(x, upstream);
  installProvider(upstream);
  // Content-addressed unless the operator pinned a name explicitly. Every
  // child (template build, smoke test, benchmark lanes) resolves the
  // template from this variable — set it once, here.
  const template = TEMPLATE_OVERRIDE ?? templateName(
    join(upstream, "desktop_env", "providers", "gravix"),
    join(upstream, "desktop_env", "server"),
  );
  process.env.GRAVIX_OSWORLD_TEMPLATE = template;
  ensurePythonEnv(x, venv, py, upstream);
  await ensureTemplate(template, x, deps.listTemplates ?? (() => new GravixLayer().templates.list()), py, upstream);

  if (o.verify) {
    // 1. Provider lifecycle: allocate → start → screenshot → accessibility
    //    tree → snapshot revert onto a fresh runtime → kill.
    x.run(py, ["-m", "desktop_env.providers.gravix.smoke_test"], upstream);
    // 2. Real tasks through the benchmark's own environment and evaluator,
    //    recorded: no-op (expect 0), scripted completion (expect 1),
    //    infeasible answered FAIL (expect 1).
    x.run(py, ["gravix_verify_tasks.py", join(results, "verify")], upstream);
    return console.log("verify: infrastructure OK — results/verify/");
  }

  const all = JSON.parse(readFileSync(join(upstream, "evaluation_examples", "test_all.json"), "utf-8")) as Record<string, string[]>;
  const selection = selectTasks(all, o.tasks, o.domain);
  if (!Object.keys(selection).length) throw new Error(`no tasks selected — unknown --domain ${JSON.stringify(o.domain)}`);
  // Upstream's runner treats any existing result in a lane's result_dir as a
  // completed task and silently skips it. Lanes are scratch space scoped to
  // one run — without a clean tree a re-run of the same tasks executes zero
  // episodes and collect() re-merges the previous run's artifacts as if they
  // were new. (The merged outputs under results/ are never inputs to this.)
  rmSync(runs, { recursive: true, force: true });
  const lanes = shard(selection, o.envs);
  console.log(`selection: ${JSON.stringify(selection)} across ${lanes.length} lane(s)`);
  await Promise.all(lanes.map((s, i) => {
    const meta = join("evaluation_examples", `gravix_lane_${i}.json`);
    writeFileSync(join(upstream, meta), `${JSON.stringify(s, null, 2)}\n`);
    return runLane(meta, Object.values(s).flat().length, o, i, spawn, runs);
  }));

  const summary = collect(o, runs, results, undefined, x, upstream);
  writeFileSync(join(results, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`summary: ${JSON.stringify({ ...summary, scores: undefined })}`);
}
