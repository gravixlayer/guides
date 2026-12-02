import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, validateRepo, validateRef, DEMO_PROJECT } from "./main.js";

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
