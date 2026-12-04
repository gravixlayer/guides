import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashTree, markCleanStateProvider, modelKeyEnv, parseOptions, parsePythonVersion, selectTasks, shard, supportedPython, templateName, installProvider, collect, laneBudgetMs, cloneUpstream, findPython, hasUv, ensurePythonEnv, ensureTemplate, runLane, systemExec, main, type Exec } from "./main.js";

const FIXTURE = { chrome: ["c2", "c1", "c3"], gimp: ["g1"], vs_code: ["v1", "v2"] };

test("selectTasks: deterministic sorted order within a domain", () => {
  assert.deepEqual(selectTasks(FIXTURE, 2, "chrome"), { chrome: ["c1", "c2"] });
});

test("selectTasks: limit spans domains in sorted domain order", () => {
  assert.deepEqual(selectTasks(FIXTURE, 4), { chrome: ["c1", "c2", "c3"], gimp: ["g1"] });
});

test("selectTasks: unknown domain selects nothing; oversized limit selects all", () => {
  assert.deepEqual(selectTasks(FIXTURE, 5, "thunderbird"), {});
  assert.equal(Object.values(selectTasks(FIXTURE, 100)).flat().length, 6);
});

test("shard: round-robin, never more lanes than tasks, nothing lost", () => {
  const lanes = shard(selectTasks(FIXTURE, 100), 4);
  assert.equal(lanes.length, 4);
  assert.deepEqual(lanes.flatMap((l) => Object.values(l).flat()).sort(), ["c1", "c2", "c3", "g1", "v1", "v2"]);
  assert.equal(shard({ chrome: ["c1"] }, 8).length, 1);
});

test("parseOptions: defaults and overrides", () => {
  assert.deepEqual(parseOptions([]), { verify: false, clean: false, tasks: 3, domain: undefined, model: "gpt-4o", observation: "screenshot", envs: 1, maxSteps: 15 });
  const o = parseOptions(["--tasks", "20", "--envs", "4", "--model", "claude-sonnet-4-5", "--domain", "chrome", "--observation", "a11y_tree"]);
  assert.equal(o.tasks, 20);
  assert.equal(o.envs, 4);
  assert.equal(o.model, "claude-sonnet-4-5");
  assert.equal(o.observation, "a11y_tree");
  assert.equal(parseOptions(["--ci"]).tasks, 1);
});

test("parseOptions: rejects bad numbers and observation types", () => {
  assert.throws(() => parseOptions(["--tasks", "0"]), /positive integer/);
  assert.throws(() => parseOptions(["--envs", "x"]), /positive integer/);
  assert.throws(() => parseOptions(["--observation", "video"]), /--observation/);
});

test("modelKeyEnv maps model families to the key the agent reads", () => {
  assert.equal(modelKeyEnv("gpt-4o"), "OPENAI_API_KEY");
  assert.equal(modelKeyEnv("o3"), "OPENAI_API_KEY");
  assert.equal(modelKeyEnv("claude-sonnet-4-5"), "ANTHROPIC_API_KEY");
  assert.equal(modelKeyEnv("gemini-2.5-pro"), "GOOGLE_API_KEY");
  assert.equal(modelKeyEnv("my-local-model"), undefined);
});

test("python version parsing and the supported range", () => {
  assert.deepEqual(parsePythonVersion("Python 3.12.7\n"), [3, 12]);
  assert.equal(parsePythonVersion("command not found"), undefined);
  assert.ok(supportedPython([3, 10]) && supportedPython([3, 12]));
  assert.ok(!supportedPython([3, 14]) && !supportedPython([3, 9]) && !supportedPython([2, 7]));
});

test("markCleanStateProvider adds gravix once and refuses an unknown layout", () => {
  const upstream = '        if self.provider_name in {"docker", "aws", "gcp"}:\n            self.is_environment_used = False\n';
  const once = markCleanStateProvider(upstream);
  assert.match(once, /\{"gravix", "docker", "aws", "gcp"\}/);
  assert.equal(markCleanStateProvider(once), once, "idempotent");
  assert.throws(() => markCleanStateProvider("if provider in ALLOWED:\n"), /no longer has the clean-state provider set/);
});

test("templateName: content-addressed, deterministic, sensitive to every input", () => {
  const root = mkdtempSync(join(tmpdir(), "osworld-template-name-"));
  try {
    const provider = join(root, "provider");
    const server = join(root, "server");
    mkdirSync(join(server, "sub"), { recursive: true });
    mkdirSync(provider);
    writeFileSync(join(provider, "osworld.Dockerfile"), "FROM x\n");
    writeFileSync(join(provider, "build_template.py"), "build\n");
    writeFileSync(join(server, "main.py"), "server\n");
    writeFileSync(join(server, "sub", "helper.py"), "helper\n");

    const first = templateName(provider, server);
    assert.match(first, /^osworld-[0-9a-f]{8}$/);
    assert.equal(templateName(provider, server), first, "same content, same name");

    writeFileSync(join(server, "sub", "helper.py"), "helper v2\n");
    assert.notEqual(templateName(provider, server), first, "a server-tree file change is a new template");

    writeFileSync(join(server, "sub", "helper.py"), "helper\n");
    assert.equal(templateName(provider, server), first, "reverting restores the name exactly");

    writeFileSync(join(provider, "osworld.Dockerfile"), "FROM y\n");
    assert.notEqual(templateName(provider, server), first, "a Dockerfile change is a new template");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("hashTree: file order and paths are part of the digest", () => {
  const root = mkdtempSync(join(tmpdir(), "osworld-hash-tree-"));
  try {
    mkdirSync(join(root, "a"), { recursive: true });
    writeFileSync(join(root, "a", "x"), "1");
    writeFileSync(join(root, "b"), "2");
    const h1 = createHash("sha256");
    hashTree(root, h1);
    const d1 = h1.digest("hex");
    writeFileSync(join(root, "b"), "3");
    const h2 = createHash("sha256");
    hashTree(root, h2);
    assert.notEqual(h2.digest("hex"), d1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- Filesystem-fixture coverage: provider install and content addressing ----

test("installProvider copies the tree, registers once, and patches the clean-state set", () => {
  const dir = mkdtempSync(join(tmpdir(), "oswinst-"));
  const upstream = join(dir, "up");
  const guide = join(dir, "guide");
  mkdirSync(join(upstream, "desktop_env", "providers"), { recursive: true });
  mkdirSync(join(guide, "provider"), { recursive: true });
  mkdirSync(join(guide, "verify"), { recursive: true });
  writeFileSync(join(guide, "provider", "manager.py"), "# manager\n");
  writeFileSync(join(guide, "verify", "verify_tasks.py"), "# probes\n");
  writeFileSync(join(upstream, "desktop_env", "desktop_env.py"),
    'x = 1\nif self.provider_name in {"docker"}:\n    pass\n');
  writeFileSync(join(upstream, "desktop_env", "providers", "__init__.py"),
    "def create_vm_manager_and_provider(provider_name, region, use_proxy=False):\n    pass\n");

  installProvider(upstream, guide);
  assert.ok(existsSync(join(upstream, "desktop_env", "providers", "gravix", "manager.py")));
  assert.ok(existsSync(join(upstream, "gravix_verify_tasks.py")));
  const env = readFileSync(join(upstream, "desktop_env", "desktop_env.py"), "utf-8");
  assert.match(env, /"gravix", "docker"/);
  const init = readFileSync(join(upstream, "desktop_env", "providers", "__init__.py"), "utf-8");
  assert.match(init, /GravixVMManager/);

  const before = readFileSync(join(upstream, "desktop_env", "providers", "__init__.py"), "utf-8");
  installProvider(upstream, guide); // idempotent — registration is not duplicated
  assert.equal(readFileSync(join(upstream, "desktop_env", "providers", "__init__.py"), "utf-8"), before);
});

test("markCleanStateProvider throws when upstream's provider set is gone", () => {
  assert.throws(() => markCleanStateProvider("nothing relevant here"), /no longer has the clean-state/);
  const extended = 'if self.provider_name in {"gravix", "docker"}:'; assert.equal(markCleanStateProvider(extended), extended); // already extended
});

test("templateName is stable for identical content and changes with any input byte", () => {
  const mk = () => {
    const d = mkdtempSync(join(tmpdir(), "oswtpl-"));
    mkdirSync(join(d, "prov"), { recursive: true });
    mkdirSync(join(d, "srv", "sub"), { recursive: true });
    writeFileSync(join(d, "prov", "osworld.Dockerfile"), "FROM x\n");
    writeFileSync(join(d, "prov", "build_template.py"), "build\n");
    writeFileSync(join(d, "srv", "sub", "a.py"), "aaa\n");
    return d;
  };
  const a = mk(), b = mk();
  assert.equal(templateName(join(a, "prov"), join(a, "srv")), templateName(join(b, "prov"), join(b, "srv")));
  writeFileSync(join(b, "srv", "sub", "a.py"), "aaX\n"); // one byte differs
  assert.notEqual(templateName(join(a, "prov"), join(a, "srv")), templateName(join(b, "prov"), join(b, "srv")));
  writeFileSync(join(b, "prov", "osworld.Dockerfile"), "FROM y\n");
  assert.notEqual(templateName(join(a, "prov"), join(a, "srv")), templateName(join(b, "prov"), join(b, "srv")));
  assert.match(templateName(join(a, "prov"), join(a, "srv")), /^osworld-[0-9a-f]{8}$/);
});

test("collect walks the benchmark layout, scores finite results, copies artifacts", () => {
  const dir = mkdtempSync(join(tmpdir(), "oswcoll-"));
  const runs = join(dir, "runs");
  const results = join(dir, "results");
  const taskDir = join(runs, "lane-0", "pyautogui", "screenshot", "claude-x", "chrome", "task-1");
  mkdirSync(taskDir, { recursive: true });
  writeFileSync(join(taskDir, "result.txt"), "1.0");
  writeFileSync(join(taskDir, "recording.mp4"), "mp4-bytes");
  writeFileSync(join(taskDir, "traj.jsonl"), "{}\n");
  const t2 = join(runs, "lane-1", "pyautogui", "screenshot", "claude-x", "gimp", "task-2");
  mkdirSync(t2, { recursive: true });
  writeFileSync(join(t2, "result.txt"), "0.0");
  const unfinished = join(runs, "lane-1", "pyautogui", "screenshot", "claude-x", "gimp", "task-3");
  mkdirSync(unfinished, { recursive: true }); // no result.txt — never scored

  const out = collect(
    { model: "claude-x", observation: "screenshot", maxSteps: 15 } as Parameters<typeof collect>[0],
    runs, results, "deadbeef",
  );
  assert.equal(out.tasks_scored, 2);
  assert.equal(out.success_rate, 0.5);
  assert.equal(out.recordings, 1);
  assert.deepEqual(out.scores, { "chrome/task-1": 1, "gimp/task-2": 0 });
  assert.equal(out.upstream_commit, "deadbeef");
  assert.equal(readFileSync(join(results, "videos", "chrome--task-1.mp4"), "utf-8"), "mp4-bytes");
  assert.ok(existsSync(join(results, "videos", "chrome--task-1.traj.jsonl")));
  assert.ok(!existsSync(join(results, "videos", "gimp--task-2.mp4"))); // no recording, nothing copied
});

test("laneBudgetMs scales with tasks and steps, generous for healthy episodes", () => {
  assert.equal(laneBudgetMs(1, 15), 15 * 45_000 + 300_000);
  assert.equal(laneBudgetMs(3, 15), 3 * (15 * 45_000 + 300_000));
  assert.equal(laneBudgetMs(1, 1), 345_000);
});

// ---- Orchestration coverage: every seam driven through scripted fakes ----

/** A faithful fake: commands record their invocation, and the filesystem side
 *  effects the harness depends on are reproduced — a venv creation command
 *  really creates the venv directory, exactly as `python -m venv` would. Fakes
 *  that skip side effects test a world that doesn't exist. */
function fakeExec(script?: (cmd: string, args: string[]) => string | void): { x: Exec; calls: Array<{ cmd: string; args: string[]; cwd?: string }> } {
  const calls: Array<{ cmd: string; args: string[]; cwd?: string }> = [];
  return {
    calls,
    x: {
      run: (cmd, args, cwd) => {
        calls.push({ cmd, args, cwd });
        if (args.includes("venv") && !args.includes("install")) mkdirSync(args[args.length - 1], { recursive: true });
        script?.(cmd, args);
      },
      capture: (cmd, args, cwd) => {
        calls.push({ cmd, args, cwd });
        const out = script?.(cmd, args);
        if (typeof out === "string") return out;
        throw new Error(`${cmd}: not found`);
      },
    },
  };
}

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "osw-test-"));
}

/** The minimum upstream tree main() touches: the env file with the provider
 *  set, the factory module, and the server tree the template hash walks. */
function fakeUpstreamTree(upstream: string): void {
  mkdirSync(join(upstream, "desktop_env", "providers"), { recursive: true });
  mkdirSync(join(upstream, "desktop_env", "server"), { recursive: true });
  writeFileSync(join(upstream, "desktop_env", "server", "main.py"), "# guest server\n");
  writeFileSync(join(upstream, "desktop_env", "desktop_env.py"), "        if self.provider_name in {\"docker\"}: pass\n");
  writeFileSync(join(upstream, "desktop_env", "providers", "__init__.py"), "def create_vm_manager_and_provider(p, r):\n    pass\n");
}

test("systemExec capture/run round-trip a real trivial command", () => {
  assert.equal(systemExec.capture("echo", ["hello"]), "hello");
  systemExec.run("true", []); // exits 0 — must not throw
  assert.throws(() => systemExec.run("false", [])); // non-zero exits propagate
});

test("cloneUpstream clones only when the tree is absent", () => {
  const dir = tmp();
  const f = fakeExec();
  cloneUpstream(f.x, dir);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].args.slice(0, 2), ["clone", "--quiet"]);
  mkdirSync(join(dir, "desktop_env"), { recursive: true });
  cloneUpstream(f.x, dir);
  assert.equal(f.calls.length, 1); // present — reused, no second clone
  rmSync(dir, { recursive: true, force: true });
});

test("findPython picks the first supported interpreter and skips broken ones", () => {
  const f = fakeExec((cmd) => {
    if (cmd === "python3.12") throw new Error("missing");
    if (cmd === "python3.11") return "Python 3.11.9";
    return "Python 3.14.4";
  });
  assert.equal(findPython(f.x), "python3.11");
  const none = fakeExec(() => "Python 3.9.1");
  assert.equal(findPython(none.x), undefined);
});

test("hasUv reflects whether uv answers", () => {
  assert.equal(hasUv(fakeExec(() => "uv 0.5.0").x), true);
  assert.equal(hasUv(fakeExec().x), false);
});

test("ensurePythonEnv provisions with the system python when available", () => {
  const dir = tmp();
  const venv = join(dir, ".venv");
  const py = join(venv, "bin", "python");
  const f = fakeExec((cmd) => (cmd === "python3.12" ? "Python 3.12.3" : undefined));
  ensurePythonEnv(f.x, venv, py, dir);
  const venvCall = f.calls.find((c) => c.args.includes("venv") && c.args.includes("-m"));
  assert.ok(venvCall && venvCall.args[0] === "-m");
  const pip = f.calls.filter((c) => c.args.includes("install"));
  assert.equal(pip.length, 2); // pip upgrade + requirements install
  assert.ok(existsSync(join(venv, ".gravix-deps-installed")));
  f.calls.length = 0;
  ensurePythonEnv(f.x, venv, py, dir); // marker present — idempotent, nothing runs
  assert.equal(f.calls.length, 0);
  rmSync(dir, { recursive: true, force: true });
});

test("ensurePythonEnv falls back to uv and refuses when neither exists", () => {
  const dir = tmp();
  const f = fakeExec((cmd, args) => (cmd === "uv" && args.includes("--version") ? "uv 0.5.0" : undefined));
  ensurePythonEnv(f.x, join(dir, ".venv"), join(dir, ".venv", "bin", "python"), dir);
  assert.ok(f.calls.some((c) => c.cmd === "uv" && c.args.includes("--seed")));
  rmSync(dir, { recursive: true, force: true });
  const none = fakeExec();
  assert.throws(() => ensurePythonEnv(none.x, join(dir, "v2"), join(dir, "v2", "bin", "python"), dir), /need Python 3\.10–3\.12/);
});

test("ensureTemplate reuses a content-addressed template and builds a missing one", async () => {
  const dir = tmp();
  const reuse = fakeExec();
  await ensureTemplate("osworld-abcd1234", reuse.x, async () => ({ templates: [{ name: "osworld-abcd1234" }] }), "py", dir);
  assert.equal(reuse.calls.length, 0); // exists — no build
  const missing = fakeExec();
  await ensureTemplate("osworld-ffff0000", missing.x, async () => ({ templates: [{ name: "osworld-abcd1234" }] }), "py", dir);
  assert.ok(missing.calls.some((c) => c.args.includes("desktop_env.providers.gravix.build_template")));
  rmSync(dir, { recursive: true, force: true });
});

test("runLane builds the headless benchmark invocation with the lane budget", async () => {
  const seen: Array<{ args: string[]; budget: number }> = [];
  await runLane("evaluation_examples/gravix_lane_0.json", 3, parseOptions(["--model", "claude", "--max-steps", "10"]), 0, async (args, budget) => {
    seen.push({ args, budget });
  }, "/runs");
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].args.slice(0, 4), ["run.py", "--provider_name", "gravix", "--headless"]);
  assert.ok(seen[0].args.includes(join("/runs", "lane-0")));
  assert.equal(seen[0].budget, laneBudgetMs(3, 10));
});

test("main: missing key fails before any infrastructure work", async () => {
  const f = fakeExec();
  await assert.rejects(main(["--verify"], {}, { x: f.x }), /GRAVIXLAYER_API_KEY is not set/);
  assert.equal(f.calls.length, 0);
});

test("main: unknown model key requirement enforced outside verify", async () => {
  const f = fakeExec();
  await assert.rejects(main(["--model", "gpt-4o"], { GRAVIXLAYER_API_KEY: "k" }, { x: f.x }), /needs OPENAI_API_KEY/);
  assert.equal(f.calls.length, 0);
});

test("main --verify drives the full infrastructure chain in order", async () => {
  const dir = tmp();
  const upstream = join(dir, "_upstream");
  const results = join(dir, "results");
  fakeUpstreamTree(upstream);
  const f = fakeExec((cmd) => {
    if (cmd === "python3.12") return "Python 3.12.3";
    if (cmd === "uv") throw new Error("no uv");
    return undefined;
  });
  const venv = join(dir, ".venv");
  await main(["--verify"], { GRAVIXLAYER_API_KEY: "k" }, {
    x: f.x,
    listTemplates: async () => ({ templates: [{ name: "placeholder" }] }),
    upstream,
    venv,
    py: join(venv, "bin", "python"),
    runs: join(dir, "runs"),
    results,
  });
  const smoke = f.calls.find((c) => c.args.includes("desktop_env.providers.gravix.smoke_test"));
  const verifyTasks = f.calls.find((c) => c.args.some((a) => a.includes("gravix_verify_tasks.py")));
  assert.ok(smoke && verifyTasks, "verify runs the smoke test then the task verification");
  assert.ok(f.calls.indexOf(smoke!) < f.calls.indexOf(verifyTasks!));
  assert.equal(process.env.GRAVIX_OSWORLD_TEMPLATE !== undefined, true); // the template name is resolved once, here
  rmSync(dir, { recursive: true, force: true });
});

test("main: template build invoked when the content-addressed name is absent", async () => {
  const dir = tmp();
  const upstream = join(dir, "_upstream");
  fakeUpstreamTree(upstream);
  const f = fakeExec((cmd) => (cmd === "python3.12" ? "Python 3.12.3" : undefined));
  await main(["--verify"], { GRAVIXLAYER_API_KEY: "k" }, {
    x: f.x,
    listTemplates: async () => ({ templates: [] }), // nothing exists — must build
    upstream,
    venv: join(dir, ".venv"),
    py: join(dir, ".venv", "bin", "python"),
    runs: join(dir, "runs"),
    results: join(dir, "results"),
  });
  assert.ok(f.calls.some((c) => c.args.includes("desktop_env.providers.gravix.build_template")));
  rmSync(dir, { recursive: true, force: true });
});

test("main: benchmark lane run shards, cleans, and writes the summary", async () => {
  const dir = tmp();
  const upstream = join(dir, "_upstream");
  const runs = join(dir, "runs");
  const results = join(dir, "results");
  mkdirSync(join(upstream, "evaluation_examples"), { recursive: true });
  writeFileSync(join(upstream, "evaluation_examples", "test_all.json"), JSON.stringify(FIXTURE));
  fakeUpstreamTree(upstream);
  // a stale lane tree — the clean must remove it before lanes run
  mkdirSync(join(runs, "lane-stale"), { recursive: true });
  const f = fakeExec((cmd) => {
    if (cmd === "python3.12") return "Python 3.12.3";
    if (cmd === "git") return "deadbeef1234";
    return undefined;
  });
  const laneMetas: string[] = [];
  await main(["--domain", "chrome", "--tasks", "2", "--envs", "2"], { GRAVIXLAYER_API_KEY: "k", OPENAI_API_KEY: "x" }, {
    x: f.x,
    listTemplates: async () => ({ templates: [{ name: process.env.GRAVIX_OSWORLD_TEMPLATE ?? "" }] }),
    upstream,
    venv: join(dir, ".venv"),
    py: join(dir, ".venv", "bin", "python"),
    runs,
    results,
    spawn: async () => { laneMetas.push("lane"); },
  });
  assert.equal(laneMetas.length, 2); // two shards, two lanes
  assert.equal(existsSync(join(runs, "lane-stale")), false); // stale results cleaned
  assert.ok(existsSync(join(upstream, "evaluation_examples", "gravix_lane_0.json"))); // lane meta written
  assert.ok(existsSync(join(results, "summary.json"))); // summary collected
  rmSync(dir, { recursive: true, force: true });
});

test("main --clean removes the upstream tree and stops", async () => {
  const dir = tmp();
  const upstream = join(dir, "_upstream");
  mkdirSync(join(upstream, "desktop_env"), { recursive: true });
  const f = fakeExec();
  await main(["--clean"], { GRAVIXLAYER_API_KEY: "k" }, { x: f.x, upstream });
  assert.equal(existsSync(upstream), false);
  assert.equal(f.calls.length, 0); // no clone, no install — clean is pure teardown
  rmSync(dir, { recursive: true, force: true });
});

test("main: empty selection for an unknown domain is a hard error", async () => {
  const dir = tmp();
  const upstream = join(dir, "_upstream");
  mkdirSync(join(upstream, "evaluation_examples"), { recursive: true });
  writeFileSync(join(upstream, "evaluation_examples", "test_all.json"), JSON.stringify(FIXTURE));
  fakeUpstreamTree(upstream);
  const f = fakeExec((cmd) => (cmd === "python3.12" ? "Python 3.12.3" : undefined));
  await assert.rejects(
    main(["--domain", "nonexistent"], { GRAVIXLAYER_API_KEY: "k", OPENAI_API_KEY: "x" }, {
      x: f.x,
      listTemplates: async () => ({ templates: [{ name: process.env.GRAVIX_OSWORLD_TEMPLATE ?? "" }] }),
      upstream,
      venv: join(dir, ".venv"),
      py: join(dir, ".venv", "bin", "python"),
      runs: join(dir, "runs"),
      results: join(dir, "results"),
    }),
    /no tasks selected/);
  rmSync(dir, { recursive: true, force: true });
});
