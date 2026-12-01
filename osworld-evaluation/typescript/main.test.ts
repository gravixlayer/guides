import { test } from "node:test";
import assert from "node:assert/strict";
import { selectTasks } from "./main.js";

const FIXTURE = {
  chrome: ["task-c2", "task-c1", "task-c3"],
  gimp: ["task-g1"],
  vscode: ["task-v1", "task-v2"],
};

test("selectTasks: deterministic sorted order within domains", () => {
  const sel = selectTasks(FIXTURE, 2, "chrome");
  assert.deepEqual(sel, { chrome: ["task-c1", "task-c2"] });
});

test("selectTasks: limit spans domains in sorted domain order", () => {
  const sel = selectTasks(FIXTURE, 3);
  const total = Object.values(sel).reduce((n, t) => n + t.length, 0);
  assert.equal(total, 3);
  assert.ok(Object.keys(sel).every((d) => ["chrome", "gimp", "vscode"].includes(d)));
});

test("selectTasks: unknown domain selects nothing", () => {
  assert.deepEqual(selectTasks(FIXTURE, 5, "libreoffice_writer"), {});
});

test("selectTasks: limit larger than corpus selects everything", () => {
  const sel = selectTasks(FIXTURE, 100);
  const total = Object.values(sel).reduce((n, t) => n + t.length, 0);
  assert.equal(total, 6);
});
