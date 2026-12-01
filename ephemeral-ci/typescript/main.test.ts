import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, DEMO_PROJECT } from "./main.js";

test("parseArgs: demo mode needs no repo", () => {
  const a = parseArgs(["--demo"]);
  assert.equal(a.demo, true);
  assert.equal(a.cmd, "python -m pytest -q");
});

test("parseArgs: repo/ref/cmd are captured", () => {
  const a = parseArgs(["--repo", "https://x/y.git", "--ref", "abc123", "--cmd", "npm test"]);
  assert.equal(a.repo, "https://x/y.git");
  assert.equal(a.ref, "abc123");
  assert.equal(a.cmd, "npm test");
  assert.equal(a.demo, false);
});

test("demo project is a complete runnable pytest suite", () => {
  const paths = Object.keys(DEMO_PROJECT);
  assert.ok(paths.includes("app/calc.py"), "module present");
  assert.ok(paths.includes("app/test_calc.py"), "tests present");
  assert.ok(paths.includes("app/requirements.txt"), "deps present");
  assert.match(DEMO_PROJECT["app/test_calc.py"], /from calc import/);
  assert.match(DEMO_PROJECT["app/requirements.txt"], /pytest==\d/);
  for (const [p, content] of Object.entries(DEMO_PROJECT))
    assert.ok(content.length > 10, `${p} is non-trivial`);
});
