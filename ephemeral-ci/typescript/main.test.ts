import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, validateArgs, validateRepo, validateRef, DEMO_PROJECT, run, main } from "./main.js";

test("parseArgs: demo mode needs no repo", () => {
  const a = parseArgs(["--demo"]);
  assert.equal(a.demo, true);
  assert.equal(a.cmd, "python -m pytest -q");
});

test("parseArgs: repo/ref/cmd are captured", () => {
  const a = parseArgs(["--repo", "https://github.com/o/r.git", "--ref", "abc123", "--cmd", "npm test"]);
  assert.deepEqual(a, { demo: false, repo: "https://github.com/o/r.git", ref: "abc123", cmd: "npm test" });
});

test("validateRepo accepts https and ssh remotes", () => {
  assert.equal(validateRepo("https://github.com/pallets/itsdangerous.git"), "https://github.com/pallets/itsdangerous.git");
  assert.equal(validateRepo("git@github.com:o/r.git"), "git@github.com:o/r.git");
});

test("validateRepo rejects option injection and shell metacharacters", () => {
  for (const bad of ["--upload-pack=touch /tmp/x", "https://x/y.git; rm -rf /", "file:///etc", "https://x/$(id)", ""])
    assert.throws(() => validateRepo(bad), /invalid --repo/);
});

test("validateRef accepts SHAs and ref names", () => {
  assert.equal(validateRef("672971d66a2ef9f85151e53283113f33d642dabd"), "672971d66a2ef9f85151e53283113f33d642dabd");
  assert.equal(validateRef("release/1.2"), "release/1.2");
});

test("validateRef rejects option-like and traversal refs", () => {
  for (const bad of ["--orphan", "-b", "a..b", "x;id", "a b", ""]) assert.throws(() => validateRef(bad), /invalid --ref/);
});

test("demo project is a complete runnable pytest suite", () => {
  assert.deepEqual(Object.keys(DEMO_PROJECT).sort(), ["calc.py", "requirements.txt", "test_calc.py"]);
  assert.match(DEMO_PROJECT["test_calc.py"], /from calc import/);
  assert.match(DEMO_PROJECT["requirements.txt"], /pytest==\d/);
});

// ---- Orchestration coverage: run() against a scripted fake runtime ----

type Cmd = { cmd: string; args?: string[]; workingDir?: string };
interface FakeResult { success: boolean; exitCode: number; stdout: string; stderr: string }

function fakeRuntime(script: (c: Cmd) => FakeResult) {
  const calls: Cmd[] = [];
  const writes: Array<[string, string]> = [];
  let killed = false;
  const runtime = {
    runtimeId: "fake-rt",
    file: { write: async (path: string, content: string) => { writes.push([path, content]); } },
    runCmd: async (cmd: string, opts: { args?: string[]; workingDir?: string } = {}) => {
      const c = { cmd, args: opts.args, workingDir: opts.workingDir };
      calls.push(c);
      return script(c);
    },
    kill: async () => { killed = true; },
  };
  return { runtime: runtime as unknown as Parameters<typeof run>[0], calls, writes, killed: () => killed };
}

const ok: FakeResult = { success: true, exitCode: 0, stdout: "", stderr: "" };

test("demo mode writes the project, installs deps, propagates the suite exit code, kills the machine", async () => {
  const f = fakeRuntime((c) =>
    c.args?.[0] === "-c" ? { success: false, exitCode: 5, stdout: "2 passed, 1 failed", stderr: "" } : ok);
  const code = await run(f.runtime, { demo: true, cmd: "python -m pytest -q" });
  assert.equal(code, 5); // the process exit code IS the suite's exit code
  assert.ok(f.killed());
  assert.deepEqual(f.writes.map(([p]) => p.split("/").pop()!).sort(), ["calc.py", "requirements.txt", "test_calc.py"]);
  const pip = f.calls.find((c) => c.args?.includes("install"));
  assert.ok(pip && pip.workingDir === "/workspace/app");
});

test("repo mode clones with `--` separator then checkouts the validated ref", async () => {
  const f = fakeRuntime(() => ok);
  const code = await run(f.runtime, { demo: false, repo: "https://github.com/pallets/itsdangerous.git", ref: "abc123", cmd: "pytest" });
  assert.equal(code, 0);
  const clone = f.calls.find((c) => c.args?.includes("clone"))!;
  const sep = clone.args!.indexOf("--");
  assert.ok(sep > 0 && clone.args![sep + 1] === "https://github.com/pallets/itsdangerous.git"); // URL can never be parsed as an option
  const checkout = f.calls.find((c) => c.args?.[0] === "checkout")!;
  assert.deepEqual(checkout.args, ["checkout", "--quiet", "abc123"]);
  assert.equal(checkout.workingDir, "/workspace/app");
});

test("a failed setup step throws with stderr context and still destroys the machine", async () => {
  const f = fakeRuntime((c) =>
    c.args?.includes("install") ? { success: false, exitCode: 1, stdout: "", stderr: "ERROR: no matching distribution" } : ok);
  await assert.rejects(run(f.runtime, { demo: true, cmd: "pytest" }), /dependency install failed \(exit 1\).*no matching distribution/);
  assert.ok(f.killed()); // teardown survives the failure — nothing is priced while idle
});

test("validateArgs passes demo mode unconditionally", () => {
  assert.doesNotThrow(() => validateArgs({ demo: true, cmd: "pytest" }));
});

test("validateArgs requires repo and ref together outside demo mode", () => {
  assert.throws(() => validateArgs({ demo: false, cmd: "pytest" }), /either --demo or both --repo and --ref/);
  assert.throws(() => validateArgs({ demo: false, repo: "https://github.com/o/r.git", cmd: "pytest" }), /either --demo or both/);
  assert.throws(() => validateArgs({ demo: false, ref: "abc123", cmd: "pytest" }), /either --demo or both/);
});

test("validateArgs rejects hostile input before machine creation", () => {
  assert.throws(() => validateArgs({ demo: false, repo: "https://x/$(id)", ref: "abc", cmd: "pytest" }), /invalid --repo/);
  assert.throws(() => validateArgs({ demo: false, repo: "https://github.com/o/r.git", ref: "--orphan", cmd: "pytest" }), /invalid --ref/);
  assert.doesNotThrow(() => validateArgs({ demo: false, repo: "https://github.com/o/r.git", ref: "abc123", cmd: "pytest" }));
});

test("suite stderr reaches the process stderr stream", async () => {
  const writes: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((s: string) => { writes.push(s); return true; }) as typeof process.stderr.write;
  try {
    const f = fakeRuntime((c) =>
      c.args?.[0] === "-c" ? { success: false, exitCode: 2, stdout: "", stderr: "FAILED test_calc.py::test_div" } : ok);
    const code = await run(f.runtime, { demo: true, cmd: "pytest" });
    assert.equal(code, 2);
    assert.ok(writes.some((w) => w.includes("FAILED test_calc.py")));
  } finally {
    process.stderr.write = original;
  }
});

// ---- main(): the entrypoint contract, driven through injected seams ----

test("main rejects a missing key before any machine is created", async () => {
  let created = false;
  await assert.rejects(
    main(["--demo"], {}, async () => { created = true; throw new Error("unreachable"); }),
    /GRAVIXLAYER_API_KEY is not set/);
  assert.equal(created, false);
});

test("main rejects incomplete arguments before any machine is created", async () => {
  let created = false;
  await assert.rejects(
    main(["--repo", "https://github.com/o/r.git"], { GRAVIXLAYER_API_KEY: "k" }, async () => { created = true; throw new Error("unreachable"); }),
    /either --demo or both/);
  assert.equal(created, false);
});

test("main creates one machine, runs the suite, and returns its exit code", async () => {
  const f = fakeRuntime((c) =>
    c.args?.[0] === "-c" ? { success: false, exitCode: 3, stdout: "1 failed", stderr: "" } : ok);
  let created = 0;
  const code = await main(["--demo"], { GRAVIXLAYER_API_KEY: "k" }, async () => { created += 1; return f.runtime; });
  assert.equal(code, 3);
  assert.equal(created, 1);
  assert.ok(f.killed());
});
