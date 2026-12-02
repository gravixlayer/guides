import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashTree, markCleanStateProvider, modelKeyEnv, parseOptions, parsePythonVersion, selectTasks, shard, supportedPython, templateName, installProvider, collect, laneBudgetMs } from "./main.js";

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
