#!/usr/bin/env tsx
/**
 * Run a test suite inside a fresh, single-use microVM — ephemeral CI.
 *
 * One-key contract: GRAVIXLAYER_API_KEY is the only secret. The machine is
 * created for this run and destroyed in a finally — untrusted code never
 * executes outside it, and nothing persists after it.
 *
 *   npm start -- --demo                                  self-contained demo
 *   npm start -- --repo URL --ref SHA                    test a real revision
 *   npm start -- --repo URL --ref SHA --cmd "npm test"
 *
 * The process exit code is the test suite's exit code — wire it into CI.
 */
import { GravixLayer, type Runtime } from "gravixlayer";

const TEMPLATE = "base-small";
const WORKDIR = "/workspace/app";
const SETUP_TIMEOUT_S = 180;
const TEST_TIMEOUT_S = 600;

export const DEMO_PROJECT: Record<string, string> = {
  "calc.py": "def add(a, b):\n    return a + b\n\ndef div(a, b):\n    return a / b\n",
  "test_calc.py":
    "from calc import add, div\n\ndef test_add():\n    assert add(2, 3) == 5\n\ndef test_div():\n    assert div(10, 2) == 5\n",
  "requirements.txt": "pytest==8.3.4\n",
};

export interface Args {
  demo: boolean;
  repo?: string;
  ref?: string;
  cmd: string;
}

export function parseArgs(argv: string[]): Args {
  const get = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    demo: argv.includes("--demo") || argv.includes("--ci"),
    repo: get("--repo"),
    ref: get("--ref"),
    cmd: get("--cmd") ?? "python -m pytest -q",
  };
}

/** Clone URLs: https or ssh-style git remotes, never an option-like string. */
export function validateRepo(repo: string): string {
  if (!/^(https:\/\/|git@)[A-Za-z0-9._~:/@-]+$/.test(repo)) throw new Error(`invalid --repo: ${JSON.stringify(repo)}`);
  return repo;
}

/** Revisions: a commit SHA or a git ref name; never an option-like string. */
export function validateRef(ref: string): string {
  if (ref.startsWith("-") || !/^[A-Za-z0-9._/-]{1,255}$/.test(ref) || ref.includes(".."))
    throw new Error(`invalid --ref: ${JSON.stringify(ref)}`);
  return ref;
}

async function checked(sandbox: Runtime, step: string, cmd: string, args: string[], opts: { workingDir?: string; timeout?: number } = {}) {
  const r = await sandbox.runCmd(cmd, { args, ...opts });
  if (!r.success) throw new Error(`${step} failed (exit ${r.exitCode}): ${r.stderr.slice(-1500)}`);
  return r;
}

async function prepare(sandbox: Runtime, a: Args): Promise<void> {
  if (a.demo) {
    for (const [name, content] of Object.entries(DEMO_PROJECT)) await sandbox.file.write(`${WORKDIR}/${name}`, content);
    await checked(sandbox, "dependency install", "python3", ["-m", "pip", "install", "-q", "-r", "requirements.txt"], { workingDir: WORKDIR, timeout: SETUP_TIMEOUT_S });
    return;
  }
  await checked(sandbox, "clone", "git", ["clone", "--quiet", "--", a.repo!, WORKDIR], { timeout: SETUP_TIMEOUT_S });
  await checked(sandbox, "checkout", "git", ["checkout", "--quiet", a.ref!], { workingDir: WORKDIR });
}

/**
 * The whole lifecycle given a machine: prepare, run the suite, destroy the
 * machine even when the suite crashes. Exported so tests can drive it with a
 * scripted fake runtime — the cloud never appears in unit tests.
 */
export async function run(sandbox: Runtime, a: Args): Promise<number> {
  const started = Date.now();
  try {
    await prepare(sandbox, a);
    console.log(`running tests: ${a.cmd}`);
    // The test command is the pipeline author's own configuration — it runs
    // through a shell on purpose, inside the single-use machine.
    const proc = await sandbox.runCmd("sh", { args: ["-c", a.cmd], workingDir: WORKDIR, timeout: TEST_TIMEOUT_S });
    process.stdout.write(proc.stdout.slice(-4000));
    if (proc.stderr) process.stderr.write(proc.stderr.slice(-1500));
    console.log(`elapsed: ${((Date.now() - started) / 1000).toFixed(1)}s, test exit: ${proc.exitCode}`);
    return proc.exitCode;
  } finally {
    await sandbox.kill();
    console.log(`runtime ${sandbox.runtimeId}: destroyed`);
  }
}

/** Reject incomplete or invalid input before any machine exists — a rejected
 *  invocation never costs a runtime. Separated from main() so the rules are
 *  unit-testable without constructing the client. */
export function validateArgs(a: Args): void {
  if (a.demo) return;
  if (!(a.repo && a.ref)) throw new Error("either --demo or both --repo and --ref are required");
  validateRepo(a.repo);
  validateRef(a.ref);
}

/**
 * Entrypoint logic with every external seam injected — the key check, argument
 * validation, machine creation, and the run are all unit-testable without a
 * cloud account. Production calls use the defaults; tests pass fakes.
 */
export async function main(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  createRuntime: () => Promise<Runtime> = () => new GravixLayer().runtime.create({ template: TEMPLATE }),
): Promise<number> {
  if (!env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const a = parseArgs(argv);
  validateArgs(a);
  const sandbox = await createRuntime();
  console.log(`runtime ${sandbox.runtimeId}: created (${TEMPLATE})`);
  return run(sandbox, a);
}

