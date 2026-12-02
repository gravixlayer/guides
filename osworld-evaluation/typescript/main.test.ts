import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashTree, markCleanStateProvider, modelKeyEnv, parseOptions, parsePythonVersion, selectTasks, shard, supportedPython, templateName } from "./main.js";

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
