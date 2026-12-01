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
import { GravixLayer } from "gravixlayer";

export const DEMO_PROJECT: Record<string, string> = {
  "app/calc.py": "def add(a, b):\n    return a + b\n\ndef div(a, b):\n    return a / b\n",
  "app/test_calc.py":
    "from calc import add, div\n\ndef test_add():\n    assert add(2, 3) == 5\n\ndef test_div():\n    assert div(10, 2) == 5\n",
  "app/requirements.txt": "pytest==8.3.4\n",
};

export function parseArgs(a: string[]): { demo: boolean; repo?: string; ref?: string; cmd: string } {
  const get = (k: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  return { demo: a.includes("--demo") || a.includes("--ci"), repo: get("--repo"), ref: get("--ref"), cmd: get("--cmd") ?? "python -m pytest -q" };
}

function args() {
  return parseArgs(process.argv.slice(2));
}

async function main(): Promise<number> {
  if (!process.env.GRAVIXLAYER_API_KEY) throw new Error("GRAVIXLAYER_API_KEY is not set — the one required secret.");
  const { demo, repo, ref, cmd } = args();
  if (!demo && !(repo && ref)) throw new Error("either --demo or both --repo and --ref are required");
  const started = Date.now();
  const client = new GravixLayer();
  const sandbox = await client.runtime.create({ template: "base-small" });
  const rid = sandbox.runtimeId;
  console.log(`runtime ${rid}: created (base-small)`);
  try {
    if (demo) {
      for (const [path, content] of Object.entries(DEMO_PROJECT)) await sandbox.file.write(path, content);
    } else {
      await sandbox.runCmd(`git clone --quiet ${repo} app`);
      const co = await sandbox.runCmd(`cd app && git checkout -q ${ref}`);
      if (!co.success) throw new Error(`checkout failed (exit ${co.exitCode}): ${co.stderr}`);
    }
    if (demo) {
      const setup = await sandbox.runCmd("cd app && pip install -q -r requirements.txt", { timeout: 180 });
      if (!setup.success) throw new Error(`dependency setup failed (exit ${setup.exitCode}): ${setup.stderr}`);
    }
    console.log(`running tests: ${cmd}`);
    const proc = await sandbox.runCmd(`cd app && ${cmd}`, { timeout: 600 });
    process.stdout.write(proc.stdout.slice(-4000));
    console.log(`elapsed: ${((Date.now() - started) / 1000).toFixed(1)}s, test exit: ${proc.exitCode}`);
    return proc.exitCode;
  } finally {
    await sandbox.kill();
    console.log(`runtime ${rid}: destroyed`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().then((code) => process.exit(code)).catch((e) => { console.error(`error: ${e instanceof Error ? e.message : e}`); process.exit(1); });
